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
import type { IvarDef, IvarsOp, PropsSetOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { LayoutSync } from "./layout.js";
import { SEL } from "../selectors.js";
import { clickMenuPath, getActiveDoc } from "../editor.js";
import { drivingEditor, every, h, isShown, log, quiet, sleep, synthClick } from "../dom.js";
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

/** Read an instance variables dialog's table. */
function readIvars(d: Element): IvarDef[] {
  return [...d.querySelectorAll(SEL.ivarRows)].map((r) => ({
    name: r.querySelector("[columnname=name]")?.textContent?.trim() ?? "",
    type: r.querySelector("[columnname=type]")?.textContent?.trim() ?? "",
    initial: r.querySelector("[columnname=initial-value]")?.textContent?.trim() ?? "",
    show: !!r.querySelector("[columnname=show] ui-icon"),
    description: r.querySelector("[columnname=description]")?.textContent?.trim() ?? "",
  }));
}

const sameDef = (a: IvarDef, b: IvarDef) => a.name === b.name && a.type === b.type && a.initial === b.initial && a.show === b.show && a.description === b.description;

/** Wait for an element to appear (dialogs open a moment after the click). */
async function waitFor(sel: string, ms = 1500): Promise<Element | null> {
  const end = performance.now() + ms;
  let el: Element | null = null;
  while (!(el = document.querySelector(sel)) && performance.now() < end) await sleep(30);
  return el;
}

/** Right-click → pick a context menu item (Construct ignores clicks on items that just appeared). */
async function contextMenu(el: Element, item: string): Promise<boolean> {
  const r = el.getBoundingClientRect();
  const o = { bubbles: true, cancelable: true, composed: true, button: 2, buttons: 2, clientX: r.x + 10, clientY: r.y + r.height / 2 };
  el.dispatchEvent(new PointerEvent("pointerdown", o));
  el.dispatchEvent(new MouseEvent("mousedown", o));
  el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("contextmenu", o));
  let mi: Element | undefined;
  for (let i = 0; i < 40 && !mi; i++) {
    mi = [...document.querySelectorAll(SEL.menuItem)].find((m) => m.querySelector(SEL.menuItemText)?.textContent?.trim() === item && (m as HTMLElement).offsetParent !== null);
    if (!mi) await sleep(30);
  }
  if (!mi) return false;
  await sleep(300);
  synthClick(mi);
  return true;
}

