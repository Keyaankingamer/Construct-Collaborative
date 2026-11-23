// RoomCore: the pure (I/O-free) authority for one collaboration room.
// Used by the Node relay server today, and by a future in-extension P2P host (D11).
//
//   const room = new RoomCore({ name: "My game" });
//   room.connect(sid);
//   for (const out of room.handle(sid, msg, Date.now())) send(out);

import {
  CORE_VERSION,
  DEFAULT_MAX_MEMBERS,
  PROTOCOL_VERSION,
  isEventOp,
  type C3Edition,
  type ClientMsg,
  type EventOp,
  type MemberState,
  type Op,
  type Presence,
  type ServerMsg,
} from "./protocol.js";
import { pickColor } from "./palette.js";
import { transformList } from "./eventOT.js";

export interface RoomOptions {
  name?: string;
  /** If set, clients must send the same secret in hello. */
  secret?: string;
  maxMembers?: number;
  /** Dev/testing only: let signed-out (guest) Construct users join. */
  allowGuests?: boolean;
  /** Require all members to have the same Construct tier (owner decision). Default true. */
  requireSameEdition?: boolean;
  /** Require all members to run the same core version. Default true. */
  requireSameVersion?: boolean;
  /** Max ops kept for replay on reconnect. */
  logLimit?: number;
  /** Max total bytes of blobs kept in memory. */
  blobLimitBytes?: number;
  /** Stable room id (persisted by the server). Random if not given. */
  id?: string;
}

/** What a host saves to disk so a restart resumes the room (blobs are saved separately). */
export interface RoomState {
  v: 1;
  id: string;
  name: string;
  head: number;
  log: LogEntry[];
}

export type Target = { to: string } | { all: true } | { except: string };
export interface Out {
  target: Target;
  msg: ServerMsg;
}

interface Session {
  id: string;
  member: MemberState | null; // null until hello accepted
}

export interface LogEntry {
  seq: number;
  sessionId: string;
  clientOpId?: string;
  op: Op;
}

interface Lock {
  holder: string;
  expires: number;
}

const DEFAULT_LOCK_TTL = 60_000;

export class RoomCore {
  readonly opts: Required<Omit<RoomOptions, "secret" | "id">> & { secret?: string };
  id: string;
  /** Increments whenever persistent state (log, blobs) changes. */
  changes = 0;
  private sessions = new Map<string, Session>();
  private log: LogEntry[] = [];
  private head = 0;
  /** Sequence number of the latest change (project sharing records it with each capture). */
  get currentHead(): number {
    return this.head;
  }
  private locks = new Map<string, Lock>();
  private blobs = new Map<string, { mime: string; data: string }>();
  /** When each blob was stored (eviction keeps recent ones: their op may still be on its way). */
  private blobAt = new Map<string, number>();
  private blobBytes = 0;
  private edition: C3Edition | null = null;
  private coreVersion: string | null = null;
  private hostSession: string | null = null;

  constructor(opts: RoomOptions = {}) {
    this.opts = {
      name: opts.name ?? "Construct Collab room",
      secret: opts.secret,
      maxMembers: opts.maxMembers ?? DEFAULT_MAX_MEMBERS,
      allowGuests: opts.allowGuests ?? false,
      requireSameEdition: opts.requireSameEdition ?? true,
      requireSameVersion: opts.requireSameVersion ?? true,
      logLimit: opts.logLimit ?? 5000,
      blobLimitBytes: opts.blobLimitBytes ?? 768 * 1024 * 1024, // 200 MB files live (sync audit)
    };
    this.id = opts.id ?? randomId();
  }

  /** Make room for `need` bytes (owner round 14, D78): drop blobs nothing needs any more, oldest
   *  first. Kept: each object type's latest images (img.replace) and each project file's latest
   *  version (file.put, incl. scripts), plus anything stored in the last 10 minutes. */
  private evictBlobs(need: number): void {
    const keep = new Set<string>();
    const latestImg = new Map<string, Op>();
    const latestFile = new Map<string, Op>();
    for (const e of this.log) {
      if (e.op.k === "img.replace") latestImg.set(e.op.objectType, e.op);
      else if (e.op.k === "file.put" || e.op.k === "file.delete") latestFile.set(`${e.op.kind}\u0000${e.op.name}`, e.op);
    }
    for (const op of latestImg.values()) if (op.k === "img.replace") for (const a of op.animations) for (const fr of a.frames) keep.add(fr.blob);
    for (const op of latestFile.values()) if (op.k === "file.put") keep.add(op.hash);
    const recent = Date.now() - 10 * 60_000;
    const old = [...this.blobs.keys()].filter((h) => !keep.has(h) && (this.blobAt.get(h) ?? 0) < recent).sort((a, b) => (this.blobAt.get(a) ?? 0) - (this.blobAt.get(b) ?? 0));
    for (const h of old) {
      if (this.blobBytes + need <= this.opts.blobLimitBytes) break;
      this.blobBytes -= this.blobs.get(h)!.data.length;
      this.blobs.delete(h);
      this.blobAt.delete(h);
      this.changes++;
    }
  }

