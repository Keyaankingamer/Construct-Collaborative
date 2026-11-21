// Instance tracking for layout sync (HANDOFF Phase 3). DOM-free, so it is unit-tested with mocks.
//
// Identity (D7): instances that existed when the project was shared are addressed as "uid:<n>",
// assuming everyone opened the same project file. Instances created during the session get
// "<creator>:<localUid>", and every client keeps a gid ↔ local-UID map, because the SDK can't
// choose UIDs (a remote-created copy gets a different UID on each machine).
import type { InstanceOp, SnapshotInst, Transform } from "@cc/shared";

export interface TrackedInst {
  uid: number;
  layout: string;
  layer: string;
  objectType: string;
  t: Transform;
}

export const KEYS = ["x", "y", "w", "h", "angle", "opacity", "z", "depth", "qx", "qy", "qz", "qw", "ox", "oy"] as const;

export interface ReconcilePlan {
  move: { uid: number; t: Partial<Transform> }[];
  layers: { uid: number; layer: string }[];
  create: SnapshotInst[];
  remove: number[];
}

const round = (v: number) => Math.round(v * 100) / 100;

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export class InstanceTracker {
  private snap = new Map<number, TrackedInst>();
  private baselined = new Set<string>();
  private gidToUid = new Map<string, number>();
  private uidToGid = new Map<number, string>();
  /** Instances a collaborator deleted that we couldn't delete here (no SDK delete): uid → who. */
  readonly pendingDeletes = new Map<number, { by: string; layout: string }>();

  constructor(private creator: string) {}

  gidOf(uid: number): string {
    return this.uidToGid.get(uid) ?? `uid:${uid}`;
  }

  uidOf(gid: string): number | null {
    const u = this.gidToUid.get(gid);
    if (u !== undefined) return u;
    const m = /^uid:(\d+)$/.exec(gid);
    return m ? Number(m[1]) : null;
  }

  isBaselined(layout: string): boolean {
    return this.baselined.has(layout);
  }

  /** Diff the instances currently on `layout` against the last scan; returns the ops to share. */
  scan(layout: string, current: TrackedInst[]): InstanceOp[] {
    if (!this.baselined.has(layout)) {
      for (const c of current) this.snap.set(c.uid, c);
      this.baselined.add(layout);
      return [];
    }
    const ops: InstanceOp[] = [];
    const seen = new Set<number>();
    for (const c of current) {
      seen.add(c.uid);
      const prev = this.snap.get(c.uid);
      this.snap.set(c.uid, c);
      if (!prev) {
        const gid = `${this.creator}:${c.uid}`;
        this.map(gid, c.uid);
        ops.push({ k: "inst.create", layout, layer: c.layer, gid, objectType: c.objectType, t: c.t });
        continue;
      }
      const changed: Partial<Transform> = {};
      if (c.layer !== prev.layer) ops.push({ k: "inst.layer", layout, gid: this.gidOf(c.uid), layer: c.layer });
      for (const k of KEYS) if (Math.abs((c.t[k] ?? 0) - (prev.t[k] ?? 0)) > 1e-6) changed[k] = c.t[k];
      if (Object.keys(changed).length) ops.push({ k: "inst.transform", layout, gid: this.gidOf(c.uid), t: changed });
    }
    for (const [uid, prev] of [...this.snap]) {
      if (prev.layout !== layout || seen.has(uid)) continue;
      this.snap.delete(uid);
      if (this.pendingDeletes.delete(uid)) {
        // The user removed an instance a collaborator had already deleted: nothing to share.
        this.unmap(uid);
        continue;
      }
      ops.push({ k: "inst.delete", layout, gid: this.gidOf(uid) });
      this.unmap(uid);
    }
    return ops;
  }

  /** The hot path (D60): diff only these instances (already known ones; no creates / deletes). */
  scanSome(layout: string, items: TrackedInst[]): InstanceOp[] {
    if (!this.baselined.has(layout)) return [];
    const ops: InstanceOp[] = [];
    for (const c of items) {
      const prev = this.snap.get(c.uid);
      if (!prev || prev.layout !== layout) continue;
      this.snap.set(c.uid, c);
      if (c.layer !== prev.layer) ops.push({ k: "inst.layer", layout, gid: this.gidOf(c.uid), layer: c.layer });
      const changed: Partial<Transform> = {};
      for (const k of KEYS) if (Math.abs((c.t[k] ?? 0) - (prev.t[k] ?? 0)) > 1e-6) changed[k] = c.t[k];
      if (Object.keys(changed).length) ops.push({ k: "inst.transform", layout, gid: this.gidOf(c.uid), t: changed });
    }
    return ops;
  }

  /** We created `inst` locally for a collaborator's `gid`: map it and don't report it as new. */
  adopt(gid: string, inst: TrackedInst): void {
    this.map(gid, inst.uid);
    if (this.baselined.has(inst.layout)) this.snap.set(inst.uid, inst);
  }

  /** A remote transform was applied: update the snapshot so it isn't echoed back. */
  noteApplied(uid: number, t: Partial<Transform>): void {
    const prev = this.snap.get(uid);
    if (prev) this.snap.set(uid, { ...prev, t: { ...prev.t, ...t } });
  }

  noteLayerApplied(uid: number, layer: string): void {
    const prev = this.snap.get(uid);
    if (prev) this.snap.set(uid, { ...prev, layer });
  }

  /** A layer was renamed: its instances didn't move, so don't report them as layer changes. */
  renameLayer(layout: string, from: string, to: string): void {
    for (const [uid, s] of this.snap) if (s.layout === layout && s.layer === from) this.snap.set(uid, { ...s, layer: to });
  }

  /** Order-independent fingerprint of a layout's instances (gid, type, layer, rounded transform). */
  digest(list: TrackedInst[]): { hash: string; count: number } {
    const rows = list.map((i) => this.snapshotOf(i)).map((s) => [s.gid, s.objectType, s.layer, ...KEYS.map((k) => round(s.t[k] ?? 0))].join("|"));
    rows.sort();
    return { hash: fnv(rows.join("\n")), count: rows.length };
  }

  snapshotOf(i: TrackedInst): SnapshotInst {
    return { gid: this.gidOf(i.uid), objectType: i.objectType, layer: i.layer, t: i.t };
  }

  /**
   * What to do locally so `current` (our instances on the layout) matches the host's snapshot:
   * move instances whose transform differs, create the ones we lack, and mark the ones the host
   * doesn't have (we can't delete through the SDK, D13).
   */
  reconcile(current: TrackedInst[], snapshot: SnapshotInst[]): ReconcilePlan {
    const plan: ReconcilePlan = { move: [], layers: [], create: [], remove: [] };
    const byUid = new Map(current.map((c) => [c.uid, c]));
    const wanted = new Set<number>();
    for (const s of snapshot) {
      const uid = this.uidOf(s.gid);
      const mine = uid !== null ? byUid.get(uid) : undefined;
      if (!mine || mine.objectType !== s.objectType) {
        plan.create.push(s);
        continue;
      }
      wanted.add(mine.uid);
      if (mine.layer !== s.layer) plan.layers.push({ uid: mine.uid, layer: s.layer });
      const diff: Partial<Transform> = {};
      for (const k of KEYS) if (s.t[k] !== undefined && round(s.t[k]!) !== round(mine.t[k] ?? 0)) diff[k] = s.t[k];
      if (Object.keys(diff).length) plan.move.push({ uid: mine.uid, t: diff });
    }
    for (const c of current) if (!wanted.has(c.uid) && !this.pendingDeletes.has(c.uid)) plan.remove.push(c.uid);
    return plan;
  }

  markRemoteDelete(uid: number, by: string, layout: string): void {
    this.pendingDeletes.set(uid, { by, layout });
  }

  private map(gid: string, uid: number) {
    this.gidToUid.set(gid, uid);
    this.uidToGid.set(uid, gid);
  }

  private unmap(uid: number) {
    const gid = this.uidToGid.get(uid);
    if (gid) this.gidToUid.delete(gid);
    this.uidToGid.delete(uid);
  }
}

/** Did the relative order of the instances in both lists change, or did a new instance appear
 *  somewhere other than the top (where a collaborator's copy puts it)? */
export function zOrderChanged(prev: string[], now: string[]): boolean {
  const had = new Set(prev), has = new Set(now);
  const a = prev.filter((g) => has.has(g)), b = now.filter((g) => had.has(g));
  if (a.some((g, i) => g !== b[i])) return true;
  let top = now.length;
  while (top > 0 && !had.has(now[top - 1])) top--;
  return now.slice(0, top).some((g) => !had.has(g));
}
