// Reads general editor state: account tier, release, project, open documents.
import type { C3Edition, DocRef } from "@cc/shared";
import { SEL } from "./selectors.js";
import { synthClick } from "./dom.js";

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

export function getProjectName(): string | null {
  return document.querySelector(`${SEL.treeProject} ${SEL.treeItemName}`)?.textContent?.trim() || null;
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
export function getObjectTypeNames(): string[] {
  const names = new Set<string>();
  for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeObjectType}`)) {
    if (it.classList.contains("parentItem")) continue;
    const n = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim();
    if (n && n !== "Object types") names.add(n);
  }
  return [...names];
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
