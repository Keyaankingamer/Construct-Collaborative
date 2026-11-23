// Project items (layouts, event sheets, timelines, flowcharts) through Construct's own Project Bar
// (owner round 14, D75). Verified r506.4:
//  - every item and root folder has a context menu with Copy / Paste / Rename / Delete;
//  - "Copy" writes the item's full contents as Construct clipboard JSON with
//    navigator.clipboard.writeText, and "Paste" on a folder reads it with readText: both are
//    answered in memory here, so the user's clipboard is never touched;
//  - pasting an item whose name exists makes a renamed copy ("Timeline 2"): it never replaces;
//  - deleting an item also removes the events that refer to it (a layout's "Go to layout"), so a
//    content change is never applied as delete + paste (see itemModels.ts).
// Menus and the inline name box are kept invisible while we drive them.
import { SEL } from "../selectors.js";
import { hideUi, sleep, synthClick, synthCopy, synthPaste } from "../dom.js";

export type ItemKind = "layout" | "eventSheet" | "timeline" | "flowchart";
export const ITEM_KINDS: ItemKind[] = ["layout", "eventSheet", "timeline", "flowchart"];

const nameOf = (it: Element) => it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim() ?? "";
const isRoot = (it: Element) => !!it.parentElement?.parentElement?.matches(SEL.tree);

/** The root folder of a kind ("Layouts", …), found by its class, not its (translated) name. */
export function rootFolder(kind: ItemKind): Element | null {
  for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeItem}.${kind}.${SEL.treeParentClass}`)) if (isRoot(it)) return it;
  return null;
}

/** The item of this kind with this name (anywhere under its root folder; not a subfolder). */
export function findItem(kind: ItemKind, name: string): Element | null {
  for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeItem}.${kind}`)) {
    if (it.classList.contains(SEL.treeParentClass) || isRoot(it)) continue;
    if (nameOf(it) === name) return it;
  }
  return null;
}

function nameEl(it: Element): Element | null {
  return it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
}

/** Right-click a Project Bar item and click a menu entry (Construct ignores clicks on entries that
 *  just appeared, so it waits a moment first). The Project Bar is not the layout view: synthetic
 *  input is safe here. */
async function menu(it: Element, label: string): Promise<boolean> {
  const el = nameEl(it);
  if (!el) return false;
  el.scrollIntoView({ block: "nearest" });
  const r = el.getBoundingClientRect();
  const o = { bubbles: true, cancelable: true, composed: true, button: 2, buttons: 2, clientX: r.x + 10, clientY: r.y + r.height / 2 };
  el.dispatchEvent(new PointerEvent("pointerdown", o));
  el.dispatchEvent(new MouseEvent("mousedown", o));
  el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("contextmenu", o));
  let mi: Element | undefined;
  for (let i = 0; i < 40 && !mi; i++) {
    mi = [...document.querySelectorAll(SEL.menuItem)].find((m) => (m as HTMLElement).offsetParent !== null && (m.querySelector(SEL.menuItemText)?.textContent?.trim() ?? "") === label);
    if (!mi) await sleep(25);
  }
  if (!mi) return false;
  await sleep(300);
  const q = mi.getBoundingClientRect();
  const p = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: q.x + 10, clientY: q.y + q.height / 2, pointerId: 1, pointerType: "mouse", isPrimary: true, view: window };
  mi.dispatchEvent(new PointerEvent("pointerdown", { ...p, buttons: 1 }));
  mi.dispatchEvent(new MouseEvent("mousedown", { ...p, buttons: 1 }));
  mi.dispatchEvent(new PointerEvent("pointerup", { ...p, buttons: 0 }));
  mi.dispatchEvent(new MouseEvent("mouseup", { ...p, buttons: 0 }));
  mi.dispatchEvent(new MouseEvent("click", { ...p, buttons: 0 }));
  return true;
}

/** Run with the Project Bar's menus, name box and confirm dialogs invisible. */
async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const show = hideUi(`${SEL.menu}, ${SEL.menuItem}, ${SEL.projectBar} ${SEL.treeEditInput}, ${SEL.confirmDialog}`);
  try {
    return await fn();
  } finally {
    await sleep(50);
    show();
  }
}

/** Select a Project Bar item (an already selected one isn't clicked again: that starts a rename). */
function select(it: Element) {
  const wrap = it.querySelector(`:scope > ${SEL.treeItemWrap}`);
  if (!wrap?.hasAttribute("selected")) { const el = nameEl(it); if (el) synthClick(el); }
}

