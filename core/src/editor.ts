// Reads general editor state: account tier, release, project, open documents.
import type { C3Edition, DocRef } from "@cc/shared";
import { SEL } from "./selectors.js";
import { hideUi, sleep, synthClick } from "./dom.js";

export function getEdition(): C3Edition {
  const name = document.querySelector(SEL.accountName)?.textContent?.trim() ?? "";
  const lic = document.querySelector(SEL.licenseType)?.textContent?.trim() ?? "";
  if (!name && !lic) return "unknown";
  if (!name || /^guest$/i.test(name)) return "guest";
  if (/free/i.test(lic)) return "free";
  if (lic) return "paid";
  return "unknown";
}

export function getRelease(): string {
  const href = document.querySelector("base")?.getAttribute("href") ?? "";
  const m = /r(\d+)(?:-(\d+))?/.exec(href);
  return m ? `r${m[1]}${m[2] ? "." + m[2] : ""}` : "unknown";
}

/** The open project's name. Tab tooltips say "Project: <name>"; the project tree adds suffixes
 *  like " - (no location)" for projects opened from a dropped file (verified r506.4). */
export function getProjectName(): string | null {
  const tabs = [...document.querySelectorAll(SEL.mainTab)];
  const tab = tabs.find((t) => t.hasAttribute("active") && /^Project: /m.test(t.getAttribute("title") ?? "")) ?? tabs.find((t) => /^Project: /m.test(t.getAttribute("title") ?? ""));
  const fromTab = /^Project: (.+)$/m.exec(tab?.getAttribute("title") ?? "")?.[1]?.trim();
  if (fromTab) return fromTab;
  const tree = document.querySelector(`${SEL.treeProject} ${SEL.treeItemName}`)?.textContent?.trim();
  return tree ? tree.replace(/ - \([^)]*\)$/, "") : null;
}

/** All open projects, from document tab titles ("Project: <name>" and "Project file: <file>" lines).
 *  Two projects can share a name (e.g. two "New project"s): `key` tells them apart. */
export interface OpenProject { name: string; file: string; key: string; tab: Element; active: boolean }
export function getOpenProjects(): OpenProject[] {
  const out = new Map<string, OpenProject>();
  for (const t of document.querySelectorAll(SEL.mainTab)) {
    const title = t.getAttribute("title") ?? "";
    const name = /^Project: (.+)$/m.exec(title)?.[1]?.trim();
    if (!name) continue;
    const file = /^Project file: (.+)$/m.exec(title)?.[1]?.trim() ?? "";
    const key = `${name}\u0000${file}`;
    const active = t.hasAttribute("active");
    if (!out.has(key) || active) out.set(key, { name, file, key, tab: t, active });
  }
  return [...out.values()];
}

/** "Project file:" of every open document tab (one per open project, usually just one). */
export function getProjectFiles(): string[] {
  const out = new Set<string>();
  for (const t of document.querySelectorAll(SEL.mainTab)) {
    const f = /^Project file: (.+)$/m.exec(t.getAttribute("title") ?? "")?.[1]?.trim();
    if (f) out.add(f);
  }
  return [...out];
}

export interface DocTab extends DocRef {
  el: Element;
  active: boolean;
}

/** All open document tabs (layouts and event sheets) in the main tab bar(s). */
export function getDocTabs(): DocTab[] {
  const out: DocTab[] = [];
  for (const t of document.querySelectorAll(SEL.mainTab)) {
    const title = t.getAttribute("title") ?? "";
    const m = /^(Layout|Event sheet): (.+)$/m.exec(title);
    if (!m) continue;
    out.push({ kind: m[1] === "Layout" ? "layout" : "eventsheet", name: m[2].trim(), el: t, active: t.hasAttribute("active") });
  }
  return out;
}

let lastFocusedDoc: DocRef | null = null;

/** Tracks which document view the user last interacted with (handles split views). */
export function installFocusTracking() {
  document.addEventListener(
    "pointerdown",
    (e) => {
      const el = e.target as Element;
      const lp = el.closest?.(SEL.layoutPane);
      const ep = el.closest?.(SEL.eventSheetPane);
      const pane = lp ?? ep;
      if (!pane) return;
      const name = pane.querySelector(SEL.paneCaptionText)?.textContent?.trim();
      if (name) lastFocusedDoc = { kind: lp ? "layout" : "eventsheet", name };
    },
    true,
  );
}

