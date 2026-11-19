// Layers live (owner round 5): adding, deleting, renaming, reordering and nesting a layout's layers.
// Sender: the open layout's layer list (ILayout.GetAllLayers, bottom → top; sub-layers come before
//   their parent) and, from the Layers bar, each layer's parent are compared before every instance
//   scan; a change is sent with what was added / deleted / renamed, the new order and the nesting.
// Receiver (in the settings queue, while that layout is open), all through the Layers bar
// (verified r506.4):
//   rename → the layer's properties "Name" row; delete → its context menu "Delete" (confirming the
//   "also deletes its instances" prompt); add → "Insert layer above / below" on a neighbour, or
//   "Insert sub-layer" on its parent, then the new item's inline name box + Enter; nesting → drag the
//   item onto the middle of its new parent, or above a top-level layer to un-nest; order → drag items
//   above their siblings (synthetic pointer sequence on the Layers bar, never on the layout view).
// In the bar a parent item is followed by a sibling ui-treeitem-children holding its sub-layers;
// the bar's top-to-bottom order is the SDK list reversed.
import type { LayersOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { LayoutSync } from "./layout.js";
import { SEL } from "../selectors.js";
import { getActiveDoc, projectKey } from "../editor.js";
import { h, log, sleep } from "../dom.js";
import { diffLayers, insertionPoint, targetOrder } from "./layerModel.js";
import { layerItem, selectScope, showLayersBar } from "./settingsScope.js";
import { findRow, setControl } from "./propsRows.js";
import { dragRowAbove, menuAction, until } from "./experimental/dialogTools.js";

const itemName = (it: Element) => it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim() ?? "";

/** Each layer's parent (absent = top level), from the Layers bar. */
export function readParents(bar: Element): Record<string, string> {
  const out: Record<string, string> = {};
  for (const it of bar.querySelectorAll(SEL.treeItem)) {
    const box = it.parentElement?.closest(SEL.treeChildren);
    const parent = box?.previousElementSibling;
    if (parent?.matches(SEL.treeItem)) out[itemName(it)] = itemName(parent);
  }
  return out;
}

const sameParents = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

export class LayerSync {
  /** layout → layer names (bottom → top) and nesting as last shared */
  private known = new Map<string, { names: string[]; parents: Record<string, string> | null }>();
  private project: string | null = null;

  constructor(private client: CollabClient, private layout: LayoutSync, private replaying: () => boolean) {
    layout.beforeScan = () => this.tick();
  }

  reset() {
    this.known.clear();
  }

  /** The Layers bar's nesting, if it's showing exactly this layout's layers. */
  private parentsNow(names: string[]): Record<string, string> | null {
    const bar = document.querySelector(SEL.layersBar);
    if (!bar) return null;
    const shown = [...bar.querySelectorAll(SEL.treeItem)].map(itemName);
    return shown.length === names.length && shown.every((n) => names.includes(n)) ? readParents(bar) : null;
  }

  /** Timer: send the open layout's layer changes. */
  tick() {
    if (!this.client.live || this.replaying() || this.layout.suspended) return;
    const key = projectKey();
    if (key !== this.project) {
      // another project: its layouts' layers aren't changes to this one's
      this.project = key;
      this.known.clear();
    }
    const doc = getActiveDoc();
    if (doc?.kind !== "layout") return;
    const names = this.layout.layerNames(doc.name);
    if (!names) return;
    // A new layer sits in rename mode until the user names it: send once they're done.
    if (document.querySelector(`${SEL.layersBar} ${SEL.treeEditInput}`)) return;
    const parents = this.parentsNow(names);
    const prev = this.known.get(doc.name);
    if (!prev) return void this.known.set(doc.name, { names, parents });
    const d = diffLayers(prev.names, names);
    // Nesting is only compared when the Layers bar showed it both times (its tab may be hidden).
    const nested = parents && prev.parents && !sameParents(prev.parents, parents);
    this.known.set(doc.name, { names, parents: parents ?? prev.parents });
    if (!d && !nested) return;
    const change = d ?? { added: [], deleted: [], renames: [] };
    for (const r of change.renames) this.layout.renameLayer(doc.name, r.from, r.to);
    const op: LayersOp = { k: "layout.layers", layout: doc.name, layers: names, ...change, ...(parents ? { parents } : {}) };
    log("layout.layers", op);
    this.client.submit(op);
  }

  async apply(op: LayersOp, current: () => boolean): Promise<boolean> {
    const names = () => this.layout.layerNames(op.layout) ?? [];
    if (getActiveDoc()?.name !== op.layout || !this.layout.layerNames(op.layout)) return false;
    const view = await showLayersBar();
    if (!view) return false;
    const hide = h("style", {}, `${SEL.menu}, ${SEL.menuItem}, ${SEL.confirmDialog} { opacity: 0 !important; }`);
    document.head.append(hide);
    const item = (name: string) => layerItem(view.bar, name)?.querySelector(`:scope > ${SEL.treeItemWrap}`) ?? null;
    const parentOf = (n: string) => readParents(view.bar)[n] ?? null;
    const display = () => [...names()].reverse(); // the bar's top-to-bottom order
    try {
      for (const r of op.renames) {
        if (!names().includes(r.from) || names().includes(r.to)) continue;
        if (!(await selectScope({ scope: "layer", layout: op.layout, layer: r.from })) || !current()) return false;
        const control = findRow({ section: "Layer properties", label: "Name", nth: 0 })?.querySelector(SEL.propControl);
        if (!control || !setControl(control, r.to) || !(await until(() => names().includes(r.to), current))) return false;
        this.layout.renameLayer(op.layout, r.from, r.to);
      }
      for (const n of op.deleted) {
        if (!names().includes(n) || names().length < 2) continue;
        const it = item(n);
        if (!it || !(await menuAction(it, "Delete", current))) return false;
        // "Delete layer … will also delete all the instances on it": the sender deleted them too.
        if (!(await until(() => {
          const c = document.querySelector(`${SEL.confirmDialog}[open]`);
          if (c) (c.querySelector(SEL.confirmOk) as HTMLElement | null)?.click();
          return !names().includes(n);
        }, current, 3000))) return false;
      }
      for (const n of op.layers) {
        if (!op.added.includes(n) || names().includes(n)) continue;
        const parent = op.parents?.[n];
        let ref: Element | null, action: string;
        if (parent && names().includes(parent)) {
          ref = item(parent);
          action = "Insert sub-layer";
        } else {
          const at = insertionPoint(n, op.layers, names());
          ref = at && item(at.ref);
          action = at?.where === "below" ? "Insert layer below" : "Insert layer above";
        }
        if (!ref || !(await menuAction(ref, action, current))) return false;
        let input: HTMLInputElement | null = null;
        if (!(await until(() => !!(input = view.bar.querySelector(SEL.treeEditInput) as HTMLInputElement | null), current))) return false;
        input!.value = n;
        input!.dispatchEvent(new Event("input", { bubbles: true }));
        for (const t of ["keydown", "keypress", "keyup"])
          input!.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        if (!(await until(() => names().includes(n) && !view.bar.querySelector(SEL.treeEditInput), current))) return false;
      }
      // Nesting: drag onto the new parent's middle, or above a top-level layer to un-nest.
      if (op.parents) {
        for (const n of display()) {
          if (!op.layers.includes(n)) continue;
          const want = op.parents[n] ?? null;
          if (parentOf(n) === want || (want && !names().includes(want))) continue;
          const src = item(n);
          const dst = want ? item(want) : item(display().find((x) => x !== n && parentOf(x) === null) ?? "");
          if (!src || !dst || !current()) return false;
          await dragRowAbove(src, dst, want ? "onto" : "above");
          if (!(await until(() => parentOf(n) === want, current))) return false;
        }
      }
      // Order: within each parent, drag each layer above the sibling in its slot (stays nested).
      const wantDisplay = [...op.layers].reverse();
      const groups = new Set(display().map(parentOf));
      for (const g of groups) {
        const members = () => display().filter((x) => parentOf(x) === g);
        const want = targetOrder(members(), wantDisplay);
        for (let i = 0; i < want.length; i++) {
          if (members()[i] === want[i]) continue;
          const src = item(want[i]), dst = item(members()[i]);
          if (!src || !dst || !current()) return false;
          await dragRowAbove(src, dst);
          if (!(await until(() => members()[i] === want[i], current))) return false;
        }
      }
      const okOrder = targetOrder(names(), op.layers).every((n, i) => names()[i] === n);
      const okNest = !op.parents || names().every((n) => !op.layers.includes(n) || parentOf(n) === (op.parents![n] ?? null) || !names().includes(op.parents![n] ?? n));
      return current() && okOrder && okNest;
    } finally {
      hide.remove();
      view.restore();
      this.known.set(op.layout, { names: names(), parents: readParents(view.bar) });
      await sleep(0);
    }
  }
}