  // ---------------- persistence ----------------
  exportState(): RoomState {
    return { v: 1, id: this.id, name: this.opts.name, head: this.head, log: this.log.slice() };
  }
  blobEntries(): IterableIterator<[string, { mime: string; data: string }]> {
    return this.blobs.entries();
  }
  importState(state: RoomState, blobs: Iterable<[string, { mime: string; data: string }]> = []): void {
    if (state.v !== 1) throw new Error(`Unsupported room state version ${state.v}`);
    this.id = state.id;
    this.head = state.head;
    this.log = state.log.slice(-this.opts.logLimit);
    for (const [hash, b] of blobs) {
      if (this.blobs.has(hash)) continue;
      this.blobs.set(hash, b);
      this.blobBytes += b.data.length;
    }
  }

  get memberCount(): number {
    let n = 0;
    for (const s of this.sessions.values()) if (s.member) n++;
    return n;
  }

  members(): MemberState[] {
    const out: MemberState[] = [];
    for (const s of this.sessions.values()) if (s.member) out.push(s.member);
    return out;
  }

  connect(sessionId: string): void {
    this.sessions.set(sessionId, { id: sessionId, member: null });
  }

  disconnect(sessionId: string): Out[] {
    const s = this.sessions.get(sessionId);
    this.sessions.delete(sessionId);
    if (!s?.member) return [];
    const out: Out[] = [{ target: { all: true }, msg: { t: "leave", sessionId } }];
    for (const [key, lock] of this.locks) {
      if (lock.holder === sessionId) {
        this.locks.delete(key);
        out.push({ target: { all: true }, msg: { t: "lock", key, holder: null } });
      }
    }
    if (this.hostSession === sessionId) this.hostSession = null;
    if (this.memberCount === 0) {
      // Room is empty: tier/version constraints reset for the next group.
      this.edition = null;
      this.coreVersion = null;
    }
    return out;
  }

  /** Expire locks. Call periodically. */
  tick(now: number): Out[] {
    const out: Out[] = [];
    for (const [key, lock] of this.locks) {
      if (lock.expires <= now) {
        this.locks.delete(key);
        out.push({ target: { all: true }, msg: { t: "lock", key, holder: null } });
      }
    }
    return out;
  }

  handle(sessionId: string, msg: ClientMsg, now: number): Out[] {
    const s = this.sessions.get(sessionId);
    if (!s) return [];
    if (msg.t === "ping") return [{ target: { to: sessionId }, msg: { t: "pong", ts: msg.ts } }];
    if (msg.t === "hello") return this.onHello(s, msg, now);
    if (!s.member) return [reject(sessionId, "bad-message", "Send hello first")];

    switch (msg.t) {
      case "presence": {
        mergePresence(s.member.presence, msg.patch);
        return [{ target: { except: sessionId }, msg: { t: "presence", sessionId, patch: msg.patch } }];
      }
      case "caps": {
        s.member.client = { ...s.member.client, caps: msg.caps.slice() };
        return [{ target: { all: true }, msg: { t: "member", member: s.member } }];
      }
      case "profile": {
        const me = s.member;
        const taken = new Set<string>();
        for (const m of this.members()) if (m.sessionId !== sessionId && m.user.id !== me.user.id) taken.add(m.user.color);
        const name = msg.name.trim().slice(0, 40) || me.user.name;
        const color = msg.color ? pickColor(msg.color, taken) : me.user.color;
        me.user = { ...me.user, name, color };
        return [{ target: { all: true }, msg: { t: "member", member: me } }];
      }
      case "op":
        return this.onOp(s, msg);
      case "lock.acquire":
        return this.onLockAcquire(sessionId, msg.key, msg.ttlMs ?? DEFAULT_LOCK_TTL, now);
      case "lock.release": {
        const l = this.locks.get(msg.key);
        if (!l || l.holder !== sessionId) return [];
        this.locks.delete(msg.key);
        return [{ target: { all: true }, msg: { t: "lock", key: msg.key, holder: null } }];
      }
      case "blob.put": {
        if (!this.blobs.has(msg.hash)) {
          const size = msg.data.length;
          if (this.blobBytes + size > this.opts.blobLimitBytes) this.evictBlobs(size);
          if (this.blobBytes + size > this.opts.blobLimitBytes) {
            return [{ target: { to: sessionId }, msg: { t: "notice", level: "error", text: "Room blob storage full" } }];
          }
          this.blobs.set(msg.hash, { mime: msg.mime, data: msg.data });
          this.blobAt.set(msg.hash, Date.now());
          this.blobBytes += size;
          this.changes++;
        }
        return [];
      }
      case "blob.get": {
        const b = this.blobs.get(msg.hash);
        return [
          {
            target: { to: sessionId },
            msg: b ? { t: "blob", hash: msg.hash, mime: b.mime, data: b.data } : { t: "blob.missing", hash: msg.hash },
          },
        ];
      }
    }
    return [];
  }

