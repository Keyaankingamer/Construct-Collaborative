// Construct Collab relay server.
//
//  host mode   : runs RoomCore. Clients connect over WebSocket (/ws, used by the extension)
//                or over the HTTP+SSE bridge (/bridge/*, used by a page talking straight to localhost).
//  bridge mode : local companion. Exposes the HTTP+SSE bridge on localhost and relays each client
//                to an upstream host over WebSocket (e.g. the host's Tailscale/Radmin IP).
//
// Both modes can also serve static folders (addon files for Construct Developer Mode, dev bundles).

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { RoomCore, parseClientMsg, type ClientMsg, type Out, type RoomOptions, type RoomState, type ServerMsg } from "@cc/shared";

export interface ServerOptions {
  mode: "host" | "bridge";
  port: number;
  bind?: string;
  room?: RoomOptions;
  upstream?: string; // bridge mode: ws://host:port/ws
  staticDirs?: Record<string, string>; // url prefix -> directory
  /** host mode: folder where the room's op log and blobs are saved, so a restart resumes the room. */
  dataDir?: string;
  log?: (...a: unknown[]) => void;
}

const EDITOR_ORIGIN = "https://editor.construct.net";

interface Conn {
  id: string;
  kind: "ws" | "sse";
  send(msg: ServerMsg): void;
  close(): void;
}

