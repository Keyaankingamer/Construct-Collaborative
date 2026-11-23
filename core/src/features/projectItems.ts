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

/** 3D models too (sync audit): the SDK can't read or add them, but the Project Bar copies and pastes
 *  them whole (clipboard type "models3d", verified r506.4). */
export type ItemKind = "layout" | "eventSheet" | "timeline" | "flowchart" | "model3d";
export const ITEM_KINDS: ItemKind[] = ["layout", "eventSheet", "timeline", "flowchart", "model3d"];
/** Project file kinds, in the order their root folders appear (Scripts, Sounds, Music, Videos, Fonts,
 *  Icons & screenshots, Files: verified r506.4), plus 3D models (its own folder class). Found by order
 *  and class, never by the (translated) folder name. */
export const FILE_ORDER = ["script", "sound", "music", "video", "font", "icon", "general"] as const;
export type FileRootKind = (typeof FILE_ORDER)[number];
/** Kinds whose Project Bar folders sync (D80, sync audit): items, object types, families, files. */
export type FolderKind = ItemKind | "objectType" | "family" | FileRootKind;
export const FOLDER_KINDS: FolderKind[] = [...ITEM_KINDS, "objectType", "family", ...FILE_ORDER];

const nameOf = (it: Element) => it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim() ?? "";
const isRoot = (it: Element) => !!it.parentElement?.parentElement?.matches(SEL.tree);
/** Which icon an item shows: its sprite sheet and the place in it. Both count: addon icons
 *  (e.g. Array's) come from another sheet at the same place as the folder icon (live test r506.4). */
const iconPos = (it: Element) => {
  const s = (it.querySelector(`:scope > ${SEL.treeItemWrap} > ui-icon`) as HTMLElement | null)?.style;
  return s?.backgroundPosition ? `${s.backgroundImage} ${s.backgroundPosition}` : "";
};

/** The root folders, in Project Bar order. */
function roots(): Element[] {
  return [...document.querySelectorAll(`${SEL.projectBar} ${SEL.treeItem}`)].filter(isRoot);
}

/** The root folder of a kind ("Layouts", …), found by its class (or, for file kinds, its place
 *  among the file folders), not its (translated) name. */
export function rootFolder(kind: FolderKind): Element | null {
  const i = (FILE_ORDER as readonly string[]).indexOf(kind);
  if (i >= 0) return roots().filter((r) => r.classList.contains(SEL.treeFileGroupClass))[i] ?? null;
  return roots().find((r) => r.classList.contains(kind)) ?? null;
}

/** Everything under a kind's root folder (items and subfolders, at any depth). */
function under(kind: FolderKind): Element[] {
  const c = rootFolder(kind)?.nextElementSibling;
  if (!c?.matches(SEL.treeChildren)) return [];
  const all = [...c.querySelectorAll(SEL.treeItem)];
  // Item kinds carry their kind as a class; anything else in there (a family's member object types,
  // listed under it) isn't this kind's. File items have no class.
  return (FILE_ORDER as readonly string[]).includes(kind) ? all : all.filter((it) => it.classList.contains(kind));
}

/** A folder (root, subfolder, or the Timelines bar's "Eases"). One with contents has the folder
 *  class; an empty one looks like an item except for its icon, which is the same folder icon as the
 *  Layouts root's (verified r506.4: every folder shares it, every item kind has its own). */
export function isFolder(it: Element): boolean {
  if (isRoot(it)) return true;
  // A family lists its member object types under it, like a folder's contents: still a family.
  const kids = it.nextElementSibling;
  if (it.classList.contains("family") && kids?.matches(SEL.treeChildren) && kids.querySelector(`:scope > ${SEL.treeItem}.objectType`)) return false;
  if (it.classList.contains(SEL.treeParentClass)) return true;
  const ref = rootFolder("layout");
  return !!ref && iconPos(it) !== "" && iconPos(it) === iconPos(ref);
}

/** The folder an item or folder is in, as a path below the root ("" = the root itself). Each
 *  folder's contents follow it as a sibling container (verified r506.4). */
export function folderPathOf(it: Element): string {
  const parts: string[] = [];
  for (let f = it.parentElement?.previousElementSibling; f && f.matches(SEL.treeItem) && !isRoot(f); f = f.parentElement?.previousElementSibling) parts.unshift(nameOf(f));
  return parts.join("/");
}

