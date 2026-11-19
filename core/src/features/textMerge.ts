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

const same = (x: Hunk, y: Hunk) => x.start === y.start && x.end === y.end && x.lines.length === y.lines.length && x.lines.every((l, k) => l === y.lines[k]);

/** Merge `mine` and `theirs`, both edited from `base`. Null when their edits overlap differently. */
export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const b = base.split("\n");
  const hm = diffLines(b, mine.split("\n")), ht = diffLines(b, theirs.split("\n"));
  const all = [...hm.map((h) => ({ h, mine: true })), ...ht.map((h) => ({ h, mine: false }))].sort((x, y) => x.h.start - y.h.start || x.h.end - y.h.end);
  const out: string[] = [];
  let pos = 0;
  let last: Hunk | null = null;
  for (const { h } of all) {
    if (last && same(last, h)) continue; // both made the identical change
    // Overlapping (or touching insertions at the same point) changes from both sides: conflict.
    if (last && (h.start < last.end || (h.start === last.start && h.start === last.end))) return null;
    if (h.start < pos) return null;
    out.push(...b.slice(pos, h.start), ...h.lines);
    pos = h.end;
    last = h;
  }
  out.push(...b.slice(pos));
  return out.join("\n");
}