/** The item's full contents as Construct clipboard JSON (null if it couldn't be copied). Two routes
 *  (verified r506.4): a copy event on the selected item answers synchronously for layouts, event
 *  sheets and flowcharts; timelines only copy through the menu's Copy (navigator.clipboard). */
export async function copyItem(kind: ItemKind, name: string): Promise<string | null> {
  return quietly(async () => {
    for (let tries = 0; tries < 3; tries++) {
      const it = findItem(kind, name);
      if (!it) return null;
      select(it);
      await sleep(60);
      const viaEvent = synthCopy(nameEl(it) ?? it);
      if (viaEvent) return viaEvent;
      let got: string | null = null;
      const clip = navigator.clipboard;
      const orig = clip.writeText;
      clip.writeText = async (t: string) => void (got = t);
      try {
        if (await menu(it, "Copy")) for (let i = 0; i < 40 && got === null; i++) await sleep(25);
      } finally {
        clip.writeText = orig;
      }
      if (got) return got;
      await sleep(400);
    }
    return null;
  });
}

/** Paste clipboard JSON into the kind's root folder. Resolves with the new item's name (Construct
 *  may have renamed it), or null. */
export async function pasteItem(kind: ItemKind, text: string, before: Set<string>): Promise<string | null> {
  return quietly(async () => {
    for (let tries = 0; tries < 3; tries++) {
      const folder = rootFolder(kind);
      if (!folder) return null;
      // a paste event on the selected folder first, then the menu's Paste (as for copying)
      select(folder);
      await sleep(60);
      synthPaste(nameEl(folder) ?? folder, text);
      for (let i = 0; i < 20; i++) {
        const fresh = itemNames(kind).find((n) => !before.has(n));
        if (fresh) return fresh;
        await sleep(25);
      }
      const clip = navigator.clipboard;
      const orig = clip.readText;
      clip.readText = async () => text;
      try {
        await menu(folder, "Paste");
        for (let i = 0; i < 60; i++) {
          const fresh = itemNames(kind).find((n) => !before.has(n));
          if (fresh) return fresh;
          await sleep(25);
        }
      } finally {
        // Construct reads the clipboard asynchronously after the click; keep answering a moment.
        setTimeout(() => (clip.readText = orig), 1500);
      }
      await sleep(400);
    }
    return null;
  });
}

export async function renameItem(kind: ItemKind, from: string, to: string): Promise<boolean> {
  if (from === to) return true;
  return quietly(async () => {
    for (let tries = 0; tries < 3; tries++) {
      const it = findItem(kind, from);
      if (!it) return !!findItem(kind, to);
      await menu(it, "Rename");
      let input: HTMLInputElement | null = null;
      for (let i = 0; i < 40 && !(input = document.querySelector(`${SEL.projectBar} ${SEL.treeEditInput}`)); i++) await sleep(25);
      if (input) {
        input.value = to;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        for (const t of ["keydown", "keypress", "keyup"])
          input.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        for (let i = 0; i < 40 && !findItem(kind, to); i++) await sleep(25);
        if (findItem(kind, to)) return true;
      }
      await sleep(400);
    }
    return false;
  });
}

export async function deleteItem(kind: ItemKind, name: string): Promise<boolean> {
  return quietly(async () => {
    for (let tries = 0; tries < 3; tries++) {
      const it = findItem(kind, name);
      if (!it) return true;
      await menu(it, "Delete");
      let dlg: Element | null = null;
      for (let i = 0; i < 40 && !(dlg = document.querySelector(`${SEL.confirmDialog}[open]`)); i++) await sleep(25);
      const ok = dlg?.querySelector(SEL.confirmOk) as HTMLElement | null;
      if (ok) {
        ok.click();
        for (let i = 0; i < 40 && findItem(kind, name); i++) await sleep(25);
        if (!findItem(kind, name)) return true;
      } else (dlg?.querySelector(SEL.confirmCancel) as HTMLElement | null)?.click(); // e.g. "can't delete the last layout"
      await sleep(400);
    }
    return false;
  });
}

/** Names of all items of a kind (not folders). */
export function itemNames(kind: ItemKind): string[] {
  const out: string[] = [];
  for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeItem}.${kind}`)) {
    if (it.classList.contains(SEL.treeParentClass) || isRoot(it)) continue;
    const n = nameOf(it);
    if (n) out.push(n);
  }
  return out;
}
