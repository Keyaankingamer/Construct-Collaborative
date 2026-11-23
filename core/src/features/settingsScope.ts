// Project, layout and layer settings (owner round 5: "project settings synced live"). The properties
// bar shows them when the project root or a layout is selected in the Project Bar, or a layer in the
// Layers bar (verified r506.4: first sections "About/…", "Layout/Effects/Editor", "Layer properties/…").
// Edits replay like object settings (propsReplay): select the same subject invisibly, set the row,
// put the user's selection back.
import type { SettingScope } from "@cc/shared";
import { SEL } from "../selectors.js";
import { getActiveDoc } from "../editor.js";
import { quiet, sleep, synthClick } from "../dom.js";
import { FILE_ORDER, findItem, type FolderKind } from "./projectItems.js";

/** A synthetic click at a point (on a tree's background, never the layout view). */
function clickAt(el: Element, x: number, y: number) {
  const o = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: x, clientY: y };
  el.dispatchEvent(new PointerEvent("pointerdown", { ...o, buttons: 1 }));
  el.dispatchEvent(new MouseEvent("mousedown", { ...o, buttons: 1 }));
  el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("click", { ...o, buttons: 0 }));
}

/** Click a tree item's name for a replay. A click on an item that's already selected starts
 *  renaming it a moment later (live test: the project's name box opened on a collaborator's
 *  screen and stalled the queue), so any rename box that opens in that tree right after is
 *  cancelled with Escape. */
export function clickTreeItem(name: Element) {
  const tree = name.closest(SEL.tree);
  const item = name.closest(SEL.treeItem);
  // An item that's already selected doesn't show its properties again on a click (it starts a
  // rename instead, verified r506.4): deselect first by clicking the tree's empty background, or
  // another item if the tree is full.
  if (tree && item?.hasAttribute("selected")) {
    const r = tree.getBoundingClientRect();
    const x = r.left + 20, y = r.bottom - 6;
    const hit = document.elementFromPoint(x, y);
    const other = [...tree.querySelectorAll(SEL.treeItem)].find((i) => i !== item && !i.contains(item))?.querySelector(SEL.treeItemName);
    if (hit === tree) clickAt(tree, x, y);
    else if (other) synthClick(other);
  }
  synthClick(name);
  if (!tree) return;
  quiet((async () => {
    for (let i = 0; i < 30; i++) {
      await sleep(40);
      const box = tree.querySelector(SEL.treeEditInput);
      if (box) {
        for (const t of ["keydown", "keyup"])
          box.dispatchEvent(new KeyboardEvent(t, { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true }));
        return;
      }
    }
  })());
}

export interface ScopeSubject { scope: SettingScope; layout: string | null; layer: string | null }

/** Rows not synced per scope: names (renames change the project's structure; layers sync their own
 *  names) and per-user editor state (grid, snapping, margins, visible/locked/parallax in editor). */
export const SCOPE_SKIP: Record<Exclude<SettingScope, "file">, { sections: Set<string>; rows: Set<string> }> = {
  project: { sections: new Set(), rows: new Set(["about\u0000Name"]) },
  layout: { sections: new Set(["editor"]), rows: new Set(["layout\u0000Name"]) },
  layer: { sections: new Set(["editor"]), rows: new Set(["layer properties\u0000Name"]) },
};

export function skipScopedRow(scope: SettingScope, section: string, label: string): boolean {
  if (scope === "file") return label === "Name"; // renaming a file is a file change, not a setting
  const s = SCOPE_SKIP[scope as Exclude<SettingScope, "file">];
  const sec = section.toLowerCase();
  return s.sections.has(sec) || s.rows.has(`${sec}\u0000${label}`);
}

