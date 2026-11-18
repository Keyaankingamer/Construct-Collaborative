// Live object settings (D30, owner: "better to sync it all live"). Construct's SDK can't change an
// instance's layer, instance variable values, behavior or effect settings, so we replay the edit
// the way the user made it: in the properties bar.
//
// Sender: a committed change to a properties-bar control (input / select / checkbox) is sent as
//   { section, label, nth, value } for the instance (gid) or object type it belongs to.
// Receiver: when the user isn't busy, select that instance through Construct's Instances Bar
//   (clicking an item selects that instance, verified r506.4; the bar is opened invisibly if
//   needed) or the object type in the project bar, set the same row, then put the user's own
//   selection back. Selection changes apply synchronously, so it all happens within one task and
//   nothing flickers on screen.
import type { PropsSetOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { LayoutSync } from "./layout.js";
import { SEL } from "../selectors.js";
import { clickMenuPath, getActiveDoc } from "../editor.js";
import { every, h, isShown, log, quiet, synthClick } from "../dom.js";
import { propsSubject } from "./propsLock.js";
import { health } from "../health.js";

/** Rows synced another way (transforms) or that change the project's structure. */
const SKIP_ROWS: Record<string, Set<string>> = {
  "object type properties": new Set(["Name", "Plugin"]),
  common: new Set(["Position", "X", "Y", "Z", "Size", "Width", "Height", "Angle", "Rotation", "Opacity", "UID", "Z index"]),
};
/** The plugin's own properties sync through the SDK already (layout.ts syncSelectedProps). */
const SKIP_SECTIONS = new Set(["properties"]);

type RowRef = { section: string; label: string; nth: number };

/** Find the properties-bar row (section title, label, nth occurrence) and its control. */
function findRow(ref: RowRef): HTMLElement | null {
  const bar = document.querySelector(SEL.propertiesBar);
  if (!bar) return null;
  let section = "";
  let n = 0;
  for (const row of bar.querySelectorAll(SEL.propRow)) {
    if (row.classList.contains("propertyGroup")) {
      section = sectionTitle(row);
      n = 0;
      continue;
    }
    if (section !== ref.section || rowLabel(row) !== ref.label) continue;
    if (n++ === ref.nth) return row as HTMLElement;
  }
  return null;
}

function sectionTitle(row: Element): string {
  return (row.querySelector(SEL.propName)?.textContent || row.textContent || "").trim();
}
function rowLabel(row: Element): string {
  return row.querySelector(SEL.propName)?.textContent?.trim() ?? "";
}

/** Which row (section, label, nth) an element inside the properties bar belongs to. */
function rowRefOf(el: Element): RowRef | null {
  const row = el.closest(SEL.propRow);
  const bar = el.closest(SEL.propertiesBar);
  if (!row || !bar || row.classList.contains("propertyGroup")) return null;
  let section = "";
  let n = 0;
  for (const r of bar.querySelectorAll(SEL.propRow)) {
    if (r.classList.contains("propertyGroup")) {
      section = sectionTitle(r);
      n = 0;
      continue;
    }
    if (r === row) return { section, label: rowLabel(row), nth: n };
    if (rowLabel(r) === rowLabel(row)) n++;
  }
  return null;
}

function controlValue(c: Element): string | boolean | null {
  if (c instanceof HTMLInputElement) return c.type === "checkbox" ? c.checked : c.value;
  if (c instanceof HTMLSelectElement || c instanceof HTMLTextAreaElement) return c.value;
  return null;
}

function setControl(c: Element, v: string | boolean): boolean {
  if (c instanceof HTMLInputElement && c.type === "checkbox") {
    if (c.checked !== !!v) c.click();
    return true;
  }
  if (c instanceof HTMLInputElement || c instanceof HTMLSelectElement || c instanceof HTMLTextAreaElement) {
    if (c instanceof HTMLSelectElement && ![...c.options].some((o) => o.value === String(v))) return false;
    c.value = String(v);
    c.dispatchEvent(new Event("input", { bubbles: true }));
    c.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  return false;
}

export class PropsReplay {
  private queue: { op: PropsSetOp; who: string }[] = [];
  private openedBar = false;
  private hideStyle: HTMLStyleElement | null = null;
  private lastPointer = 0;

  constructor(
    private client: CollabClient,
    private ui: UI,
    private layout: LayoutSync,
  ) {
    document.addEventListener(
      "change",
      (e) => {
        if (e.isTrusted) this.onLocalChange(e.target as Element);
      },
      true,
    );
    for (const t of ["pointerdown", "pointerup", "keydown"]) document.addEventListener(t, () => (this.lastPointer = performance.now()), { capture: true, passive: true });
    client.on("op", (op, sid) => {
      if (op.k !== "props.set" || sid === client.sessionId) return;
      this.queue.push({ op: op as PropsSetOp, who: client.members.get(sid)?.user.name ?? "A collaborator" });
      this.flush();
    });
    every(300, () => this.flush());
  }

  // ------------------------------------------------------------------ sender
  private onLocalChange(target: Element) {
    if (!this.client.live || !target.closest?.(SEL.propertiesBar)) return;
    const ref = rowRefOf(target);
    const subject = propsSubject();
    const value = controlValue(target);
    if (!ref || !subject || value === null) return;
    const sec = ref.section.toLowerCase();
    if (SKIP_SECTIONS.has(sec) || SKIP_ROWS[sec]?.has(ref.label)) return;
    const doc = getActiveDoc();
    const inst = subject.uid !== undefined && doc?.kind === "layout";
    const op: PropsSetOp = {
      k: "props.set",
      objectType: subject.objectType,
      layout: inst ? doc!.name : null,
      gid: inst ? this.layout.gidOf(subject.uid!) : null,
      section: ref.section,
      label: ref.label,
      nth: ref.nth,
      value,
    };
    log("props.set", op);
    this.client.submit(op);
  }

  // ------------------------------------------------------------------ receiver
  /** Not while the user is mid-action: typing in the properties bar, dragging, in a dialog. */
  private busy(): boolean {
    if (performance.now() - this.lastPointer < 400) return true;
    const a = document.activeElement;
    if (a && a !== document.body && a.closest?.(`${SEL.propertiesBar}, input, textarea, select`)) return true;
    for (const d of document.querySelectorAll("dialog[open]")) if (isShown(d)) return true;
    return false;
  }

  private flush() {
    if (!this.queue.length || !health.enabled("layout") || this.busy()) return;
    const doc = getActiveDoc();
    const pending: typeof this.queue = [];
    for (const item of this.queue.splice(0)) {
      const op = item.op;
      // instance edits need their layout open (the Instances Bar lists the active layout)
      if (op.gid && (!doc || doc.kind !== "layout" || doc.name !== op.layout)) {
        pending.push(item);
        continue;
      }
      // the Instances Bar opens asynchronously the first time: keep the op until it's there
      if (op.gid && !this.instancesBar()) {
        pending.push(item);
        continue;
      }
      if (!this.apply(op)) log("props.set not applied", op);
    }
    this.queue = pending;
  }

  /** Select the target, set the row, restore the user's selection: all in this task (no flicker). */
  private apply(op: PropsSetOp): boolean {
    const before = propsSubject();
    let ok = false;
    try {
      if (op.gid) {
        const uid = this.layout.uidOf(op.gid);
        if (uid === null || !this.selectInstance(uid)) return false;
        if (propsSubject()?.uid !== uid) return false;
      } else if (!this.selectObjectType(op.objectType) || propsSubject()?.objectType !== op.objectType) return false;
      const row = findRow(op);
      const control = row?.querySelector("ui-propvalue input, ui-propvalue select, ui-propvalue textarea");
      ok = !!control && setControl(control, op.value);
    } finally {
      // put the user's own selection back
      if (before?.uid !== undefined) this.selectInstance(before.uid);
      else if (before) this.selectObjectType(before.objectType);
    }
    return ok;
  }

  private instancesBar(): Element | null {
    let bar = document.querySelector(SEL.instancesBar);
    if (!bar && !this.openedBar) {
      // Open it once, invisibly (it's a floating pane); synthetic clicks still reach its items.
      this.openedBar = true;
      this.hideStyle = h("style", {}, `${SEL.instancesBar} { opacity: 0 !important; pointer-events: none !important; }`) as HTMLStyleElement;
      document.head.append(this.hideStyle);
      quiet(clickMenuPath(["View", "Bars", "Instances Bar"]));
      bar = null; // ready on a later flush
    }
    return bar;
  }

  private selectInstance(uid: number): boolean {
    const bar = this.instancesBar();
    if (!bar) return false;
    for (const wrap of bar.querySelectorAll(`${SEL.treeItem} > ${SEL.treeItemWrap}`)) {
      const m = /- (\d+)\s*$/.exec((wrap as HTMLElement).innerText ?? wrap.textContent ?? "");
      if (m && +m[1] === uid) {
        synthClick(wrap);
        return true;
      }
    }
    return false;
  }

  private selectObjectType(name: string): boolean {
    for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeObjectType}`)) {
      const n = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
      if (n?.textContent?.trim() === name) {
        synthClick(n);
        return true;
      }
    }
    return false;
  }
}
