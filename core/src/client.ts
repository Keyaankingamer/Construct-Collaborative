// CollabClient: session state, presence, op submission with client-side OT for event ops.
import {
  CORE_VERSION,
  PROTOCOL_VERSION,
  isEventOp,
  mergePresence,
  transformRemoteAgainstPending,
  type C3Edition,
  type EventOp,
  type MemberState,
  type Op,
  type Presence,
  type ServerMsg,
  type ClientMsg,
  type ProjectInfo,
} from "@cc/shared";
import type { Settings, Transport } from "./transport.js";
import { log, uuid } from "./dom.js";

export type Status = "offline" | "connecting" | "live" | "rejected" | "error";

type Events = {
  project: [ProjectInfo | null];
  "project.missing": [string | null];
  /** someone asked for a full project sync (by, from session) */
  "project.syncRequest": [string, string];
  status: [Status, string?];
  members: [];
  presence: [string, Presence];
  /** Remote op ready to apply (event ops already transformed against our pending ops). */
  op: [Op, string /* sessionId */, number /* seq */];
  /** Our own op was rejected by the server. */
  reject: [Op, string];
  lock: [string, string | null];
  notice: ["info" | "warn" | "error", string];
  resync: [string];
};

export interface ClientEnv {
  edition: () => C3Edition;
  release: () => string;
  caps: () => string[];
}

export class CollabClient {
  status: Status = "offline";
  statusText = "";
  sessionId: string | null = null;
  color = "#888888";
  role: "host" | "editor" = "editor";
  roomName = "";
  members = new Map<string, MemberState>();
  locks = new Map<string, string>();
  head = 0;
  roomId: string | null = null;

  private listeners: { [K in keyof Events]?: ((...a: Events[K]) => void)[] } = {};
  private presence: Presence = {};
  private presencePatch: Presence | null = null;
  private presenceTimer: ReturnType<typeof setTimeout> | null = null;
  private outstanding: { id: string; ops: EventOp[] } | null = null;
  private buffer: EventOp[] = [];
  private blobWaiters = new Map<string, ((b: { mime: string; data: string } | null) => void)[]>();
  private retry = 0;
  private wantConnected = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor(
    private transport: Transport,
    public settings: Settings,
    private env: ClientEnv,
  ) {
    transport.onopen = () => this.onOpen();
    transport.onmessage = (m) => this.onMessage(m);
    transport.onclose = (r) => this.onClose(r);
  }

  on<K extends keyof Events>(ev: K, fn: (...a: Events[K]) => void): () => void {
    ((this.listeners[ev] ??= []) as ((...a: Events[K]) => void)[]).push(fn);
    return () => {
      this.listeners[ev] = (this.listeners[ev] as unknown[]).filter((f) => f !== fn) as never;
    };
  }
  private emit<K extends keyof Events>(ev: K, ...a: Events[K]) {
    for (const fn of this.listeners[ev] ?? []) {
      try {
        fn(...a);
      } catch (e) {
        console.error("[CC] listener error", ev, e);
      }
    }
  }

  get live() {
    return this.status === "live";
  }

  /** Local event ops not yet acknowledged by the server. */
  get pendingEventOps(): number {
    return (this.outstanding?.ops.length ?? 0) + this.buffer.length;
  }

  /** The project the room's host has open (null = none shared). */
  project: ProjectInfo | null = null;

  /** Change name/colour in place (no leave/rejoin). The room answers with the colour we got. */
  private sentCaps = "";
  private helloCaps(): string[] {
    const caps = this.env.caps();
    this.sentCaps = caps.join(",");
    return caps;
  }
  /** Tell the room if what this copy can sync has changed since it joined. */
  refreshCaps() {
    if (!this.live) return;
    const caps = this.env.caps();
    const k = caps.join(",");
    if (!this.sentCaps) this.sentCaps = k;
    if (k === this.sentCaps) return;
    this.sentCaps = k;
    this.transport.send({ t: "caps", caps });
  }

  updateProfile(name: string, color?: string) {
    this.settings.name = name;
    this.settings.color = color;
    if (this.live) this.transport.send({ t: "profile", name, color });
  }

  /** Send a message that isn't an op or presence (project sharing). */
  send(msg: ClientMsg) {
    if (this.live) this.transport.send(msg);
  }

  /** Reconnect asking the room to replay every change after `seq` (after opening a shared project). */
  rejoinFrom(seq: number) {
    this.disconnect();
    this.head = seq;
    this.connect();
  }

  connect() {
    this.wantConnected = true;
    if (this.status === "connecting" || this.status === "live") return;
    this.setStatus("connecting", this.settings.serverUrl);
    this.transport.connect(this.settings.serverUrl);
  }

  disconnect() {
    this.wantConnected = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.transport.close();
    this.reset();
    this.setStatus("offline");
  }