/** The project / layout / layer the properties bar shows, or null (an object type, or nothing). */
export function settingsScope(): ScopeSubject | null {
  const bar = document.querySelector(SEL.propertiesBar);
  if (!bar) return null;
  let first: string | null = null;
  let section = "";
  let name: string | null = null;
  for (const row of bar.querySelectorAll(SEL.propRow)) {
    if (row.classList.contains("propertyGroup")) {
      section = (row.querySelector(SEL.propName)?.textContent || row.textContent || "").trim().toLowerCase();
      first ??= section;
      continue;
    }
    if (section === first && name === null && row.querySelector(SEL.propName)?.textContent?.trim() === "Name") {
      const v = row.querySelector(SEL.propValue);
      name = ((v?.querySelector("input") as HTMLInputElement | null)?.value ?? v?.textContent ?? "").trim();
    }
  }
  if (first === "about") return { scope: "project", layout: null, layer: null };
  if (first === "layout" && name) return { scope: "layout", layout: name, layer: null };
  if (first === "layer properties" && name) {
    const doc = getActiveDoc();
    return doc?.kind === "layout" ? { scope: "layer", layout: doc.name, layer: name } : null;
  }
  // a project file selected in the Project Bar: its own settings (sync audit)
  if (first) {
    const sel = document.querySelector(`${SEL.projectBar} ${SEL.treeItemWrap}[selected]`)?.parentElement;
    if (sel) for (const kind of FILE_ORDER) {
      const n = treeName(sel)?.textContent?.trim();
      if (n && findItem(kind, n) === sel) return { scope: "file", layout: n, layer: kind };
    }
  }
  return null;
}

export const sameScope = (a: ScopeSubject | null, b: { scope?: SettingScope; layout?: string | null; layer?: string | null } | null) =>
  !!a && !!b && a.scope === b.scope && (a.layout ?? null) === (b.layout ?? null) && (a.layer ?? null) === (b.layer ?? null);

function treeName(item: Element | null | undefined): Element | null {
  return item?.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`) ?? null;
}

/** The Layers bar, switching to its tab if another one (the Tilemap bar) is showing. `restore`
 *  switches back. Null when the active document isn't a layout. */
export async function showLayersBar(): Promise<{ bar: Element; restore: () => void } | null> {
  const bar = document.querySelector(SEL.layersBar);
  if (bar) return { bar, restore: () => {} };
  const tab = [...document.querySelectorAll(SEL.paneTab)].find((t) => /^Layers\b/.test(t.textContent?.trim() ?? ""));
  if (!tab) return null;
  const was = [...(tab.parentElement?.querySelectorAll(SEL.paneTab) ?? [])].find((t) => t.hasAttribute("active"));
  synthClick(tab);
  for (let i = 0; i < 20 && !document.querySelector(SEL.layersBar); i++) await sleep(25);
  const shown = document.querySelector(SEL.layersBar);
  return shown ? { bar: shown, restore: () => { if (was && was !== tab && was.isConnected) synthClick(was); } } : null;
}

export function layerItem(bar: Element, name: string): Element | null {
  for (const it of bar.querySelectorAll(SEL.treeItem)) if (treeName(it)?.textContent?.trim() === name) return it;
  return null;
}

/** Show `want`'s settings in the properties bar. Never clicks an item that's already selected:
 *  a second click on a tree item starts renaming it (verified r506.4). */
export async function selectScope(want: ScopeSubject): Promise<boolean> {
  if (sameScope(settingsScope(), want)) return true;
  if (want.scope === "project") {
    const n = treeName(document.querySelector(`${SEL.projectBar} ${SEL.treeProject}`));
    if (n) clickTreeItem(n);
  } else if (want.scope === "file") {
    const n = treeName(findItem((want.layer ?? "general") as FolderKind, want.layout ?? ""));
    if (n) clickTreeItem(n);
  } else if (want.scope === "layout") {
    const it = [...document.querySelectorAll(`${SEL.projectBar} ${SEL.treeLayout}`)].find((i) => treeName(i)?.textContent?.trim() === want.layout);
    const n = treeName(it);
    if (n) clickTreeItem(n);
  } else {
    const doc = getActiveDoc();
    if (doc?.kind !== "layout" || doc.name !== want.layout) return false;
    const view = await showLayersBar();
    const n = treeName(view && layerItem(view.bar, want.layer ?? ""));
    if (n) clickTreeItem(n);
  }
  for (let i = 0; i < 10 && !sameScope(settingsScope(), want); i++) await sleep(20);
  return sameScope(settingsScope(), want);
}