/** The item of this kind with this name (anywhere under its root folder; not a folder). */
export function findItem(kind: FolderKind, name: string): Element | null {
  for (const it of under(kind)) {
    if (isFolder(it)) continue;
    if (nameOf(it) === name) return it;
  }
  return null;
}

/** The folder at this path ("" = the kind's root folder). */
export function findFolder(kind: FolderKind, path: string): Element | null {
  if (!path) return rootFolder(kind);
  for (const it of under(kind)) {
    if (!isFolder(it)) continue;
    const p = folderPathOf(it);
    if ((p ? `${p}/` : "") + nameOf(it) === path) return it;
  }
  return null;
}

/** A kind's folders (paths) and where each item is (name → folder path). */
export function folderSnapshot(kind: FolderKind): { folders: Set<string>; placement: Map<string, string> } {
  const folders = new Set<string>(), placement = new Map<string, string>();
  for (const it of under(kind)) {
    const p = folderPathOf(it), n = nameOf(it);
    if (!n) continue;
    if (isFolder(it)) folders.add((p ? `${p}/` : "") + n);
    else placement.set(n, p);
  }
  return { folders, placement };
}

function nameEl(it: Element): Element | null {
  return it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
}

/** Right-click a Project Bar item and click a menu entry (Construct ignores clicks on entries that
 *  just appeared, so it waits a moment first). The Project Bar is not the layout view: synthetic
 *  input is safe here. */
/** A menu label in the editor's language: Construct's own string for it (English if unknown). */
const LABEL_KEYS: Record<string, string> = {
  Copy: "common.copy",
  Paste: "common.paste",
  Rename: "common.rename",
  Delete: "common.delete",
  "Add subfolder": "ui.bars.project.menu.layoutFolderItem.add-subfolder",
};
function localLabel(label: string): string {
  try {
    const t = (globalThis as unknown as { lang?: (k: string) => string }).lang?.(LABEL_KEYS[label] ?? "");
    if (t && !t.startsWith("[")) return t;
  } catch {
    /* no language table */
  }
  return label;
}