  private reset() {
    this.sessionId = null;
    this.members.clear();
    this.locks.clear();
    this.outstanding = null;
    this.buffer = [];
    this.emit("members");
  }

  private setStatus(s: Status, text = "") {
    this.status = s;
    this.statusText = text;
    this.emit("status", s, text);
  }

  private onOpen() {
    this.transport.send({
      t: "hello",
      proto: PROTOCOL_VERSION,
      secret: this.settings.password || undefined,
      user: { id: this.settings.userId, name: this.settings.name, color: this.settings.color },
      client: { c3Release: this.env.release(), edition: this.env.edition(), coreVersion: CORE_VERSION, caps: this.helloCaps() },
      lastSeq: this.head > 0 ? this.head : undefined,
      roomId: this.roomId ?? undefined,
    });
  }

  /** Why the room last turned us away. */
  lastReject: string | null = null;

  private onClose(reason: string) {
    const wasRejected = this.status === "rejected";
    this.reset();
    if (wasRejected) return;
    this.setStatus("error", reason);
    if (this.wantConnected) {
      const delay = Math.min(15000, 1000 * 2 ** this.retry++);
      this.retryTimer = setTimeout(() => {
        this.setStatus("connecting", "Reconnecting…");
        this.transport.connect(this.settings.serverUrl);
      }, delay);
    }
  }

  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case "welcome":
        this.retry = 0;
        // Heartbeat: lets hosts drop sessions whose tab vanished without saying goodbye.
        if (!this.heartbeat) this.heartbeat = setInterval(() => this.live && this.transport.send({ t: "ping", ts: Date.now() }), 10_000);
        this.sessionId = m.sessionId;
        this.color = m.you.color;
        this.role = m.you.role;
        this.roomName = m.room.name;
        // A different room, or the same room after a host restart that lost changes: adopt its head.
        if (m.room.id !== this.roomId || m.head < this.head) this.head = m.head;
        else this.head = Math.max(this.head, m.head);
        this.roomId = m.room.id;
        this.members.clear();
        for (const mem of m.members) this.members.set(mem.sessionId, mem);
        this.locks = new Map(Object.entries(m.locks));
        this.setStatus("live", m.room.name);
        this.emit("members");
        // re-announce presence
        if (Object.keys(this.presence).length) this.transport.send({ t: "presence", patch: this.presence });
        break;
      case "reject":
        this.lastReject = m.reason;
        this.setStatus("rejected", m.message);
        this.wantConnected = false;
        this.emit("notice", "error", m.message);
        break;
      case "join":
        this.members.set(m.member.sessionId, m.member);
        this.emit("members");
        this.emit("notice", "info", `${m.member.user.name} joined`);
        break;
      case "member":
        if (m.member.sessionId === this.sessionId) {
          this.color = m.member.user.color;
          this.emit("status", this.status, this.statusText);
        } else if (this.members.has(m.member.sessionId)) {
          this.members.set(m.member.sessionId, { ...m.member, presence: this.members.get(m.member.sessionId)!.presence });
        }
        this.emit("members");
        break;
      case "leave": {
        const mem = this.members.get(m.sessionId);
        this.members.delete(m.sessionId);
        this.emit("members");
        if (mem) this.emit("notice", "info", `${mem.user.name} left`);
        break;
      }
      case "presence": {
        const mem = this.members.get(m.sessionId);
        if (mem) {
          mergePresence(mem.presence, m.patch);
          this.emit("presence", m.sessionId, m.patch);
        }
        break;
      }
      case "op":
        this.head = Math.max(this.head, m.seq);
        if (m.sessionId === this.sessionId) {
          if (m.clientOpId && this.outstanding?.id === m.clientOpId) this.ackOutstanding();
          return;
        }
        this.onRemoteOp(m.op, m.sessionId, m.seq);
        break;
      case "op.reject": {
        if (this.outstanding?.id === m.clientOpId) {
          const ops = this.outstanding.ops;
          this.ackOutstanding();
          for (const o of ops) this.emit("reject", o, m.reason);
        }
        this.emit("notice", "warn", m.reason);
        break;
      }
      case "lock":
        if (m.holder) this.locks.set(m.key, m.holder);
        else this.locks.delete(m.key);
        this.emit("lock", m.key, m.holder);
        break;
      case "lock.denied":
        this.locks.set(m.key, m.holder);
        this.emit("lock", m.key, m.holder);
        break;
      case "blob":
      case "blob.missing": {
        const ws = this.blobWaiters.get(m.hash) ?? [];
        this.blobWaiters.delete(m.hash);
        for (const w of ws) w(m.t === "blob" ? { mime: m.mime, data: m.data } : null);
        break;
      }
      case "resync":
        this.emit("resync", m.reason);
        break;
      case "project":
        this.project = m.info && { ...m.info, sync: undefined };
        this.emit("project", m.info);
        break;
      case "project.syncRequest":
        this.emit("project.syncRequest", m.by, m.from);
        break;
      case "project.missing":
        this.emit("project.missing", m.hash);
        break;
      case "notice":
        this.emit("notice", m.level, m.text);
        break;
      case "pong":
        break;
    }
  }

  // ---------------- presence ----------------
  setPresence(patch: Presence, urgent = false) {
    mergePresence(this.presence, patch);
    this.presencePatch = { ...(this.presencePatch ?? {}), ...patch };
    if (!this.live) return;
    if (urgent) return this.flushPresence();
    // D60: at most one presence message per 25 ms, the first one at once (was always 50 ms late).
    const wait = 25 - (performance.now() - this.lastPresenceAt);
    if (wait <= 0) return this.flushPresence();
    if (!this.presenceTimer) this.presenceTimer = setTimeout(() => this.flushPresence(), wait);
  }
  private lastPresenceAt = 0;
  private flushPresence() {
    this.lastPresenceAt = performance.now();
    if (this.presenceTimer) clearTimeout(this.presenceTimer);
    this.presenceTimer = null;
    if (!this.presencePatch || !this.live) return;
    const patch = this.presencePatch;
    this.presencePatch = null;
    // null fields must be sent explicitly to clear them remotely
    this.transport.send({ t: "presence", patch });
  }
  get myPresence(): Presence {
    return this.presence;
  }

  // ---------------- ops ----------------
  /** Submit a local change. Event ops go through the ot.js-style outstanding/buffer queue. */
  submit(op: Op) {
    if (!this.live) return;
    if (isEventOp(op)) {
      this.buffer.push(op);
      this.sendNextEventOp();
    } else {
      this.transport.send({ t: "op", clientOpId: uuid(), baseSeq: this.head, op });
    }
  }

  private sendNextEventOp() {
    if (this.outstanding || !this.buffer.length) return;
    const op = this.buffer.shift()!;
    this.outstanding = { id: uuid(), ops: [op] };
    this.transport.send({ t: "op", clientOpId: this.outstanding.id, baseSeq: this.head, op });
  }

  private ackOutstanding() {
    this.outstanding = null;
    this.sendNextEventOp();
  }

  private onRemoteOp(op: Op, sessionId: string, seq: number) {
    if (isEventOp(op)) {
      // ot.js model: transform the remote op past our outstanding op, then past the buffer,
      // and shift our pending ops past the remote op (it was sequenced first).
      let remote: EventOp[] = [op];
      if (this.outstanding) {
        const r = transformRemoteAgainstPendingList(remote, this.outstanding.ops);
        remote = r.remote;
        this.outstanding.ops = r.pending;
      }
      const r2 = transformRemoteAgainstPendingList(remote, this.buffer);
      remote = r2.remote;
      this.buffer = r2.pending;
      log("remote event op", op, "→", remote);
      for (const r of remote) this.emit("op", r, sessionId, seq);
    } else {
      this.emit("op", op, sessionId, seq);
    }
  }

  // ---------------- locks & blobs ----------------
  acquireLock(key: string, ttlMs = 60_000) {
    this.transport.send({ t: "lock.acquire", key, ttlMs });
  }
  releaseLock(key: string) {
    this.transport.send({ t: "lock.release", key });
  }
  lockHolder(key: string): MemberState | "me" | null {
    const h = this.locks.get(key);
    if (!h) return null;
    if (h === this.sessionId) return "me";
    return this.members.get(h) ?? null;
  }
  putBlob(hash: string, mime: string, data: string) {
    this.transport.send({ t: "blob.put", hash, mime, data });
  }
  getBlob(hash: string): Promise<{ mime: string; data: string } | null> {
    return new Promise((resolve) => {
      const ws = this.blobWaiters.get(hash);
      if (ws) ws.push(resolve);
      else {
        this.blobWaiters.set(hash, [resolve]);
        this.transport.send({ t: "blob.get", hash });
      }
    });
  }

  memberName(sessionId: string): string {
    return this.members.get(sessionId)?.user.name ?? "Someone";
  }
}

function transformRemoteAgainstPendingList(remote: EventOp[], pending: EventOp[]) {
  let rem = remote;
  const out: EventOp[] = [];
  for (const p of pending) {
    // remote ops may be several (split deletes); fold them one by one
    let cur: EventOp[] = [p];
    const nextRem: EventOp[] = [];
    for (const r of rem) {
      const t = transformRemoteAgainstPending(r, cur);
      nextRem.push(...t.remote);
      cur = t.pending;
    }
    rem = nextRem;
    out.push(...cur);
  }
  return { remote: rem, pending: out };
}