  // ---------------------------------------------------------------------------------------------

  private onHello(s: Session, msg: Extract<ClientMsg, { t: "hello" }>, _now: number): Out[] {
    const sid = s.id;
    if (s.member) return [reject(sid, "bad-message", "Already joined")];
    if (msg.proto !== PROTOCOL_VERSION)
      return [reject(sid, "protocol", `Protocol mismatch: server ${PROTOCOL_VERSION}, client ${msg.proto}. Update Construct Collab.`)];
    if (this.opts.secret !== undefined && msg.secret !== this.opts.secret)
      return [reject(sid, "secret", "Wrong room password")];
    if (this.memberCount >= this.opts.maxMembers)
      return [reject(sid, "full", `Room is full (max ${this.opts.maxMembers} collaborators)`)];

    const ed = msg.client.edition;
    // The tier of the people in the room now (another session of this same user doesn't count: it's
    // being replaced). Not the first joiner's for good: a copy that misread its account while
    // Construct loaded, then rejoined with the right one, turned the host away (live test, 0.3.9).
    this.edition = this.members().find((m) => m.user.id !== msg.user.id && m.client.edition !== "unknown")?.client.edition ?? null;
    if (ed === "guest" && !this.opts.allowGuests)
      return [reject(sid, "guest", "Sign in to your Construct 3 account to collaborate (guests can't join).")];
    if (this.opts.requireSameEdition && ed !== "unknown" && this.edition && ed !== this.edition)
      return [
        reject(
          sid,
          "edition-mismatch",
          `Everyone in this room uses a ${this.edition} Construct 3 account; yours is ${ed}. Collaborators must have the same tier.`,
        ),
      ];
    if (this.opts.requireSameVersion && this.coreVersion && msg.client.coreVersion !== this.coreVersion)
      return [
        reject(sid, "version-mismatch", `Room runs Construct Collab ${this.coreVersion}; you have ${msg.client.coreVersion}.`),
      ];

    const taken = new Set<string>();
    for (const m of this.members()) if (m.user.id !== msg.user.id) taken.add(m.user.color);
    // The same collab user (e.g. reconnecting before their old session timed out) doesn't block
    // their own colour: `taken` already skips their id.
    const color = pickColor(msg.user.color, taken);
    const role = this.hostSession ? "editor" : "host";
    if (role === "host") this.hostSession = sid;
    if (ed !== "unknown" && !this.edition) this.edition = ed;
    if (!this.coreVersion) this.coreVersion = msg.client.coreVersion;

    const member: MemberState = {
      sessionId: sid,
      user: { id: msg.user.id, name: msg.user.name.slice(0, 40), color },
      role,
      client: { ...msg.client },
      presence: {},
    };
    s.member = member;

    const locks: Record<string, string> = {};
    for (const [k, l] of this.locks) locks[k] = l.holder;

    const out: Out[] = [
      {
        target: { to: sid },
        msg: {
          t: "welcome",
          sessionId: sid,
          you: { color, role },
          room: { id: this.id, name: this.opts.name, edition: this.edition, maxMembers: this.opts.maxMembers, coreVersion: this.coreVersion },
          members: this.members().filter((m) => m.sessionId !== sid),
          head: this.head,
          locks,
        },
      },
      { target: { except: sid }, msg: { t: "join", member } },
    ];
    if (ed === "unknown")
      out.push({
        target: { to: sid },
        msg: { t: "notice", level: "warn", text: "Couldn't detect your Construct 3 account tier; tier matching is skipped for you." },
      });

    // Fresh join (no history in this room): send the latest images of every object type edited
    // during the session, since their project file may predate those edits (D17).
    const fresh = msg.lastSeq === undefined || (msg.roomId !== undefined && msg.roomId !== this.id);
    if (fresh) {
      const latest = new Map<string, LogEntry>();
      for (const e of this.log) if (e.op.k === "img.replace") latest.set(e.op.objectType, e);
      for (const e of latest.values())
        out.push({ target: { to: sid }, msg: { t: "op", seq: e.seq, sessionId: e.sessionId, op: e.op } });
    }

    // Reconnect: replay ops the client missed, or ask for a resync if they were trimmed.
    // lastSeq only means something for this room (a different id = a different/new room).
    const sameRoom = msg.roomId === undefined || msg.roomId === this.id;
    if (msg.lastSeq !== undefined && sameRoom && msg.lastSeq > this.head) {
      out.push({ target: { to: sid }, msg: { t: "resync", reason: "The host restarted and lost recent changes" } });
    } else if (msg.lastSeq !== undefined && sameRoom && msg.lastSeq < this.head) {
      const first = this.log[0]?.seq ?? this.head + 1;
      if (msg.lastSeq + 1 < first) {
        out.push({ target: { to: sid }, msg: { t: "resync", reason: "Missed too many changes while offline" } });
      } else {
        for (const e of this.log)
          if (e.seq > msg.lastSeq)
            out.push({ target: { to: sid }, msg: { t: "op", seq: e.seq, sessionId: e.sessionId, op: e.op } });
      }
    }
    return out;
  }