export class PropsReplay {
  private queue: { op: PropsSetOp | IvarsOp; who: string }[] = [];
  private running = false;
  /** instance variables dialog the local user has open: object type + defs when it opened */
  private ivarsOpen: { objectType: string; defs: IvarDef[]; latest?: IvarDef[] } | null = null;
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
      if ((op.k !== "props.set" && op.k !== "type.ivars") || sid === client.sessionId) return;
      this.queue.push({ op: op as PropsSetOp | IvarsOp, who: client.members.get(sid)?.user.name ?? "A collaborator" });
      quiet(this.flush());
    });
    every(300, () => quiet(this.flush()));
    every(250, () => this.watchIvarsDialog());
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

  /** The local user opened / closed an instance variables dialog: send the new list if it changed. */
  private watchIvarsDialog() {
    if (this.running) return; // our own replay
    const d = document.querySelector(`${SEL.ivarsDialog}[open]`);
    if (d && isShown(d) && !this.ivarsOpen) {
      const cap = d.querySelector(SEL.dlgCaption)?.textContent?.trim() ?? "";
      const objectType = cap.replace(/\s+instance variables$/i, "") || propsSubject()?.objectType;
      if (objectType) this.ivarsOpen = { objectType, defs: readIvars(d) };
    } else if (d && isShown(d) && this.ivarsOpen) {
      this.ivarsOpen.latest = readIvars(d);
    } else if (!d && this.ivarsOpen) {
      const { objectType, defs, latest } = this.ivarsOpen;
      this.ivarsOpen = null;
      if (latest && (latest.length !== defs.length || latest.some((x, i) => !sameDef(x, defs[i])))) {
        log("type.ivars", objectType, latest);
        this.client.submit({ k: "type.ivars", objectType, defs: latest });
      }
    }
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

  private async flush() {
    if (this.running || !this.queue.length || !health.enabled("layout") || this.busy()) return;
    this.running = true;
    drivingEditor.active = true;
    try {
      // dialog-based changes first, one at a time and in order (values may depend on them)
      while (this.queue[0]?.op.k === "type.ivars") {
        const { op } = this.queue.shift()!;
        if (!(await this.applyIvars(op as IvarsOp))) log("type.ivars not applied", op);
      }
    } finally {
      this.running = false;
      drivingEditor.active = false;
    }
    if (this.busy()) return;
    const doc = getActiveDoc();
    const pending: typeof this.queue = [];
    for (const item of this.queue.splice(0)) {
      if (item.op.k !== "props.set") {
        pending.push(item);
        continue;
      }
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

  /** Make the object type's instance variables match `op.defs`, through its dialog (kept invisible). */
  private async applyIvars(op: IvarsOp): Promise<boolean> {
    const before = propsSubject();
    const hide = h("style", {}, `${SEL.ivarsDialog}, ${SEL.ivarEditDialog}, ui-menu { opacity: 0 !important; }`);
    document.head.append(hide);
    try {
      if (!this.selectObjectType(op.objectType)) return false;
      const link = document.querySelector(`${SEL.propertiesBar} ${SEL.ivarsLink}`) as HTMLElement | null;
      if (!link) return false;
      link.click();
      const d = await waitFor(`${SEL.ivarsDialog}[open]`);
      if (!d) return false;
      const rowOf = (name: string) =>
        [...d.querySelectorAll(SEL.ivarRows)].find((r) => r.querySelector("[columnname=name]")?.textContent?.trim() === name)?.querySelector("[columnname=name]") ?? null;
      const fill = async (def: IvarDef) => {
        const e = await waitFor(`${SEL.ivarEditDialog}[open]`);
        if (!e) return false;
        const set = (sel: string, v: string | boolean) => {
          const el = e.querySelector(sel) as HTMLInputElement | HTMLSelectElement | null;
          if (!el) return;
          if (el instanceof HTMLInputElement && el.type === "checkbox") {
            if (el.checked !== !!v) el.click();
            return;
          }
          el.value = String(v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        };
        set(SEL.ivarType, def.type.toLowerCase());
        set(SEL.ivarName, def.name);
        set(SEL.ivarInitial, def.initial);
        set(SEL.ivarDesc, def.description);
        set(SEL.ivarShow, def.show);
        const ok = [...e.querySelectorAll("button")].find((b) => b.textContent?.trim() === "OK") as HTMLElement | undefined;
        ok?.click();
        for (let i = 0; i < 40 && document.querySelector(`${SEL.ivarEditDialog}[open]`); i++) await sleep(30);
        return !!ok;
      };
      const want = op.defs;
      let have = readIvars(d);
      const removed = have.filter((x) => !want.some((w) => w.name === x.name));
      const added = want.filter((w) => !have.some((x) => x.name === w.name));
      // a single rename: edit it (keeps every instance's value) instead of delete + add
      if (removed.length === 1 && added.length === 1) {
        const cell = rowOf(removed[0].name);
        if (cell && (await contextMenu(cell, "Edit"))) await fill(added[0]);
      } else {
        for (const x of removed) {
          const cell = rowOf(x.name);
          if (cell && (await contextMenu(cell, "Delete"))) await sleep(150);
        }
        for (const w of added) {
          (d.querySelector(SEL.ivarsAdd) as HTMLElement | null)?.click();
          await fill(w);
        }
      }
      have = readIvars(d);
      for (const w of want) {
        const x = have.find((y) => y.name === w.name);
        if (x && !sameDef(x, w)) {
          const cell = rowOf(w.name);
          if (cell && (await contextMenu(cell, "Edit"))) await fill(w);
        }
      }
      (d.querySelector(SEL.dialogClose) as HTMLElement | null)?.click();
      for (let i = 0; i < 40 && document.querySelector(`${SEL.ivarsDialog}[open]`); i++) await sleep(30);
      return true;
    } finally {
      hide.remove();
      if (before?.uid !== undefined) this.selectInstance(before.uid);
      else if (before) this.selectObjectType(before.objectType);
    }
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
