// UNVERIFIED_UI: model tests verify planning, not the Construct dialog adapters.
import type { ComponentDef } from "@cc/shared";

export function validComponents(defs: ComponentDef[]): boolean {
  return defs.length <= 128 && new Set(defs.map((d) => d.name)).size === defs.length &&
    defs.every((d) => typeof d.name === "string" && !!d.name.trim() && d.name.length <= 160 &&
      typeof d.addon === "string" && !!d.addon.trim() && d.addon.length <= 160);
}
export const sameComponents = (a: ComponentDef[], b: ComponentDef[]) =>
  a.length === b.length && a.every((d, i) => d.name === b[i].name && d.addon === b[i].addon);

export function planComponents(have: ComponentDef[], want: ComponentDef[]) {
  if (!validComponents(have) || !validComponents(want)) throw new Error("Invalid component definitions");
  return {
    remove: have.filter((d) => !want.some((w) => w.name === d.name && w.addon === d.addon)),
    add: want.filter((w) => !have.some((d) => d.name === w.name && d.addon === w.addon)),
  };
}