export function startServer(opts: ServerOptions) {
  const log = opts.log ?? ((...a: unknown[]) => console.log("[collab]", ...a));
  const room = opts.mode === "host" ? new RoomCore(opts.room) : null;
  const conns = new Map<string, Conn>();
  const store = room && opts.dataDir ? new RoomStore(opts.dataDir, room, log) : null;

  // ---------------- routing of RoomCore output ----------------
  const dispatch = (outs: Out[]) => {
    store?.maybeSave();
    for (const o of outs) {
      const t = o.target;
      if ("to" in t) conns.get(t.to)?.send(o.msg);
      else for (const c of conns.values()) if (!("except" in t) || c.id !== t.except) c.send(o.msg);
      if (o.msg.t === "reject") {
        const target = "to" in t ? conns.get(t.to) : undefined;
        setTimeout(() => target?.close(), 50);
      }
    }
  };

  // ---------------- connection lifecycle (host or bridge) ----------------
  // In bridge mode each local client gets its own upstream socket.
  const upstreams = new Map<string, WebSocket>();

  const onOpen = (c: Conn) => {
    conns.set(c.id, c);
    if (room) room.connect(c.id);
    else {
      const up = new WebSocket(opts.upstream!);
      const pending: string[] = [];
      up.on("open", () => pending.splice(0).forEach((m) => up.send(m)));
      up.on("message", (data) => {
        try {
          c.send(JSON.parse(data.toString()));
        } catch {
          /* ignore */
        }
      });
      up.on("close", () => c.close());
      up.on("error", (e) => {
        c.send({ t: "notice", level: "error", text: `Can't reach host ${opts.upstream}: ${e.message}` });
        c.close();
      });
      (up as WebSocket & { _pending?: string[] })._pending = pending;
      upstreams.set(c.id, up);
    }
  };

  const onMessage = (c: Conn, raw: unknown) => {
    if (room) {
      const msg = parseClientMsg(raw);
      if (!msg) return c.send({ t: "notice", level: "warn", text: "Malformed message ignored" });
      dispatch(room.handle(c.id, msg, Date.now()));
    } else {
      const up = upstreams.get(c.id) as (WebSocket & { _pending?: string[] }) | undefined;
      if (!up) return;
      const s = JSON.stringify(raw);
      if (up.readyState === WebSocket.OPEN) up.send(s);
      else up._pending?.push(s);
    }
  };

  const onClose = (c: Conn) => {
    if (!conns.has(c.id)) return;
    conns.delete(c.id);
    if (room) dispatch(room.disconnect(c.id));
    else {
      upstreams.get(c.id)?.close();
      upstreams.delete(c.id);
    }
  };

  // ---------------- HTTP ----------------
  const sse = new Map<string, { res: http.ServerResponse | null; queue: ServerMsg[]; conn: Conn; timer?: NodeJS.Timeout }>();

  const cors = (req: http.IncomingMessage, res: http.ServerResponse, any = false) => {
    const origin = req.headers.origin;
    res.setHeader("Access-Control-Allow-Origin", any ? "*" : origin === EDITOR_ORIGIN || isLocalOrigin(origin) ? origin! : EDITOR_ORIGIN);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    res.setHeader("Access-Control-Allow-Private-Network", "true");
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const p = url.pathname;
    const isStatic = Object.keys(opts.staticDirs ?? {}).some((pre) => p.startsWith(pre));
    cors(req, res, isStatic);
    if (req.method === "OPTIONS") return void res.writeHead(204).end();

    if (p === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return void res.end(
        JSON.stringify({ ok: true, mode: opts.mode, room: room?.opts.name ?? null, members: room?.memberCount ?? null, upstream: opts.upstream ?? null }),
      );
    }

    // --- HTTP+SSE bridge ---
    if (p === "/bridge/open" && req.method === "POST") {
      const id = "h_" + crypto.randomUUID();
      const entry: { res: http.ServerResponse | null; queue: ServerMsg[]; conn: Conn; timer?: NodeJS.Timeout } = {
        res: null,
        queue: [],
        conn: null as unknown as Conn,
      };
      entry.conn = {
        id,
        kind: "sse",
        send: (m) => {
          if (entry.res) entry.res.write(`data: ${JSON.stringify(m)}\n\n`);
          else entry.queue.push(m);
        },
        close: () => {
          entry.res?.end();
          sse.delete(id);
          onClose(entry.conn);
        },
      };
      sse.set(id, entry);
      onOpen(entry.conn);
      // If the event stream never attaches, drop the session.
      entry.timer = setTimeout(() => !entry.res && entry.conn.close(), 15_000);
      res.writeHead(200, { "Content-Type": "application/json" });
      return void res.end(JSON.stringify({ id }));
    }
    const m = /^\/bridge\/([\w-]+)\/(events|send)$/.exec(p);
    if (m) {
      const entry = sse.get(m[1]);
      if (!entry) return void res.writeHead(404).end("unknown session");
      if (m[2] === "events" && req.method === "GET") {
        clearTimeout(entry.timer);
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": connected\n\n");
        entry.res = res;
        entry.queue.splice(0).forEach((q) => entry.conn.send(q));
        const ka = setInterval(() => res.write(": ka\n\n"), 15_000);
        req.on("close", () => {
          clearInterval(ka);
          if (entry.res === res) {
            entry.res = null;
            // Grace period lets EventSource auto-reconnect without losing the session.
            entry.timer = setTimeout(() => !entry.res && entry.conn.close(), 8_000);
          }
        });
        return;
      }
      if (m[2] === "send" && req.method === "POST") {
        const body = await readBody(req, 8 * 1024 * 1024).catch(() => null);
        if (body === null) return void res.writeHead(413).end();
        let arr: unknown;
        try {
          arr = JSON.parse(body);
        } catch {
          return void res.writeHead(400).end("bad json");
        }
        for (const msg of Array.isArray(arr) ? arr : [arr]) onMessage(entry.conn, msg);
        return void res.writeHead(204).end();
      }
    }

    // --- static ---
    for (const [prefix, dir] of Object.entries(opts.staticDirs ?? {})) {
      if (!p.startsWith(prefix)) continue;
      const rel = decodeURIComponent(p.slice(prefix.length)) || "index.html";
      const file = path.resolve(dir, rel);
      if (!file.startsWith(path.resolve(dir))) return void res.writeHead(403).end();
      return fs.readFile(file, (err, data) => {
        if (err) return void res.writeHead(404).end("not found");
        res.writeHead(200, { "Content-Type": mime(file), "Cache-Control": "no-store" });
        res.end(data);
      });
    }

    res.writeHead(404).end("not found");
  });

  // --- WebSocket ---
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 * 1024 /* whole images travel as one message (owner round 13) */ });
  server.on("upgrade", (req, socket, head) => {
    if (!req.url?.startsWith("/ws")) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const c: Conn = {
        id: "w_" + crypto.randomUUID(),
        kind: "ws",
        send: (msg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg)),
        close: () => ws.close(),
      };
      onOpen(c);
      ws.on("message", (data) => {
        try {
          onMessage(c, JSON.parse(data.toString()));
        } catch {
          c.send({ t: "notice", level: "warn", text: "Malformed JSON ignored" });
        }
      });
      ws.on("close", () => onClose(c));
      ws.on("error", () => onClose(c));
    });
  });

  const tick = room ? setInterval(() => dispatch(room.tick(Date.now())), 1000) : null;

  return new Promise<{ close(): Promise<void>; port: number; room: RoomCore | null }>((resolve) => {
    server.listen(opts.port, opts.bind ?? (opts.mode === "host" ? "0.0.0.0" : "127.0.0.1"), () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : opts.port;
      log(`${opts.mode} listening on ${opts.bind ?? (opts.mode === "host" ? "0.0.0.0" : "127.0.0.1")}:${port}`);
      resolve({
        port,
        room,
        close: () =>
          new Promise<void>((r) => {
            if (tick) clearInterval(tick);
            store?.saveNow();
            for (const c of [...conns.values()]) c.close();
            wss.close();
            server.close(() => r());
            server.closeAllConnections?.();
          }),
      });
    });
  });
}