  private onOp(s: Session, msg: Extract<ClientMsg, { t: "op" }>): Out[] {
    const sid = s.id;
    const op = msg.op;

    if (op.k === "img.replace") {
      const lock = this.locks.get(`img:${op.objectType}`);
      if (!lock || lock.holder !== sid)
        return [{ target: { to: sid }, msg: { t: "op.reject", clientOpId: msg.clientOpId, reason: "Image lock not held" } }];
    }

    if (isEventOp(op)) {
      if (msg.baseSeq > this.head)
        return [{ target: { to: sid }, msg: { t: "op.reject", clientOpId: msg.clientOpId, reason: "baseSeq from the future" } }];
      const first = this.log[0]?.seq ?? this.head + 1;
      if (msg.baseSeq + 1 < first && this.head > msg.baseSeq)
        return [{ target: { to: sid }, msg: { t: "resync", reason: "Your change is based on a version that is too old" } }];
      const concurrent: EventOp[] = [];
      for (const e of this.log)
        if (e.seq > msg.baseSeq && e.sessionId !== sid && isEventOp(e.op) && e.op.sheet === op.sheet) concurrent.push(e.op);
      const transformed = transformList([op], concurrent, true);
      if (transformed.length === 0)
        return [
          {
            target: { to: sid },
            msg: { t: "op.reject", clientOpId: msg.clientOpId, reason: "Conflict: the event you changed was removed or replaced by a collaborator" },
          },
        ];
      const out: Out[] = [];
      transformed.forEach((t, i) => {
        // Only the last emitted op carries the clientOpId (it acks the submission).
        out.push(...this.append(sid, t, i === transformed.length - 1 ? msg.clientOpId : undefined));
      });
      return out;
    }

    return this.append(sid, op, msg.clientOpId);
  }

  private append(sid: string, op: Op, clientOpId?: string): Out[] {
    const seq = ++this.head;
    this.changes++;
    this.log.push({ seq, sessionId: sid, clientOpId, op: this.coalesce(op) });
    if (this.log.length > this.opts.logLimit) this.log.splice(0, this.log.length - this.opts.logLimit);
    return [{ target: { all: true }, msg: { t: "op", seq, sessionId: sid, clientOpId, op } }];
  }

  /** D60: live drags send a move per frame. In the log (what late joiners replay), successive moves
   *  of one object collapse into the newest entry, so they don't push older changes out. Only a move
   *  directly after the same object's previous move (nothing else about it in between) merges. */
  private coalesce(op: Op): Op {
    if (op.k !== "inst.transform") return op;
    for (let i = this.log.length - 1, n = 0; i >= 0 && n < 64; i--, n++) {
      const e = this.log[i].op as Op & { gid?: string };
      if (e.gid !== op.gid) continue;
      if (e.k === "inst.transform" && e.layout === op.layout) {
        this.log.splice(i, 1);
        return { ...op, t: { ...e.t, ...op.t } };
      }
      break;
    }
    return op;
  }

  private onLockAcquire(sid: string, key: string, ttlMs: number, now: number): Out[] {
    const l = this.locks.get(key);
    if (l && l.holder !== sid && l.expires > now) return [{ target: { to: sid }, msg: { t: "lock.denied", key, holder: l.holder } }];
    const isNew = !l || l.holder !== sid;
    this.locks.set(key, { holder: sid, expires: now + Math.min(Math.max(ttlMs, 1000), 10 * 60_000) });
    return isNew ? [{ target: { all: true }, msg: { t: "lock", key, holder: sid } }] : [];
  }
}

function reject(sid: string, reason: Extract<ServerMsg, { t: "reject" }>["reason"], message: string): Out {
  return { target: { to: sid }, msg: { t: "reject", reason, message } };
}

/** Shallow merge; `null` values clear a field. */
export function mergePresence(into: Presence, patch: Presence): void {
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined) delete (into as Record<string, unknown>)[k];
    else (into as Record<string, unknown>)[k] = v;
  }
}

function randomId(): string {
  let s = "";
  for (let i = 0; i < 16; i++) s += Math.floor(Math.random() * 36).toString(36);
  return s;
}

export { CORE_VERSION };
