// Line-based three-way merge for script files (owner round 6: scripts synced live). Two people
// editing different parts of the same script both keep their changes; overlapping edits are a
// conflict (null). Pure, unit tested in core/test/textMerge.test.ts.

/** A change to `base`: lines [start, end) replaced by `lines`. */
export interface Hunk { start: number; end: number; lines: string[] }

/** Hunks turning `a` into `b` (LCS over lines, common prefix/suffix trimmed first). */
export function diffLines(a: string[], b: string[]): Hunk[] {
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf), B = b.slice(pre, b.length - suf);
  const n = A.length, m = B.length;
  if (!n && !m) return [];
  if (!n || !m || n * m > 4_000_000) return [{ start: pre, end: pre + n, lines: B }]; // one block (huge edits)
  // LCS lengths, then walk back to matching lines
  const L = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i * (m + 1) + j] = A[i] === B[j] ? L[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(L[(i + 1) * (m + 1) + j], L[i * (m + 1) + j + 1]);
  const hunks: Hunk[] = [];
  let i = 0, j = 0, hs = -1, hl: string[] = [];
  const flush = (at: number) => {
    if (hs >= 0) hunks.push({ start: pre + hs, end: pre + at, lines: hl });
    hs = -1;
    hl = [];
  };
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) {
      flush(i);
      i++;
      j++;
    } else if (j < m && (i >= n || L[i * (m + 1) + j + 1] >= L[(i + 1) * (m + 1) + j])) {
      if (hs < 0) hs = i;
      hl.push(B[j++]);
    } else {
      if (hs < 0) hs = i;
      i++;
    }
  }
  flush(i);
  return hunks;
}


/** Three-way merge of two edited copies of `b` (any units: lines, characters). `fallback` merges a
 *  region both sides changed (its base, mine, theirs); without it such a region is a conflict. */
function mergeSeq(b: string[], hm: Hunk[], ht: Hunk[], fallback?: (base: string[], mine: string[], theirs: string[]) => string[] | null): string[] | null {
  const all = [...hm.map((h) => ({ h, mine: true })), ...ht.map((h) => ({ h, mine: false }))].sort((x, y) => x.h.start - y.h.start || x.h.end - y.h.end);
  // groups of changes that overlap (or are insertions at the same point)
  const groups: { start: number; end: number; items: { h: Hunk; mine: boolean }[] }[] = [];
  for (const it of all) {
    const g = groups[groups.length - 1];
    if (g && (it.h.start < g.end || (it.h.start === g.end && (it.h.start === it.h.end || g.start === g.end)) || (it.h.start === g.start && it.h.start === g.end))) {
      g.items.push(it);
      g.end = Math.max(g.end, it.h.end);
    } else groups.push({ start: it.h.start, end: it.h.end, items: [it] });
  }
  const out: string[] = [];
  let pos = 0;
  for (const g of groups) {
    out.push(...b.slice(pos, g.start));
    pos = g.end;
    const mineH = g.items.filter((x) => x.mine).map((x) => x.h), theirsH = g.items.filter((x) => !x.mine).map((x) => x.h);
    const apply = (hs: Hunk[]) => {
      const r: string[] = [];
      let p = g.start;
      for (const h of hs) {
        r.push(...b.slice(p, h.start), ...h.lines);
        p = h.end;
      }
      r.push(...b.slice(p, g.end));
      return r;
    };
    if (!mineH.length || !theirsH.length) {
      out.push(...apply(mineH.length ? mineH : theirsH));
      continue;
    }
    const m = apply(mineH), t = apply(theirsH);
    if (m.length === t.length && m.every((x, i) => x === t[i])) { out.push(...m); continue; } // the same change
    const merged = fallback?.(b.slice(g.start, g.end), m, t) ?? null;
    if (!merged) return null;
    out.push(...merged);
  }
  out.push(...b.slice(pos));
  return out;
}

/** Merge `mine` and `theirs`, both edited from `base`. Line by line; where both changed the same
 *  lines, character by character (owner round 14: two people typing on one line both keep their
 *  edits when they're in different places on it). Null when they changed the same characters. */
export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const b = base.split("\n");
  const byChars = (rb: string[], rm: string[], rt: string[]): string[] | null => {
    const cb = [...rb.join("\n")], cm = [...rm.join("\n")], ct = [...rt.join("\n")];
    if (cb.length * Math.max(cm.length, ct.length) > 4_000_000) return null; // too big to compare
    const r = mergeSeq(cb, diffLines(cb, cm), diffLines(cb, ct));
    return r ? r.join("").split("\n") : null;
  };
  const r = mergeSeq(b, diffLines(b, mine.split("\n")), diffLines(b, theirs.split("\n")), byChars);
  return r ? r.join("\n") : null;
}
