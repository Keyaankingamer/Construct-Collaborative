// Hosting: the room authority (RoomCore) runs here in the home window; the app's native side
// accepts WebSocket connections on the chosen port and relays their frames to and from here.
// The room is saved under the app's data folder, so stopping and restarting the host resumes it.
// Guests on a direct connection (D65) come in through P2PHost's data channels ("p<n>" ids) and are
// handled the same way; they download the project from here instead of from the native socket.
import { Channel, invoke } from "@tauri-apps/api/core";
import { RoomCore, parseClientMsg, type Out, type ProjectInfo, type RoomState, b64ToBytes } from "@cc/shared";
import { CTRL_CLOSE, CTRL_OPEN } from "./p2putil.js";
import { P2PHost } from "./p2phost.js";
import type { Pipe } from "./rtc.js";
import { roomSlug } from "./util.js";

type HostEvent = { kind: "open"; id: string; local: boolean } | { kind: "msg"; id: string; data: string } | { kind: "close"; id: string };

export interface HostOptions {
  name: string;
  password?: string;
  port: number;
  allowGuests?: boolean;
  /** invite code for direct connections through the relays (D65); none = addresses only */
  inviteCode?: string;
}

export class Hub {
  private room: RoomCore | null = null;
  private conns = new Set<string>();
  /** connections from this computer (the host's own editor): only they may share a project */
  private local = new Set<string>();
  /** the project the host has open and shared (project sharing, D23) */
  private project: ProjectInfo | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private savedChanges = -1;
  private savedBlobs = new Set<string>();
  private slug = "";
  /** direct connections (D65): data channel per "p<n>" id */
  private peers = new Map<string, Pipe>();
  private nextPeer = 1;
  readonly p2p = new P2PHost((pipe) => this.attachPeer(pipe));
  inviteCode = "";
  port = 0;
  onChange: () => void = () => {};

  get running() {
    return !!this.room;
  }
  get members() {
    return this.room?.memberCount ?? 0;
  }
  get name() {
    return this.room?.opts.name ?? "";
  }

  async start(o: HostOptions): Promise<number> {
    await this.stop();
    const room = new RoomCore({ name: o.name, secret: o.password || undefined, maxMembers: 5, allowGuests: !!o.allowGuests });
    this.slug = roomSlug(o.name);
    this.savedBlobs.clear();
    // Resume the saved room of the same name (op log, head and images).
    try {
      const saved = await invoke<{ state: string; blobs: [string, string][] } | null>("room_load", { slug: this.slug });
      if (saved) {
        const state = JSON.parse(saved.state) as RoomState;
        const blobs = saved.blobs.map(([h, j]) => [h, JSON.parse(j)] as [string, { mime: string; data: string }]);
        room.importState({ ...state, name: o.name }, blobs);
        for (const [h] of saved.blobs) this.savedBlobs.add(h);
      }
    } catch (e) {
      console.warn("[CC] couldn't load the saved room; starting fresh", e);
    }
    this.savedChanges = room.changes;
    const ch = new Channel<HostEvent>();
    ch.onmessage = (e) => this.onEvent(e);
    this.port = await invoke<number>("host_start", { port: o.port, onEvent: ch });
    this.room = room;
    this.ticker = setInterval(() => this.dispatch(room.tick(Date.now())), 1000);
    this.inviteCode = o.inviteCode ?? "";
    if (this.inviteCode) this.p2p.start(this.inviteCode);
    this.p2p.onStatus = () => this.onChange();
    invoke("lan_announce", { name: o.name, port: this.port, password: !!o.password }).catch((e) => console.warn("[CC] LAN discovery:", e));
    this.onChange();
    return this.port;
  }

