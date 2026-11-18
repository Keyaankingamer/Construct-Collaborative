// Operational transform for event-sheet ops addressed by tree paths.
// See docs/ARCHITECTURE.md §6.3.
//
// Terminology:
//  - A "row ref" path points at an existing row (delete/replace targets, descendants).
//  - An "insert position" path points at a gap between siblings (insert targets).
//  - tieShift: when two inserts target the same position, the op being transformed
//    moves after the other one if tieShift is true. The server uses tieShift=true
//    (already-sequenced ops win); clients transforming a remote op against their own
//    pending ops use tieShift=false (the remote op was sequenced first).

import type { EventOp, Path } from "./protocol.js";

function samePrefix(a: Path, b: Path, len: number): boolean {
  if (a.length < len || b.length < len) return false;
  for (let i = 0; i < len; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function pathEquals(a: Path, b: Path): boolean {
  return a.length === b.length && samePrefix(a, b, a.length);
}

/** Is `p` a strict descendant of `q`? */
export function isDescendant(p: Path, q: Path): boolean {
  return p.length > q.length && samePrefix(p, q, q.length);
}

/**
 * Transform one path against an already-applied op.
 * Returns null if the target no longer exists (deleted / replaced ancestor).
 */
export function transformPath(p: Path, against: EventOp, isInsertPos: boolean, tieShift: boolean): Path | null {
  if (against.k === "ev.sheetReplace") return null;
  const q = against.path;
  const L = q.length;

  if (against.k === "ev.replace") {
    // Replacing q swaps its whole subtree; anything inside is gone.
    return isDescendant(p, q) ? null : p;
  }

  if (p.length < L || !samePrefix(p, q, L - 1)) return p; // different branch or shallower
  const idx = p[L - 1];
  const qi = q[L - 1];
  const out = p.slice();

  if (against.k === "ev.insert") {
    const n = against.items.length;
    const isRowAtLevel = p.length > L || !isInsertPos;
    if (qi < idx || (qi === idx && (isRowAtLevel || tieShift))) out[L - 1] = idx + n;
    return out;
  }

  // ev.delete
  const n = against.count;
  if (idx >= qi + n) {
    out[L - 1] = idx - n;
    return out;
  }
  if (idx >= qi) {
    if (p.length > L) return null; // ancestor deleted
    if (!isInsertPos) return null; // the row itself was deleted
    out[L - 1] = qi; // insert position inside deleted range collapses to its start
    return out;
  }
  return out;
}

/** Transform `op` against an already-applied op `against`. Returns 0..n ops (empty = dropped). */
export function transformEventOp(op: EventOp, against: EventOp, tieShift: boolean): EventOp[] {
  if (op.sheet !== against.sheet) return [op];
  if (op.k === "ev.sheetReplace") return [op];

  if (op.k === "ev.insert") {
    const p = transformPath(op.path, against, true, tieShift);
    return p ? [{ ...op, path: p }] : [];
  }
  if (op.k === "ev.replace") {
    const p = transformPath(op.path, against, false, tieShift);
    return p ? [{ ...op, path: p }] : [];
  }
  // ev.delete over a contiguous range: transform each row, regroup into contiguous runs.
  const rows: Path[] = [];
  for (let i = 0; i < op.count; i++) {
    const r = op.path.slice();
    r[r.length - 1] += i;
    const t = transformPath(r, against, false, tieShift);
    if (t) rows.push(t);
  }
  const out: EventOp[] = [];
  for (const r of rows) {
    const last = out[out.length - 1] as Extract<EventOp, { k: "ev.delete" }> | undefined;
    if (
      last &&
      last.path.length === r.length &&
      samePrefix(last.path, r, r.length - 1) &&
      last.path[r.length - 1] + last.count === r[r.length - 1]
    ) {
      last.count++;
    } else {
      out.push({ k: "ev.delete", sheet: op.sheet, path: r, count: 1 });
    }
  }
  // All runs share one parent. Apply highest index first so earlier deletes don't shift later ones.
  return out.reverse();
}

/** Transform a list of ops against a list of already-applied ops (sequentially). */
export function transformList(ops: EventOp[], against: EventOp[], tieShift: boolean): EventOp[] {
  let cur = ops;
  for (const a of against) {
    const next: EventOp[] = [];
    for (const o of cur) next.push(...transformEventOp(o, a, tieShift));
    cur = next;
  }
  return cur;
}

/**
 * Client-side OT helper (ot.js style): given a remote op and our pending (unacked) local ops,
 * return the remote op(s) transformed to apply on our document, and our pending ops transformed
 * to sit after the remote op (what the server will do to them).
 */
export function transformRemoteAgainstPending(
  remote: EventOp,
  pending: EventOp[],
): { remote: EventOp[]; pending: EventOp[] } {
  let remoteOps: EventOp[] = [remote];
  const newPending: EventOp[] = [];
  for (const p of pending) {
    // pending op p is shifted past the remote ops (remote was sequenced first → p yields ties)
    newPending.push(...transformList([p], remoteOps, true));
    // remote ops shifted past p (remote wins ties → no tie shift)
    remoteOps = transformList(remoteOps, [p], false);
  }
  return { remote: remoteOps, pending: newPending };
}
