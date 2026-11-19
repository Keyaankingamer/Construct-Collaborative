// Layer list changes (owner round 5: layers synced live). Pure planning, unit tested in
// core/test/layerModel.test.ts. Lists are bottom → top, as ILayout.GetAllLayers() returns them.
import type { LayersOp } from "@cc/shared";

/** What changed between two layer lists: renames (one name swapped for another in the same slot),
 *  additions, deletions. Null if nothing did. */
export function diffLayers(before: string[], after: string[]): Pick<LayersOp, "added" | "deleted" | "renames"> | null {
  if (before.length === after.length && before.every((n, i) => n === after[i])) return null;
  let added = after.filter((n) => !before.includes(n));
  let deleted = before.filter((n) => !after.includes(n));
  const renames: { from: string; to: string }[] = [];
  // Same count gone and come, same position in the list of survivors: renames.
  if (added.length && added.length === deleted.length) {
    for (const to of [...added]) {
      const from = deleted.find((d) => before.indexOf(d) === after.indexOf(to) || (added.length === 1 && deleted.length === 1));
      if (from === undefined) continue;
      renames.push({ from, to });
      added = added.filter((n) => n !== to);
      deleted = deleted.filter((n) => n !== from);
    }
  }
  return { added, deleted, renames };
}

/** The order to give `current` (already renamed, added, deleted): layers the op knows go in the
 *  op's order; layers it doesn't know (someone else's, made meanwhile) keep their slots. */
export function targetOrder(current: string[], wanted: string[]): string[] {
  const known = current.filter((n) => wanted.includes(n)).sort((a, b) => wanted.indexOf(a) - wanted.indexOf(b));
  let k = 0;
  return current.map((n) => (wanted.includes(n) ? known[k++] : n));
}

/** Where to insert `name` (bottom → top `wanted`): above the nearest layer below it that exists
 *  now, else below the nearest one above it. */
export function insertionPoint(name: string, wanted: string[], existing: string[]): { ref: string; where: "above" | "below" } | null {
  const i = wanted.indexOf(name);
  for (let j = i - 1; j >= 0; j--) if (existing.includes(wanted[j])) return { ref: wanted[j], where: "above" };
  for (let j = i + 1; j < wanted.length; j++) if (existing.includes(wanted[j])) return { ref: wanted[j], where: "below" };
  return existing.length ? { ref: existing[existing.length - 1], where: "above" } : null;
}