function isLocalOrigin(o?: string) {
  return !!o && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
}

function readBody(req: http.IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function mime(f: string) {
  const ext = path.extname(f).toLowerCase();
  return (
    { ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".css": "text/css", ".html": "text/html" }[
      ext
    ] ?? "application/octet-stream"
  );
}

export type { ClientMsg };

/**
 * Saves a room to disk: `room.json` (id, head, op log) and `blobs/<sha256>.json` (image data).
 * Saves are debounced; blobs are content-addressed so each is written once.
 */
export class RoomStore {
  private savedChanges = -1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private savedBlobs = new Set<string>();

  constructor(
    private dir: string,
    private room: RoomCore,
    private log: (...a: unknown[]) => void,
  ) {
    fs.mkdirSync(path.join(dir, "blobs"), { recursive: true });
    const file = path.join(dir, "room.json");
    if (!fs.existsSync(file)) return;
    try {
      const state = JSON.parse(fs.readFileSync(file, "utf8")) as RoomState;
      const blobs: [string, { mime: string; data: string }][] = [];
      for (const f of fs.readdirSync(path.join(dir, "blobs"))) {
        if (!/^[0-9a-f]{64}\.json$/.test(f)) continue;
        blobs.push([f.slice(0, 64), JSON.parse(fs.readFileSync(path.join(dir, "blobs", f), "utf8"))]);
        this.savedBlobs.add(f.slice(0, 64));
      }
      room.importState(state, blobs);
      this.savedChanges = room.changes;
      log(`resumed room "${state.name}" at change #${state.head} from ${dir}`);
    } catch (e) {
      log(`couldn't load ${file}: ${(e as Error).message}. Starting a fresh room.`);
    }
  }

  maybeSave() {
    if (this.room.changes === this.savedChanges || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.saveNow();
    }, 1000);
  }

  saveNow() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.room.changes === this.savedChanges) return;
    try {
      for (const [hash, b] of this.room.blobEntries()) {
        if (this.savedBlobs.has(hash) || !/^[0-9a-f]{64}$/.test(hash)) continue;
        fs.writeFileSync(path.join(this.dir, "blobs", `${hash}.json`), JSON.stringify(b));
        this.savedBlobs.add(hash);
      }
      const file = path.join(this.dir, "room.json");
      fs.writeFileSync(file + ".tmp", JSON.stringify(this.room.exportState()));
      fs.renameSync(file + ".tmp", file);
      this.savedChanges = this.room.changes;
    } catch (e) {
      this.log(`couldn't save the room: ${(e as Error).message}`);
    }
  }
}