async function menu(it: Element, english: string): Promise<boolean> {
  const label = localLabel(english);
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
export async function pasteItem(kind: ItemKind, text: string, before: Set<string>, into = ""): Promise<string | null> {
  return quietly(async () => {
    for (let tries = 0; tries < 3; tries++) {
      // straight into the sender's folder (a custom ease only pastes into Eases)
      const folder = (into && findFolder(kind, into)) || rootFolder(kind);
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
export function itemNames(kind: FolderKind): string[] {
  const out: string[] = [];
  for (const it of under(kind)) {
    if (isFolder(it)) continue;
    const n = nameOf(it);
    if (n) out.push(n);
  }
  return out;
}

// ------------------------------------------------------------------ folders (D80)

/** Clipboard type of each kind's folder paste (verified r506.4 for these four; object types' and
 *  families' folders don't paste, only the menu makes them). */
const PASTE_TYPE: Partial<Record<FolderKind, string>> = { layout: "layouts", eventSheet: "event-sheets", timeline: "timelines", flowchart: "flowcharts" };

const dirOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Type into the inline name box that just opened and confirm. */
async function nameBox(to: string): Promise<boolean> {
  let input: HTMLInputElement | null = null;
  for (let i = 0; i < 40 && !(input = document.querySelector(`${SEL.projectBar} ${SEL.treeEditInput}`)); i++) await sleep(25);
  if (!input) return false;
  input.value = to;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  for (const t of ["keydown", "keypress", "keyup"])
    input.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  return true;
}

/** Close Construct's "not available in the Free Edition" notice if our menu click raised it. */
function closeFreeLimit(): boolean {
  const d = document.querySelector(`${SEL.freeEditionDialog}[open]`);
  if (!d) return false;
  (d.querySelector("button") as HTMLElement | null)?.click();
  return true;
}

/** Make the folder at `path` (its parent must exist): "Add subfolder" (subfolders need a paid
 *  plan), else a folder paste (verified to work for layouts, event sheets, timelines, flowcharts). */
export async function addFolder(kind: FolderKind, path: string): Promise<boolean> {
  if (findFolder(kind, path)) return true;
  const parent = findFolder(kind, dirOf(path));
  if (!parent) return false;
  return quietly(async () => {
    for (let tries = 0; tries < 2 && !findFolder(kind, path); tries++) {
      await menu(parent, "Add subfolder");
      await sleep(150);
      if (!closeFreeLimit() && (await nameBox(baseOf(path)))) {
        for (let i = 0; i < 40 && !findFolder(kind, path); i++) await sleep(25);
        continue;
      }
      const type = PASTE_TYPE[kind];
      if (!type) return false;
      select(parent);
      await sleep(60);
      synthPaste(nameEl(parent) ?? parent, JSON.stringify({ "is-c3-clipboard-data": true, type, ...(kind === "layout" ? { families: [], "object-types": [] } : {}), items: [], folders: [{ name: baseOf(path), items: [], subfolders: [] }] }));
      for (let i = 0; i < 40 && !findFolder(kind, path); i++) await sleep(25);
    }
    return !!findFolder(kind, path);
  });
}

export async function renameFolder(kind: FolderKind, from: string, to: string): Promise<boolean> {
  if (findFolder(kind, to)) return !findFolder(kind, from);
  return quietly(async () => {
    for (let tries = 0; tries < 3; tries++) {
      const f = findFolder(kind, from);
      if (!f) return !!findFolder(kind, to);
      await menu(f, "Rename");
      if (await nameBox(baseOf(to))) for (let i = 0; i < 40 && !findFolder(kind, to); i++) await sleep(25);
      if (findFolder(kind, to)) return true;
      await sleep(400);
    }
    return false;
  });
}

/** Delete a folder (an empty one goes without asking; otherwise Construct confirms). */
export async function deleteFolder(kind: FolderKind, path: string): Promise<boolean> {
  return quietly(async () => {
    for (let tries = 0; tries < 3; tries++) {
      const f = findFolder(kind, path);
      if (!f) return true;
      await menu(f, "Delete");
      for (let i = 0; i < 40 && findFolder(kind, path); i++) {
        const ok = document.querySelector(`${SEL.confirmDialog}[open] ${SEL.confirmOk}`) as HTMLElement | null;
        ok?.click();
        await sleep(25);
      }
      if (!findFolder(kind, path)) return true;
      await sleep(400);
    }
    return false;
  });
}

/** Move an item into a folder ("" = the root): dragged in the Project Bar, as a user would (verified
 *  r506.4: a synthetic pointer drag there works; the Project Bar is not the layout view). */
export async function moveItem(kind: FolderKind, name: string, folder: string): Promise<boolean | "missing"> {
  const it = findItem(kind, name);
  if (!it) return "missing";
  if (folderPathOf(it) === folder) return true;
  const target = findFolder(kind, folder);
  if (!target) return false;
  for (let tries = 0; tries < 3; tries++) {
    const src = nameEl(findItem(kind, name) ?? it), dst = nameEl(target);
    if (!src || !dst) return false;
    src.scrollIntoView({ block: "nearest" });
    const a = src.getBoundingClientRect();
    dst.scrollIntoView({ block: "nearest" });
    const b = dst.getBoundingClientRect();
    const x0 = a.x + 20, y0 = a.y + a.height / 2, x1 = b.x + 20, y1 = b.y + b.height / 2;
    const ev = (el: Element, type: string, x: number, y: number, buttons: number) =>
      el.dispatchEvent(new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, button: 0, buttons, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", isPrimary: true, view: window }));
    ev(src, "pointerdown", x0, y0, 1);
    ev(src, "mousedown", x0, y0, 1);
    for (let i = 1; i <= 10; i++) {
      const x = x0 + ((x1 - x0) * i) / 10, y = y0 + ((y1 - y0) * i) / 10;
      const over = document.elementFromPoint(x, y) ?? dst;
      if (!over.closest(SEL.projectBar)) continue; // never anything outside the Project Bar
      ev(over, "pointermove", x, y, 1);
      ev(over, "mousemove", x, y, 1);
      await sleep(16);
    }
    ev(dst, "pointerup", x1, y1, 0);
    ev(dst, "mouseup", x1, y1, 0);
    for (let i = 0; i < 20; i++) {
      const now = findItem(kind, name);
      if (now && folderPathOf(now) === folder) return true;
      await sleep(25);
    }
  }
  return false;
}
