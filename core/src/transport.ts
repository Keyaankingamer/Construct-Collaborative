// Transports from the editor page (where the core runs) to the room.
//  - AppTransport: the Construct Collab desktop app. The app's native side owns the WebSocket
//    (the editor's CSP forbids page sockets, RESEARCH §4) and talks to the page over Tauri IPC.
//  - LoopbackTransport / WindowRelayTransport: DEV/TEST ONLY, for plain browsers (no app).
import type { ClientMsg, ServerMsg } from "@cc/shared";
import { app } from "./app.js";

export interface Transport {
  readonly kind: "app" | "dev";
  connect(url: string): void;
  send(msg: ClientMsg): void;
  close(): void;
  onopen: () => void;
  onmessage: (m: ServerMsg) => void;
  onclose: (reason: string) => void;
}

export interface Settings {
  userId: string;
  name: string;
  color?: string;
  serverUrl: string; // ws://host:port/ws
  password?: string;
  autoConnect: boolean;
}

/** WebSocket owned by the desktop app's native side (one per editor window). */
export class AppTransport implements Transport {
  readonly kind = "app" as const;
  onopen = () => {};
  onmessage = (_m: ServerMsg) => {};
  onclose = (_r: string) => {};
  /** project download progress / completion (project sharing) */
  onprogress = (_received: number, _total: number) => {};
  onproject = (_hash: string, _size: number) => {};
  private gen = 0;

  connect(url: string) {
    const gen = ++this.gen;
    app()
      .connect(url, (e) => {
        if (gen !== this.gen) return; // events from a superseded connection
        if (e.kind === "open") this.onopen();
        else if (e.kind === "msg") {
          try {
            this.onmessage(JSON.parse(e.data));
          } catch {
            /* ignore malformed */
          }
        } else if (e.kind === "close") this.onclose(e.reason);
        else if (e.kind === "progress") this.onprogress(e.received, e.total);
        else if (e.kind === "project") this.onproject(e.hash, e.size);
      })
      .catch((err: unknown) => gen === this.gen && this.onclose(String((err as Error)?.message ?? err)));
  }
  send(msg: ClientMsg) {
    app().send(JSON.stringify(msg)).catch(() => {});
  }
  close() {
    this.gen++;
    app().close().catch(() => {});
  }
}

/**
 * DEV/TEST ONLY: talks to the host through a localhost "relay" window (tools/devrelay/relay.html)
 * opened by the editor tab. Used in sandboxed browsers that block public→localhost requests.
 * Enabled only when window.__ccDevRelay is set by the developer.
 */
export class WindowRelayTransport implements Transport {
  readonly kind = "dev" as const;
  onopen = () => {};
  onmessage = (_m: ServerMsg) => {};
  onclose = (_r: string) => {};
  constructor(private relay: Window, private relayOrigin: string) {
    window.addEventListener("message", (e) => {
      if (e.source !== relay || e.origin !== relayOrigin || !e.data?.ccRelay) return;
      if (e.data.ccRelay === "open") this.onopen();
      else if (e.data.ccRelay === "msg") this.onmessage(e.data.msg);
      else if (e.data.ccRelay === "close") this.onclose(e.data.reason);
    });
  }
  connect() {
    this.relay.postMessage({ ccRelay: "connect" }, this.relayOrigin);
  }
  send(msg: ClientMsg) {
    this.relay.postMessage({ ccRelay: "send", msg }, this.relayOrigin);
  }
  close() {
    this.relay.postMessage({ ccRelay: "close" }, this.relayOrigin);
  }
}

/**
 * Loopback: editor tabs in the same browser talk over a BroadcastChannel; one tab hosts RoomCore
 * in-page (startLoopbackHost). DEV/TEST ONLY, for trying the core in a plain browser without the
 * app. Enabled with window.__ccLoopback = "host" | "client".
 */
const LOOPBACK = "construct-collab-loopback";
export class LoopbackTransport implements Transport {
  readonly kind = "dev" as const;
  onopen = () => {};
  onmessage = (_m: ServerMsg) => {};
  onclose = (_r: string) => {};
  private ch: BroadcastChannel | null = null;
  private id = crypto.randomUUID();
  private opened = false;
  connect() {
    this.ch?.close();
    const ch = (this.ch = new BroadcastChannel(LOOPBACK));
    ch.onmessage = (e) => {
      const d = e.data;
      if (d?.to !== this.id) return;
      if (d.type === "open") {
        this.opened = true;
        this.onopen();
      } else if (d.type === "msg") this.onmessage(d.msg);
    };
    ch.postMessage({ type: "connect", from: this.id });
    setTimeout(() => {
      // nobody answered: no loopback host tab
      if (this.ch === ch && !this.opened) this.onclose("No loopback host tab found");
    }, 1500);
  }
  send(msg: ClientMsg) {
    this.ch?.postMessage({ type: "send", from: this.id, msg });
  }
  close() {
    this.ch?.postMessage({ type: "close", from: this.id });
    this.ch?.close();
    this.ch = null;
  }
}

type Routed = { target: { to?: string; all?: true; except?: string }; msg: ServerMsg };
export function startLoopbackHost(room: {
  connect(id: string): void;
  disconnect(id: string): Routed[];
  handle(id: string, msg: ClientMsg, now: number): Routed[];
  tick(now: number): Routed[];
}) {
  const ch = new BroadcastChannel(LOOPBACK);
  const peers = new Set<string>();
  const dispatch = (outs: Routed[]) => {
    for (const o of outs) {
      const t = o.target;
      const targets = t.to ? [t.to] : [...peers].filter((p) => p !== t.except);
      for (const to of targets) ch.postMessage({ type: "msg", to, msg: o.msg });
    }
  };
  const lastSeen = new Map<string, number>();
  const drop = (id: string) => {
    peers.delete(id);
    lastSeen.delete(id);
    dispatch(room.disconnect(id));
  };
  ch.onmessage = (e) => {
    const d = e.data;
    if (typeof d?.from === "string") lastSeen.set(d.from, Date.now());
    if (d?.type === "connect") {
      peers.add(d.from);
      room.connect(d.from);
      ch.postMessage({ type: "open", to: d.from });
    } else if (d?.type === "send" && peers.has(d.from)) dispatch(room.handle(d.from, d.msg, Date.now()));
    else if (d?.type === "close" && peers.has(d.from)) drop(d.from);
  };
  setInterval(() => {
    dispatch(room.tick(Date.now()));
    for (const [id, t] of lastSeen) if (Date.now() - t > 30_000) drop(id); // tab vanished
  }, 1000);
}
