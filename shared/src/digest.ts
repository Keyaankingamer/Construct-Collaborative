// Event sheet digests for drift detection (HANDOFF Phase 4).
//
// Each client publishes, in presence, a digest of the sheet it has open: one entry per root row,
// "sig" or "sig.deep". `deep` (own content + all descendants) is left out when part of the row's
// subtree is collapsed, because then that client can't see the children. Two digests taken at the
// same server seq (with no pending local/remote ops on either side) must match; if not, the
// copies have drifted and the host resyncs the sheet.

export interface SheetDigest {
  sheet: string;
  /** Server head seq the digest was taken at. Only digests with equal seq are comparable. */
  seq: number;
  rows: string[];
}

export function digestEntry(sig: string, deep: string | null): string {
  return deep === null ? sig : `${sig}.${deep}`;
}

/** Index of the first root row that differs, or -1 when the digests agree. */
export function firstDigestMismatch(a: readonly string[], b: readonly string[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (i >= a.length || i >= b.length) return i;
    const [sa, da] = a[i].split(".");
    const [sb, db] = b[i].split(".");
    if (sa !== sb) return i;
    if (da !== undefined && db !== undefined && da !== db) return i;
  }
  return -1;
}

export function digestsMatch(a: SheetDigest, b: SheetDigest): boolean {
  return a.sheet === b.sheet && firstDigestMismatch(a.rows, b.rows) === -1;
}
