// Reconcile definitions without mistaking a delete + add for a rename. Only an observed,
// committed edit of the name field authorizes renaming (and preserving instance values).
import type { IvarDef, IvarRename } from "@cc/shared";

export const sameIvar = (a: IvarDef, b: IvarDef) =>
  a.name === b.name && a.type === b.type && a.initial === b.initial && a.show === b.show && a.description === b.description;

export function planIvars(have: IvarDef[], want: IvarDef[], renames: IvarRename[] = []) {
  const current = have.map((d) => ({ ...d }));
  const rename: { from: string; def: IvarDef }[] = [];
  // Keep edits in their original order: A -> B -> C must retain A's per-instance values.
  for (const r of renames) {
    const old = current.find((d) => d.name === r.from);
    if (!old || current.some((d) => d.name === r.to)) continue;
    const def = { ...old, name: r.to };
    rename.push({ from: r.from, def });
    old.name = r.to;
  }
  return {
    rename,
    remove: current.filter((d) => !want.some((w) => w.name === d.name)),
    add: want.filter((w) => !current.some((d) => d.name === w.name)),
    edit: want.filter((w) => {
      const d = current.find((x) => x.name === w.name);
      return d && !sameIvar(d, w);
    }),
  };
}