export function getActiveDoc(): DocRef | null {
  const tabs = getDocTabs();
  const actives = tabs.filter((t) => t.active);
  if (lastFocusedDoc && actives.some((t) => t.kind === lastFocusedDoc!.kind && t.name === lastFocusedDoc!.name)) return lastFocusedDoc;
  const a = actives[0];
  return a ? { kind: a.kind, name: a.name } : null;
}

/** Find the event sheet view pane for a sheet name (null if not open). */
export function findSheetPane(sheet: string): Element | null {
  for (const p of document.querySelectorAll(SEL.eventSheetPane))
    if (p.querySelector(SEL.paneCaptionText)?.textContent?.trim() === sheet) return p;
  return null;
}

export function findLayoutPane(layout: string): Element | null {
  for (const p of document.querySelectorAll(SEL.layoutPane))
    if (p.querySelector(SEL.paneCaptionText)?.textContent?.trim() === layout) return p;
  return null;
}

/** Names of object types from the project bar (the SDK has no "list all types"). */
let typeNamesCache: { at: number; names: string[] } | null = null;

/** Object type names from the Project Bar. Cached for a second: the layout poll asks every 60 ms
 *  while dragging, and a big project has hundreds of items. */
export function getObjectTypeNames(): string[] {
  const now = performance.now();
  if (typeNamesCache && now - typeNamesCache.at < 1000) return typeNamesCache.names;
  const names = readObjectTypeNames();
  typeNamesCache = { at: now, names };
  return names;
}

function readObjectTypeNames(): string[] {
  const names = new Set<string>();
  for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeObjectType}`)) {
    if (it.classList.contains("parentItem")) continue;
    const n = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim();
    if (n && n !== "Object types") names.add(n);
  }
  return [...names];
}

/** Identifies the open (active) project: name + project file. Changes when another project opens. */
export function projectKey(): string | null {
  const open = getOpenProjects();
  const p = open.find((x) => x.active) ?? open[0];
  return p ? p.key : null;
}

/** Bring a layout or event sheet to the front: click its tab, or double-click it in the project bar. */
export function openDoc(doc: DocRef): boolean {
  const tab = getDocTabs().find((t) => t.kind === doc.kind && t.name === doc.name);
  if (tab) {
    tab.el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    synthClick(tab.el);
    return true;
  }
  const sel = doc.kind === "layout" ? SEL.treeLayout : SEL.treeEventSheet;
  for (const it of document.querySelectorAll(`${SEL.projectBar} ${sel}`)) {
    const n = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
    if (n?.textContent?.trim() === doc.name) {
      n.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      return true;
    }
  }
  return false;
}

/** Click through Construct's main menu, e.g. ["Project", "Save as", "Download a copy"].
 *  Menus open a moment after a click and ignore clicks on items that have only just appeared
 *  (verified r506.4), so each level waits for its item and settles ~300 ms before clicking.
 *  The menus stay invisible meanwhile (owner: watching the app walk the menus was jarring). */
export async function clickMenuPath(path: string[]): Promise<boolean> {
  const show = hideUi(`${SEL.menu}, ${SEL.menuItem}`);
  try {
    return await walkMenu(path);
  } finally {
    show();
  }
}

async function walkMenu(path: string[]): Promise<boolean> {
  const visible = (text: string) =>
    [...document.querySelectorAll(SEL.menuItem)].find((i) => i.querySelector(SEL.menuItemText)?.textContent?.trim() === text && (i as HTMLElement).offsetParent !== null);
  const main = document.querySelector(SEL.mainMenuButton);
  if (!main) return false;
  if (!visible(path[0])) synthClick(main);
  for (const label of path) {
    let el: Element | undefined;
    for (let i = 0; i < 40 && !(el = visible(label)); i++) await sleep(50);
    if (!el) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return false;
    }
    await sleep(300);
    synthClick(el);
  }
  return true;
}