  async stop() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    if (this.room) this.saveNow();
    this.room = null;
    this.p2p.stop();
    for (const p of this.peers.values()) p.close();
    this.peers.clear();
    this.conns.clear();
    this.local.clear();
    this.project = null;
    await invoke("host_stop").catch(() => {});
    this.onChange();
  }

  /** Delete the saved state of a room (fresh start next time). */
  forget(name: string) {
    return invoke("room_forget", { slug: roomSlug(name) });
  }

  private onEvent(e: HostEvent) {
    const room = this.room;
    if (!room) return;
    if (e.kind === "open") {
      this.conns.add(e.id);
      if (e.local) this.local.add(e.id);
      room.connect(e.id);
    } else if (e.kind === "msg") {
      if (!this.conns.has(e.id)) return;
      this.handleText(e.id, e.data);
    } else if (e.kind === "close") {
      this.local.delete(e.id);
      if (!this.conns.delete(e.id)) return;
      this.dispatch(room.disconnect(e.id));
    }
    this.onChange();
  }

  /** A guest's data channel opened (D65). Its editor's session starts with "open". */
  private attachPeer(pipe: Pipe) {
    const id = `p${this.nextPeer++}`;
    this.peers.set(id, pipe);
    pipe.onText = (s) => {
      const room = this.room;
      if (!room) return;
      if (s === CTRL_OPEN) {
        if (this.conns.has(id)) this.dispatch(room.disconnect(id)); // the editor reconnected
        this.conns.add(id);
        room.connect(id);
      } else if (s === CTRL_CLOSE) {
        if (this.conns.delete(id)) this.dispatch(room.disconnect(id));
      } else if (this.conns.has(id)) this.handleText(id, s);
      this.onChange();
    };
    pipe.onBinary = () => {};
    pipe.onClose = () => {
      this.peers.delete(id);
      if (this.room && this.conns.delete(id)) this.dispatch(this.room.disconnect(id));
      this.onChange();
    };
    this.onChange();
  }

  /** People connected directly right now. */
  get directCount() {
    return [...this.peers.keys()].filter((id) => this.conns.has(id)).length;
  }

  private handleText(id: string, data: string) {
    const room = this.room;
    if (!room) return;
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      return;
    }
    const t = (raw as { t?: unknown })?.t;
    if (t === "project.get" && this.peers.has(id)) {
      const r = raw as { hash?: unknown; have?: unknown };
      const have = Array.isArray(r.have) ? r.have.filter((h): h is string => typeof h === "string").slice(0, 4) : [];
      return void this.serveProject(id, String(r.hash ?? ""), have);
    }
    if (t === "project.share") return this.onShare(id, raw as { info?: Partial<ProjectInfo> });
    if (t === "project.close") return this.onProjectClosed(id);
    if (t === "project.sync") {
      // "Sync entire project" (D64): everyone's editor hears it; only the host's acts on it.
      const by = String((raw as { by?: unknown }).by ?? "A collaborator").slice(0, 40);
      return this.send([...this.conns], { t: "project.syncRequest", by, from: id });
    }
    const msg = parseClientMsg(raw);
    if (!msg) return this.send([id], { t: "notice", level: "warn", text: "Malformed message ignored" });
    this.dispatch(room.handle(id, msg, Date.now()));
  }

  /** The shared project, to a guest on a direct connection: the same frames the native host
   *  socket sends (project.begin, binary parts, project.end). */
  private async serveProject(id: string, hash: string, have: string[] = []) {
    const pipe = this.peers.get(id);
    if (!pipe) return;
    type Chunk = { size: number; base: string | null; full: number; data: string };
    const get = (index: number) => invoke<Chunk | null>("project_chunk", { hash, index, have }).catch(() => null);
    let chunk = await get(0);
    if (!chunk) return pipe.sendText(JSON.stringify({ t: "project.missing", hash }));
    // The project, or a delta against a version the guest has (D73): `base` says which.
    pipe.sendText(JSON.stringify({ t: "project.begin", hash, size: chunk.size, base: chunk.base, full: chunk.full }));
    for (let i = 1; chunk && !pipe.closed; i++) {
      const bytes = b64ToBytes(chunk.data);
      for (let o = 0; o < bytes.length; o += 64 * 1024) pipe.sendBinary(bytes.slice(o, o + 64 * 1024).buffer);
      await pipe.drained(); // keep memory bounded on big projects
      chunk = await get(i);
    }
    pipe.sendText(JSON.stringify({ t: "project.end", hash }));
  }

  /** The host's editor opened a project and handed the file to the app: tell everyone. */
  private onShare(id: string, msg: { info?: Partial<ProjectInfo> }) {
    const i = msg.info;
    if (!this.room || !this.local.has(id)) return; // only the hosting computer shares projects
    if (!i || typeof i.name !== "string" || typeof i.hash !== "string" || !/^[0-9a-f]{64}$/.test(i.hash) || typeof i.size !== "number") return;
    this.project = { name: i.name.slice(0, 120), size: i.size, hash: i.hash, by: String(i.by ?? "The host").slice(0, 40), seq: this.room.currentHead, at: Date.now() };
    // A full project sync goes out marked as one; late joiners get the plain info.
    const sync = i.sync === "all" || (typeof i.sync === "string" && this.conns.has(i.sync)) ? i.sync : undefined;
    this.send([...this.conns], { t: "project", info: sync ? { ...this.project, sync } : this.project });
    this.onChange();
  }

  /** The host closed the room's project: no project any more, and everyone closes theirs (D72). */
  private onProjectClosed(id: string) {
    if (!this.room || !this.local.has(id) || !this.project) return; // only the hosting computer
    this.project = null;
    this.send([...this.conns], { t: "project", info: null });
    this.onChange();
  }

  get sharedProject() {
    return this.project;
  }

  private send(ids: string[], msg: unknown) {
    if (!ids.length) return;
    const data = JSON.stringify(msg);
    const ws = ids.filter((i) => !this.peers.has(i));
    for (const i of ids) this.peers.get(i)?.sendText(data);
    if (ws.length) invoke("host_send", { ids: ws, data }).catch(() => {});
  }

  private dispatch(outs: Out[]) {
    if (!outs.length) return;
    this.maybeSave();
    for (const o of outs) {
      const t = o.target;
      const ids = "to" in t ? (this.conns.has(t.to) ? [t.to] : []) : [...this.conns].filter((c) => !("except" in t) || c !== t.except);
      this.send(ids, o.msg);
      // late joiners learn which project the host has open
      if (o.msg.t === "welcome" && "to" in t && this.project) this.send([t.to], { t: "project", info: this.project });
      if (o.msg.t === "reject" && "to" in t) {
        const id = t.to;
        setTimeout(() => {
          if (this.peers.has(id)) {
            if (this.room && this.conns.delete(id)) this.dispatch(this.room.disconnect(id));
          } else invoke("host_drop", { id }).catch(() => {});
        }, 50);
      }
    }
  }

  private maybeSave() {
    if (!this.room || this.room.changes === this.savedChanges || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 1000);
  }

  private saveNow() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const room = this.room;
    if (!room || room.changes === this.savedChanges) return;
    const blobs: [string, string][] = [];
    for (const [hash, b] of room.blobEntries()) if (!this.savedBlobs.has(hash)) blobs.push([hash, JSON.stringify(b)]);
    const changes = room.changes;
    invoke("room_save", { slug: this.slug, state: JSON.stringify(room.exportState()), blobs }).then(
      () => {
        for (const [h] of blobs) this.savedBlobs.add(h);
        this.savedChanges = changes;
      },
      (e) => console.warn("[CC] couldn't save the room", e),
    );
  }
}
