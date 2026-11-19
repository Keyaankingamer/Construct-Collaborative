// Layers live (owner round 5): adding, deleting, renaming and reordering a layout's layers.
// Sender: the open layout's layer list (ILayout.GetAllLayers, bottom → top) is compared every second;
//   a change is sent with what was added / deleted / renamed and the new order (layerModel.ts).
// Receiver (in the settings queue, while that layout is open), all through the Layers bar
// (verified r506.4):
//   rename → the layer's properties "Name" row; delete → its context menu "Delete" (confirming the
//   "also deletes its instances" prompt); add → "Insert layer above / below" on a neighbour, then the
//   new item's inline name box + Enter; order → dragging items (synthetic pointer sequence on the
//   Layers bar, never on the layout view). Sub-layers aren't nested on the receiving side.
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

export class LayerSync {
  /** layout → layer names (bottom → top) as last shared */
  private known = new Map<string, string[]>();
  private project: string | null = null;

  constructor(private client: CollabClient, private layout: LayoutSync, private replaying: () => boolean) {
    layout.beforeScan = () => this.tick();
  }

  reset() {
    this.known.clear();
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
    const prev = this.known.get(doc.name);
    if (!prev) return void this.known.set(doc.name, names);
    // A new layer sits in rename mode until the user names it: send once they're done.
    if (document.querySelector(`${SEL.layersBar} ${SEL.treeEditInput}`)) return;
    const d = diffLayers(prev, names);
    this.known.set(doc.name, names);
    if (!d) return;
    for (const r of d.renames) this.layout.renameLayer(doc.name, r.from, r.to);
    const op: LayersOp = { k: "layout.layers", layout: doc.name, layers: names, ...d };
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
        const at = insertionPoint(n, op.layers, names());
        const ref = at && item(at.ref);
        if (!at || !ref || !(await menuAction(ref, at.where === "above" ? "Insert layer above" : "Insert layer below", current))) return false;
        let input: HTMLInputElement | null = null;
        if (!(await until(() => !!(input = view.bar.querySelector(SEL.treeEditInput) as HTMLInputElement | null), current))) return false;
        input!.value = n;
        input!.dispatchEvent(new Event("input", { bubbles: true }));
        for (const t of ["keydown", "keypress", "keyup"])
          input!.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        if (!(await until(() => names().includes(n) && !view.bar.querySelector(SEL.treeEditInput), current))) return false;
      }
      // Order: the Layers bar lists top → bottom; drag each layer into its slot from the top.
      const want = targetOrder(names(), op.layers).reverse();
      for (let i = 0; i < want.length; i++) {
        const shown = () => [...names()].reverse();
        if (shown()[i] === want[i]) continue;
        const src = item(want[i]), dst = item(shown()[i]);
        if (!src || !dst || !current()) return false;
        await dragRowAbove(src, dst);
        if (!(await until(() => shown()[i] === want[i], current))) return false;
      }
      return current() && targetOrder(names(), op.layers).every((n, i) => names()[i] === n);
    } finally {
      hide.remove();
      view.restore();
      this.known.set(op.layout, names());
      await sleep(0);
    }
  }
}
