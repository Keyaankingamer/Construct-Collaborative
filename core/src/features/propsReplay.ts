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
import type { ComponentsOp, InstanceOp, IvarDef, IvarRename, IvarsOp, LayersOp, PropsSetOp, TilemapOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { LayoutSync } from "./layout.js";
import { SEL, UNVERIFIED_SEL } from "../selectors.js";
import { clickMenuPath, getActiveDoc } from "../editor.js";
import { drivingEditor, every, h, isShown, log, quiet, sleep, synthClick } from "../dom.js";
import { captionSubject, propsSubject } from "./propsLock.js";
import { health } from "../health.js";
import { planIvars, sameIvar } from "./ivarPlan.js";
import { ReplayQueue } from "./replayQueue.js";
import { deleteThroughSelection } from "./instanceDelete.js";
import { getSdk, type SdkWorldInstance } from "../sdk.js";
import { clearLayoutSelection, layoutHasSelection, selectedInstances } from "../editorInternals.js";
// UNVERIFIED_UI: new dialog routes are isolated here and in docs/UNVERIFIED-UI.md.
import { UnverifiedComponentsReplay } from "./experimental/componentsReplay.js";
import type { EditorAccess } from "./experimental/editorAccess.js";
import { TilemapSync } from "./tilemaps.js";
import { mergeTileChanges } from "./tilemapTmx.js";
import { LayerSync } from "./layers.js";
import { controlValue, findRow, rowRefOf, sectionTitle, setControl, type RowRef } from "./propsRows.js";
import { clickTreeItem, sameScope, selectScope, settingsScope, skipScopedRow, type ScopeSubject } from "./settingsScope.js";

type ReplayOp = PropsSetOp | IvarsOp | ComponentsOp | TilemapOp | LayersOp | Extract<InstanceOp, { k: "inst.delete" | "inst.layer" }>;

/** Rows synced another way (transforms) or that change the project's structure. */
const SKIP_ROWS: Record<string, Set<string>> = {
  "object type properties": new Set(["Name", "Plugin"]),
  "family properties": new Set(["Name", "Plugin"]),
  common: new Set(["Position", "X", "Y", "Z", "Size", "Width", "Height", "Angle", "Rotation", "Opacity", "UID", "Z index", "Layer"]),
};
/** The plugin's own properties sync through the SDK already (layout.ts syncSelectedProps). */
const SKIP_SECTIONS = new Set(["properties"]);

/** The layout a replay needs open, if any. */
function layoutOf(op: ReplayOp): string | null {
  if (op.k === "layout.layers") return op.layout;
  if (op.k === "type.components") return op.scope === "layer" ? op.layout ?? null : null;
  if (op.k === "props.set" && op.scope) return op.scope === "layer" ? op.layout : null;
  return (op.k === "props.set" || op.k === "inst.delete" || op.k === "inst.layer" || op.k === "inst.tilemap") && op.gid ? op.layout : null;
}

/** The section a family-view row has in its instance's own view (verified r506.4): the family's
 *  instance variables are "Inherited from 'Actors'", its behaviors "Sine [Actors]", its blend mode
 *  is under "Effects"; the rest keep their names. Null for an unknown family section. */
function familySectionAsInstance(el: Element, family: string): string | null {
  const row = el.closest(SEL.propRow);
  const bar = el.closest(SEL.propertiesBar);
  if (!row || !bar) return null;
  let header: Element | null = null;
  let top = "";
  for (const r of bar.querySelectorAll(SEL.propRow)) {
    if (r === row) break;
    if (!r.classList.contains("propertyGroup")) continue;
    header = r;
    if (r.classList.contains("topSection")) top = sectionTitle(r).toLowerCase();
  }
  if (!header) return null;
  const title = sectionTitle(header);
  const t = title.toLowerCase();
  if (t === "family instance variables") return `Inherited from '${family}'`;
  if (t === "family effects") return "Effects";
  // a behavior's or effect's own group, below "Family behaviors" / "Family effects"
  if (!header.classList.contains("topSection") && (header.classList.contains("behaviorGroup") || (top === "family effects" && header.classList.contains("effects"))))
    return `${title} [${family}]`;
  if (t.startsWith("family ")) return null;
  return title;
}

/** A short description of a replayed change, for the banner. */
function describe(op: ReplayOp): string {
  if (op.k === "props.set") return `${op.objectType || op.layer || op.layout || "the project"}: ${op.section} › ${op.label}`;
  if (op.k === "type.ivars") return `${op.objectType}'s instance variables`;
  if (op.k === "type.components") return `${op.objectType || op.layer || op.layout}'s ${op.kind}s`;
  if (op.k === "inst.tilemap") return "a tilemap";
  if (op.k === "layout.layers") return `the layers of "${op.layout}"`;
  if (op.k === "inst.delete") return `a deletion in "${op.layout}"`;
  return `a layer move in "${op.layout}"`;
}

/** Read an instance variables dialog's table. */
function readIvars(d: Element): IvarDef[] {
  return [...d.querySelectorAll(SEL.ivarRows)].map((r) => ({
    name: r.querySelector(SEL.ivarCellName)?.textContent?.trim() ?? "",
    type: r.querySelector(SEL.ivarCellType)?.textContent?.trim() ?? "",
    initial: r.querySelector(SEL.ivarCellInitial)?.textContent?.trim() ?? "",
    show: !!r.querySelector(SEL.ivarCellShow),
    description: r.querySelector(SEL.ivarCellDescription)?.textContent?.trim() ?? "",
  }));
}

const sameDefs = (a: IvarDef[], b: IvarDef[]) => a.length === b.length && b.every((d) => a.some((x) => sameIvar(x, d)));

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
  private queue = new ReplayQueue<{ op: ReplayOp; who: string }>(4, 1000) // ~10 s of automatic retries, then Retry;
  private running = false;
  private suspended = false;
  /** instance variables dialog the local user has open: object type + defs when it opened */
  private ivarsOpen: { objectType: string; dialog: Element; defs: IvarDef[]; latest: IvarDef[]; renames: IvarRename[] } | null = null;
  private ivarEdit: { dialog: Element; name: string; input: HTMLInputElement } | null = null;
  private generation = 0;
  private bannerText = "";
  private barOpenedAt = -Infinity;
  private hideStyle: HTMLStyleElement | null = null;
  private lastPointer = 0;
  private barWait: { op: ReplayOp; since: number } | null = null;
  private components: UnverifiedComponentsReplay;
  private tilemaps: TilemapSync;
  private layers: LayerSync;

  constructor(
    private client: CollabClient,
    private ui: UI,
    private layout: LayoutSync,
  ) {
    const access: EditorAccess = {
      replaying: () => this.running || this.suspended,
      idle: () => !this.running && !this.suspended && !this.busy(),
      selectObjectType: (name) => this.selectObjectType(name),
      selectInstance: (uid) => this.selectInstance(uid),
      instancesBar: () => this.instancesBar(),
      eraseInstance: (uid) => this.eraseInstance(uid),
      setLayer: (uid, layout, layer) => this.applyLayer({ k: "inst.layer", gid: this.layout.gidOf(uid), layout, layer }),
    };
    this.components = new UnverifiedComponentsReplay(client, access);
    this.tilemaps = new TilemapSync(client, ui, layout, access);
    this.layers = new LayerSync(client, layout, () => this.running || this.suspended);
    every(1000, () => this.layers.tick()); // also runs before each instance scan (layout.beforeScan)
    document.addEventListener(
      "change",
      (e) => {
        if (e.isTrusted) this.onLocalChange(e.target as Element);
      },
      true,
    );
    for (const t of ["pointerdown", "pointerup", "keydown"]) document.addEventListener(t, (e) => {
      if (e.isTrusted) this.lastPointer = performance.now();
    }, { capture: true, passive: true });
    client.on("op", (op, sid) => {
      if ((op.k !== "props.set" && op.k !== "type.ivars" && op.k !== "type.components" && op.k !== "inst.tilemap" && op.k !== "layout.layers") || sid === client.sessionId) return;
      const copy = op.k === "type.ivars" ? { ...op, defs: op.defs.map((d) => ({ ...d })), renames: op.renames?.map((r) => ({ ...r })) }
        : op.k === "type.components" ? { ...op, defs: op.defs.map((d) => ({ ...d })) } : op;
      // Live tilemap strokes arrive every few hundred ms: changes waiting for the same map load together.
      const last = this.queue.items[this.queue.items.length - 1];
      const lastInFlight = this.running && this.queue.items.length === 1;
      if (copy.k === "inst.tilemap" && last?.op.k === "inst.tilemap" && last.op.gid === copy.gid && !lastInFlight) {
        const merged = mergeTileChanges(last.op, copy);
        if (merged) {
          last.op = merged;
          return void quiet(this.flush());
        }
      }
      this.queue.push({ op: copy, who: client.members.get(sid)?.user.name ?? "A collaborator" });
      quiet(this.flush());
    });
    layout.onRemoteDelete = (layout, gid, who) => {
      this.queue.push({ op: { k: "inst.delete", layout, gid }, who });
      quiet(this.flush());
    };
    layout.onRemoteLayer = (layout, gid, layer, who) => {
      this.queue.push({ op: { k: "inst.layer", layout, gid, layer }, who });
      quiet(this.flush());
    };
    every(150, () => quiet(this.flush()));
    // D60: open the (invisible) Instances Bar ahead of time, once the user pauses with a layout open
    // and collaborators around: the first replay used to wait ~1 s for it to open and list instances.
    every(1000, () => {
      if (document.querySelector(SEL.instancesBar) || !this.client.live || !this.client.members.size || getActiveDoc()?.kind !== "layout") return;
      if (performance.now() - this.lastPointer < 1500 || this.busy() || this.running) return;
      this.instancesBar();
    });
    every(250, () => this.watchIvarsDialog());
    every(250, () => this.components.capture());
    // Tilemap painting (D37): exported through the Tilemap bar once the user pauses.
    every(50, () => this.tilemaps.tick());
    // Capture the final table even when the user edits and closes between timer ticks. Detached
    // dialogs retain their rows, so closing cannot discard the last committed edit.
    // Only the `open` attribute (and top-level insertions) are watched: a subtree childList
    // observer fired for every event-sheet row Construct renders and lagged big sheets.
    const dialogs = `${SEL.ivarsDialog}, ${SEL.ivarEditDialog}, ${UNVERIFIED_SEL.behaviorsDialog}, ${UNVERIFIED_SEL.effectsDialog}`;
    const onDialogs: MutationCallback = (records) => {
      if (records.some((r) => (r.target instanceof Element && r.target.matches(dialogs)) ||
        [...r.addedNodes, ...r.removedNodes].some((n) => n instanceof Element && n.matches(dialogs))))
        { this.watchIvarsDialog(); this.components.capture(); }
    };
    // (observe() on the same node replaces options, so these are two observers)
    new MutationObserver(onDialogs).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
    new MutationObserver(onDialogs).observe(document.body, { childList: true }); // top-level dialogs; the timer covers the rest
    // Capture phase: runs before the dialog's own handlers, so a close click still sees the rows.
    for (const t of ["focusin", "pointerdown", "keydown"]) document.addEventListener(t, (e) => {
      if (e.isTrusted && (e.target as Element)?.closest?.(dialogs)) { this.watchIvarsDialog(); this.components.capture(); }
    }, true);
  }

  // ------------------------------------------------------------------ sender
  private onLocalChange(target: Element) {
    if (this.running || !this.client.live || !target.closest?.(SEL.propertiesBar)) return;
    const ref = rowRefOf(target);
    const subject = propsSubject();
    const value = controlValue(target);
    if (!ref || value === null) return;
    if (!subject) return this.onScopedChange(ref, value);
    const sec = ref.section.toLowerCase();
    // The plugin's own properties go through the SDK for instances; an object type with no instance
    // shown (Array, Dictionary, Audio…: properties kept on the type) is replayed here (sync audit).
    if ((SKIP_SECTIONS.has(sec) && subject.uid !== undefined) || SKIP_ROWS[sec]?.has(ref.label)) return;
    const doc = getActiveDoc();
    // A family selected in the Project Bar: the bar edits one of its instances, under family section
    // names. Sent as that instance's edit, under the names its own view uses, which every copy can
    // replay (a family's view on another copy may show a different instance).
    if (subject.family) {
      const uid = subject.shownUid;
      const inst = uid !== undefined ? getSdk()?.project.GetInstanceByUID(uid) as SdkWorldInstance | null : null;
      const section = familySectionAsInstance(target, subject.objectType);
      if (!inst || uid === undefined || doc?.kind !== "layout" || !section || SKIP_SECTIONS.has(section.toLowerCase())) return;
      const op: PropsSetOp = {
        k: "props.set", objectType: inst.GetObjectType().GetName(), layout: doc.name, gid: this.layout.gidOf(uid),
        section, label: ref.label, nth: ref.nth, value,
      };
      log("props.set (family view)", op);
      this.client.submit(op);
      return;
    }
    // Several instances selected: the Properties bar changed them all (owner round 8).
    const many = doc?.kind === "layout" ? selectedInstances() : null;
    if (many && many.length > 1) {
      for (const i of many) {
        const op: PropsSetOp = {
          k: "props.set", objectType: i.GetObjectType().GetName(), layout: doc!.name, gid: this.layout.gidOf(i.GetUID()),
          section: ref.section, label: ref.label, nth: ref.nth, value,
        };
        this.client.submit(op);
      }
      log("props.set ×", many.length, ref);
      return;
    }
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

  /** A project / layout / layer setting the local user changed. */
  private onScopedChange(ref: RowRef, value: string | boolean) {
    const sc = settingsScope();
    if (!sc) return;
    // Drawing settings (field of view, parallax…) for exact overlay boxes, synced or not.
    this.layout.geometry.noteSetting(sc.scope, sc.layout, sc.layer, ref.section, ref.label, value);
    if (skipScopedRow(sc.scope, ref.section, ref.label)) return;
    const op: PropsSetOp = { k: "props.set", objectType: "", scope: sc.scope, layout: sc.layout, layer: sc.layer, gid: null, section: ref.section, label: ref.label, nth: ref.nth, value };
    log("props.set", op);
    this.client.submit(op);
  }

  /** The local user opened / closed an instance variables dialog: send the new list if it changed. */
  private watchIvarsDialog() {
    if (this.running || this.suspended || !this.client.live) return; // our own replay
    const d = document.querySelector(`${SEL.ivarsDialog}[open]`);
    if (d && isShown(d) && !this.ivarsOpen) {
      const cap = d.querySelector(SEL.dlgCaption)?.textContent?.trim() ?? "";
      const objectType = captionSubject(cap.replace(/\s+instance variables$/i, "")) || propsSubject()?.objectType;
      if (objectType) {
        const defs = readIvars(d);
        this.ivarsOpen = { objectType, dialog: d, defs, latest: defs, renames: [] };
      }
    } else if (d && isShown(d) && this.ivarsOpen && d.querySelector(SEL.ivarTable)) {
      this.ivarsOpen.latest = readIvars(d);
    }
    const edit = document.querySelector(`${SEL.ivarEditDialog}[open]`);
    if (edit && !this.ivarEdit && this.ivarsOpen && isShown(edit)) {
      const input = edit.querySelector(SEL.ivarName) as HTMLInputElement | null;
      const name = input?.value ?? "";
      const caption = edit.querySelector(SEL.dlgCaption)?.textContent ?? "";
      if (input && /^edit\b/i.test(caption.trim()) && readIvars(this.ivarsOpen.dialog).some((x) => x.name === name))
        this.ivarEdit = { dialog: edit, name, input };
    } else if (this.ivarEdit && (!edit || edit !== this.ivarEdit.dialog || !isShown(edit))) {
      const { name, input } = this.ivarEdit;
      const to = input.value;
      const defs = this.ivarsOpen ? readIvars(this.ivarsOpen.dialog) : [];
      if (name !== to && defs.some((x) => x.name === to) && !defs.some((x) => x.name === name))
        this.ivarsOpen?.renames.push({ from: name, to });
      this.ivarEdit = null;
    }
    if (this.ivarsOpen && (!d || !isShown(d))) {
      const { objectType, defs, renames } = this.ivarsOpen;
      // Construct removes the dialog on close and empties its table (verified r506.4), so never
      // read it here: an empty read would tell everyone to delete every variable. `latest` is
      // refreshed while it's open, including on the pointerdown that closes it.
      const latest = this.ivarsOpen.latest;
      this.ivarsOpen = null;
      this.ivarEdit = null;
      if (renames.length || !sameDefs(defs, latest)) {
        log("type.ivars", objectType, latest);
        this.client.submit({ k: "type.ivars", objectType, defs: latest, renames });
      }
    }
  }

  // ------------------------------------------------------------------ receiver
  /** Not while the user is mid-action: typing in the properties bar, dragging, in a dialog. */
  private busy(): boolean {
    if (performance.now() - this.lastPointer < 400) return true;
    const a = document.activeElement;
    // Typing or choosing in a control. A link/button left focused (e.g. "Effects" after its dialog
    // closed) is not "busy": that stalled the queue until the user clicked elsewhere.
    if (a && a !== document.body && (a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement || (a as HTMLElement).isContentEditable ||
      (a instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit"].includes(a.type)))) return true;
    for (const d of document.querySelectorAll(SEL.openDialogs)) if (isShown(d)) return true;
    return false;
  }

  private async flush() {
    if (this.running || this.suspended || !this.client.live || !this.queue.items.length || !health.enabled("layout") || this.busy()) return;
    this.running = true;
    drivingEditor.active = true;
    const restoreScroll = this.keepBarScroll();
    // Replays select what they change. Someone with nothing selected on the layout keeps nothing
    // selected (owner: changed tilemaps came out selected). The Properties bar can't tell: it keeps
    // showing the last object after a deselect, so the restores below put that one back first.
    const hadSelection = layoutHasSelection();
    const inputAt = this.lastPointer;
    try {
      await this.queue.drain(async ({ op, who }, current) => {
        if (this.busy()) return "wait";
        if ((op.k === "type.ivars" || op.k === "type.components") && propsSubject()?.uid !== undefined && !this.instancesBar()) return "wait";
        if ((op.k === "props.set" || op.k === "inst.delete" || op.k === "inst.layer" || op.k === "inst.tilemap") && op.gid) {
          const doc = getActiveDoc();
          if (doc?.kind !== "layout" || doc.name !== op.layout || !this.instancesBar()) return "wait";
          // The Instances Bar lists instances a moment after it opens: not a failure. (It only
          // renders the rows in view; selectInstance scrolls to the others.)
          const uid = this.layout.uidOf(op.gid);
          if (uid !== null && getSdk()?.project.GetInstanceByUID(uid) && !document.querySelector(`${SEL.instancesBar} ${SEL.treeItem}`)) {
            if (this.barWait?.op !== op) this.barWait = { op, since: performance.now() };
            if (performance.now() - this.barWait.since < 3000) return "wait"; // then try (and fail visibly) anyway
          }
          if (op.k === "inst.tilemap" && this.layout.pendingLayouts().includes(op.layout)) return "wait";
        }
        // A layer's settings: its layout must be open (the Layers bar lists the open layout's layers).
        if ((op.k === "props.set" || op.k === "type.components") && op.scope === "layer") {
          const doc = getActiveDoc();
          if (doc?.kind !== "layout" || doc.name !== op.layout) return "wait";
        }
        const ok = op.k === "type.ivars" ? await this.applyIvars(op, current)
          : op.k === "type.components" ? await this.components.apply(op, current)
          : op.k === "inst.tilemap" ? await this.tilemaps.apply(op, current)
          : op.k === "layout.layers" ? await this.applyLayers(op, current)
          : op.k === "inst.delete" ? await this.applyDelete(op, who, current)
          : op.k === "inst.layer" ? await this.applyLayer(op) : await this.apply(op);
        if (!ok) console.warn("[CC] settings replay did not apply", op);
        return ok ? "applied" : "failed";
      });
    } finally {
      restoreScroll();
      if (hadSelection === false && this.lastPointer === inputAt) clearLayoutSelection();
      this.running = false;
      drivingEditor.active = false;
      this.renderPending();
    }
  }

  private renderPending() {
    const n = this.queue.items.length;
    const open = getActiveDoc();
    const closed = this.pendingLayouts().filter((l) => open?.kind !== "layout" || open.name !== l);
    const waiting = n ? `${n} settings change(s) are waiting${closed.length ? `: open ${closed.join(", ")}` : " until you finish editing"}.` : "";
    // D69: changes that kept failing are set aside (the rest carry on) until Retry.
    const failed = this.queue.failed;
    const text = failed.length
      ? `${failed[0].who}'s change to ${describe(failed[0].op)}${failed.length > 1 ? ` and ${failed.length - 1} more` : ""} couldn't be applied here. ${waiting}`.trim()
      : waiting;
    if (text === this.bannerText) return;
    this.bannerText = text;
    this.ui.banner("props-pending", text || null, "#FFC53D", this.queue.paused ? { label: "Retry", run: () => {
      this.queue.retry();
      quiet(this.flush());
    } } : undefined);
  }

  pendingLayouts(): string[] {
    return [...new Set(this.queue.items.flatMap(({ op }) => { const l = layoutOf(op); return l ? [l] : []; }))];
  }
  nextLayout(): string | null {
    const op = this.queue.items[0]?.op;
    return op ? layoutOf(op) : null;
  }
  get pending(): number { return this.queue.items.length + (this.running ? 1 : 0); }
  /** Nothing left that can still apply (only set-aside changes). */
  get blocked(): boolean { return !this.queue.items.length && this.queue.paused; }
  /** Changes set aside after failing (D69). */
  get failedCount(): number { return this.queue.failed.length; }
  /** Send local settings edits now; resolves once unsent tilemap painting is sent too. */
  async flushLocal(): Promise<void> {
    this.watchIvarsDialog();
    this.components.capture();
    await this.tilemaps.flushLocal();
  }
  async suspendForProject() {
    this.suspended = true;
    this.queue.clear(); // cancel an in-flight replay, allowing its finally block to close its UI
    while (this.running) await sleep(30);
    this.resetProject();
  }
  resume() { this.suspended = false; }
  resetProject() {
    this.generation++;
    this.queue.clear();
    this.ivarsOpen = null;
    this.ivarEdit = null;
    this.components.reset();
    this.tilemaps.reset();
    this.layers.reset();
    this.renderPending();
  }

  private async applyLayer(op: Extract<InstanceOp, { k: "inst.layer" }>): Promise<boolean> {
    const sdk = getSdk();
    const uid = this.layout.uidOf(op.gid);
    if (!sdk || uid === null) return false;
    const inst = sdk.project.GetInstanceByUID(uid) as SdkWorldInstance | null;
    if (!inst) return true; // deleted since this move was queued
    if (inst.GetLayout()?.GetName() !== op.layout) return false;
    if (inst.GetLayer?.()?.GetName() === op.layer) {
      this.layout.noteLayerApplied(uid, op.layer);
      return true;
    }
    const before = propsSubject();
    try {
      if (!(await this.selectInstance(uid)) || propsSubject()?.uid !== uid) return false;
      const row = [...document.querySelectorAll(`${SEL.propertiesBar} ${SEL.propRow}`)].find((r) => {
        const ref = rowRefOf(r);
        return ref?.section.toLowerCase() === "common" && ref.label === "Layer";
      });
      const control = row?.querySelector(SEL.propControl);
      if (!(control instanceof HTMLSelectElement)) return false;
      // Share names, not option indexes: layer order can differ on an older copy.
      const option = [...control.options].find((o) => {
        const text = o.textContent?.trim() ?? "";
        return text === op.layer || text.replace(/^\d+\s*:\s*/, "") === op.layer || o.value === op.layer;
      });
      if (!option || !setControl(control, option.value) || inst.GetLayer?.()?.GetName() !== op.layer) return false;
      this.layout.noteLayerApplied(uid, op.layer);
      return true;
    } finally {
      if (before?.uid !== undefined) await this.selectInstance(before.uid);
      else if (before) this.selectObjectType(before.objectType);
    }
  }

  private async applyDelete(op: Extract<InstanceOp, { k: "inst.delete" }>, who: string, current: () => boolean) {
    const sdk = getSdk();
    const uid = this.layout.uidOf(op.gid);
    const bar = this.instancesBar();
    if (!sdk || uid === null || !bar) return false;
    const before = propsSubject();
    const generation = this.generation;
    let deleted = false;
    try {
      deleted = await deleteThroughSelection(uid, op.layout, {
        find: (id) => {
          if (!current()) throw new Error("project changed");
          const inst = sdk.project.GetInstanceByUID(id) as SdkWorldInstance | null;
          return inst ? { uid: inst.GetUID(), layout: inst.GetLayout()?.GetName() ?? "", objectType: inst.GetObjectType().GetName() } : null;
        },
        select: (id) => this.selectInstance(id),
        selected: propsSubject,
        erase: (id) => this.eraseInstance(id),
        wait: () => sleep(50),
      });
    } finally {
      if (generation === this.generation) {
        if (before?.uid !== undefined && sdk.project.GetInstanceByUID(before.uid)) await this.selectInstance(before.uid);
        else if (before) this.selectObjectType(before.objectType);
      }
    }
    if (!current()) return true;
    if (!deleted) this.ui.toast(`${who}'s deletion in "${op.layout}" could not be applied here. The object is marked: select it and press Delete.`, "#FFC53D", 7000);
    // A failed real delete deliberately resolves to D13's visible marker fallback. Don't block
    // subsequent settings forever, or repeatedly issue Delete to a changed selection.
    return true;
  }

  /** What the properties bar shows now, to put back after a replay. */
  private subjectNow(): { obj: ReturnType<typeof propsSubject>; scope: ScopeSubject | null } {
    const obj = propsSubject();
    return { obj, scope: obj ? null : settingsScope() };
  }
  private async restoreSubject(before: { obj: ReturnType<typeof propsSubject>; scope: ScopeSubject | null }) {
    if (before.obj?.uid !== undefined) await this.selectInstance(before.obj.uid);
    else if (before.obj) this.selectObjectType(before.obj.objectType);
    else if (before.scope && !sameScope(settingsScope(), before.scope)) await selectScope(before.scope);
  }

  private async applyLayers(op: LayersOp, current: () => boolean): Promise<boolean> {
    const before = this.subjectNow();
    try {
      return await this.layers.apply(op, current);
    } finally {
      if (current()) await this.restoreSubject(before);
    }
  }

  /** A project / layout / layer setting: show that subject, set the row, put the user's back. */
  private async applyScoped(op: PropsSetOp & { scope: ScopeSubject["scope"] }): Promise<boolean> {
    const before = this.subjectNow();
    const want: ScopeSubject = { scope: op.scope, layout: op.layout ?? null, layer: op.layer ?? null };
    const layerTab = op.scope === "layer" && !document.querySelector(SEL.layersBar)
      ? [...document.querySelectorAll(SEL.paneTab)].find((t) => t.hasAttribute("active") && /^Tilemap\b/.test(t.textContent?.trim() ?? "")) : null;
    try {
      if (!(await selectScope(want))) return false;
      const control = findRow(op)?.querySelector(SEL.propControl);
      if (!control || !setControl(control, op.value)) return false;
      this.layout.geometry.noteSetting(want.scope, want.layout, want.layer, op.section, op.label, op.value);
      return true;
    } finally {
      await this.restoreSubject(before);
      if (layerTab?.isConnected && !layerTab.hasAttribute("active")) synthClick(layerTab);
    }
  }

  /** Select the target, set the row, restore the user's selection. (Selecting can wait a few ms
   *  while the Instances Bar scrolls to the instance; the bar is invisible unless the user opened it.) */
  private async apply(op: PropsSetOp): Promise<boolean> {
    if (op.scope) return this.applyScoped(op as PropsSetOp & { scope: ScopeSubject["scope"] });
    const before = propsSubject();
    let ok = false;
    try {
      if (op.gid) {
        const uid = this.layout.uidOf(op.gid);
        if (uid === null || !(await this.selectInstance(uid))) return false;
        if (propsSubject()?.uid !== uid) return false;
      } else if (!this.selectObjectType(op.objectType) || propsSubject()?.objectType !== op.objectType) return false;
      const row = findRow(op);
      const control = row?.querySelector(SEL.propControl);
      ok = !!control && setControl(control, op.value);
    } finally {
      // put the user's own selection back
      if (before?.uid !== undefined) await this.selectInstance(before.uid);
      else if (before) this.selectObjectType(before.objectType);
    }
    return ok;
  }

  /** Make the object type's instance variables match `op.defs`, through its dialog (kept invisible). */
  private async applyIvars(op: IvarsOp, current: () => boolean): Promise<boolean> {
    const before = propsSubject();
    const focus = document.activeElement as HTMLElement | null;
    const generation = this.generation;
    const hide = h("style", {}, `${SEL.ivarsDialog}, ${SEL.ivarEditDialog}, ${SEL.menuItem} { opacity: 0 !important; }`);
    document.head.append(hide);
    let d: Element | null = null;
    try {
      // We must also be able to restore an instance selection after the asynchronous dialog.
      if (before?.uid !== undefined && !this.instancesBar()) return false;
      // An instance of the type already showing has the same dialog link: no need to reselect.
      if (!current() || (propsSubject()?.objectType !== op.objectType && !this.selectObjectType(op.objectType)) ||
        propsSubject()?.objectType !== op.objectType) return false;
      const link = document.querySelector(`${SEL.propertiesBar} ${SEL.ivarsLink}`) as HTMLElement | null;
      if (!link) return false;
      link.click();
      d = await waitFor(`${SEL.ivarsDialog}[open]`);
      if (!d || !current()) return false;
      const dialog = d;
      const rowOf = (name: string) =>
        [...dialog.querySelectorAll(SEL.ivarRows)].find((r) => r.querySelector(SEL.ivarCellName)?.textContent?.trim() === name)?.querySelector(SEL.ivarCellName) ?? null;
      const fill = async (def: IvarDef) => {
        const e = await waitFor(`${SEL.ivarEditDialog}[open]`);
        if (!e || !current()) return false;
        const set = (sel: string, v: string | boolean) => {
          const el = e.querySelector(sel) as HTMLInputElement | HTMLSelectElement | null;
          if (!el) return false;
          if (el instanceof HTMLInputElement && el.type === "checkbox") {
            const checked = typeof v === "boolean" ? v : /^(true|1)$/i.test(v);
            if (el.checked !== checked) el.click();
            return el.checked === checked;
          }
          if (el instanceof HTMLSelectElement && ![...el.options].some((o) => o.value === String(v))) return false;
          el.value = String(v);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        };
        if (!set(SEL.ivarType, def.type.toLowerCase()) || !set(SEL.ivarName, def.name) || !set(SEL.ivarInitial, def.initial) ||
          !set(SEL.ivarDesc, def.description) || !set(SEL.ivarShow, def.show)) return false;
        const ok = [...e.querySelectorAll(SEL.dialogButton)].find((b) => b.textContent?.trim() === "OK") as HTMLElement | undefined;
        ok?.click();
        for (let i = 0; i < 40 && document.querySelector(`${SEL.ivarEditDialog}[open]`); i++) await sleep(30);
        return !!ok && current() && !document.querySelector(`${SEL.ivarEditDialog}[open]`);
      };
      const plan = planIvars(readIvars(d), op.defs, op.renames);
      const edit = async (name: string, def: IvarDef) => {
        const cell = rowOf(name);
        if (!current() || !cell || !(await contextMenu(cell, "Edit")) || !current() || !(await fill(def))) return false;
        return readIvars(dialog).some((x) => sameIvar(x, def));
      };
      for (const rename of plan.rename) {
        if (!(await edit(rename.from, rename.def))) return false;
        // A retry must resume after verified renames, especially when names were swapped through
        // a temporary name and the final definition list happens to look unchanged.
        const i = op.renames?.findIndex((r) => r.from === rename.from && r.to === rename.def.name) ?? -1;
        if (i >= 0) op.renames!.splice(i, 1);
      }
      for (const x of plan.remove) {
        const cell = rowOf(x.name);
        if (!current() || !cell || !(await contextMenu(cell, "Delete"))) return false;
        await sleep(150);
        // A confirmation or a changed editor must not be treated as success.
        if (!current() || rowOf(x.name)) return false;
      }
      for (const w of plan.add) {
        if (!current()) return false;
        const add = d.querySelector(SEL.ivarsAdd) as HTMLElement | null;
        if (!add) return false;
        add.click();
        if (!(await fill(w)) || !readIvars(d).some((x) => sameIvar(x, w))) return false;
      }
      for (const w of plan.edit) if (!(await edit(w.name, w))) return false;
      return current() && sameDefs(readIvars(d), op.defs);
    } finally {
      // Close only dialogs we opened; cleanup runs on failures too, before removing invisibility.
      if (generation === this.generation) {
        const e = document.querySelector(`${SEL.ivarEditDialog}[open]`);
        if (e && d) {
          const cancel = [...e.querySelectorAll(SEL.dialogButton)].find((b) => /^cancel$/i.test(b.textContent?.trim() ?? "")) as HTMLElement | undefined;
          cancel?.click();
        }
        (d?.querySelector(SEL.dialogClose) as HTMLElement | null)?.click();
        for (let i = 0; i < 40 && d?.isConnected && d.hasAttribute("open"); i++) await sleep(30);
      }
      hide.remove();
      if (generation === this.generation) {
        if (before?.uid !== undefined) await this.selectInstance(before.uid);
        else if (before) this.selectObjectType(before.objectType);
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      }
    }
  }

  private instancesBar(): Element | null {
    let bar = document.querySelector(SEL.instancesBar);
    // Open it invisibly (it's a floating pane); synthetic clicks still reach its items. Again if it
    // closed since (owner round 12: it had gone, and every instance replay waited for it forever).
    if (!bar && performance.now() - this.barOpenedAt > 5000) {
      this.barOpenedAt = performance.now();
      if (!this.hideStyle?.isConnected) {
        this.hideStyle = h("style", {}, `${SEL.instancesBar} { opacity: 0 !important; pointer-events: none !important; }`) as HTMLStyleElement;
        document.head.append(this.hideStyle);
      }
      quiet(clickMenuPath(["View", "Bars", "Instances Bar"]));
      bar = null; // ready on a later flush
    }
    return bar;
  }

  /** The Instances Bar item for an instance ("Name - UID", verified r506.4). */
  private barItem(uid: number): Element | null {
    const bar = this.instancesBar();
    if (!bar) return null;
    for (const wrap of bar.querySelectorAll(`${SEL.treeItem} > ${SEL.treeItemWrap}`)) {
      const m = /- (\d+)\s*$/.exec((wrap as HTMLElement).innerText ?? wrap.textContent ?? "");
      if (m && +m[1] === uid) return wrap;
    }
    return null;
  }
  /** Delete one instance through its Instances Bar item's context menu. Never the Delete key:
   * Construct sends that to whichever pane it considers active (live test: it asked to delete
   * the whole layer from the Layers bar). Kept invisible like the other replays. */
  private async eraseInstance(uid: number): Promise<boolean> {
    const item = await this.revealInBar(uid);
    if (!item) return false;
    const hide = h("style", {}, `${SEL.menuItem} { opacity: 0 !important; }`);
    document.head.append(hide);
    try {
      if (!(await contextMenu(item, "Delete"))) return false;
      for (let i = 0; i < 15; i++) {
        // A confirmation means Construct is about to delete something else (a layer…): cancel it.
        const confirm = document.querySelector(`${SEL.confirmDialog}[open]`);
        if (confirm) {
          (confirm.querySelector(SEL.confirmCancel) as HTMLElement | null)?.click();
          console.warn("[CC] instance delete replay hit a confirmation and was cancelled:", (confirm as HTMLElement).innerText.slice(0, 120));
          return false;
        }
        if (!getSdk()?.project.GetInstanceByUID(uid)) return true;
        await sleep(30);
      }
      return false;
    } finally {
      hide.remove();
    }
  }
  /** The bar's item for `uid`, scrolling its list until Construct renders it. The list only has rows
   *  for what's in view (live test: 11 rows of 151 instances), so off-screen instances aren't in the
   *  DOM at all: in a real project most settings changes failed ("could not be applied"). */
  private async revealInBar(uid: number): Promise<Element | null> {
    const found = this.barItem(uid);
    if (found) return found;
    const tree = document.querySelector(SEL.instancesTree) as HTMLElement | null;
    if (!tree || tree.clientHeight <= 0) return null;
    const page = Math.max(20, tree.clientHeight - 30); // pages overlap by a row
    const firstRow = () => tree.querySelector(`${SEL.treeItem} ${SEL.treeItemName}`)?.textContent ?? "";
    for (let top = 0; top < tree.scrollHeight; top += page) {
      const was = firstRow();
      tree.scrollTop = top;
      tree.dispatchEvent(new Event("scroll"));
      // Rows are re-rendered a few ms after the scroll (verified r506.4).
      for (let i = 0; i < 15; i++) {
        const item = this.barItem(uid);
        if (item) return item;
        if (i > 1 && firstRow() !== was) break;
        await sleep(10);
      }
      const item = this.barItem(uid);
      if (item) return item;
    }
    return null;
  }

  private async selectInstance(uid: number): Promise<boolean> {
    const wrap = await this.revealInBar(uid);
    if (wrap) synthClick(wrap);
    return !!wrap;
  }

  /** Put the Instances Bar's list back where the user had it (replays scroll it). */
  private keepBarScroll(): () => void {
    const tree = document.querySelector(SEL.instancesTree) as HTMLElement | null;
    const top = tree?.scrollTop ?? 0;
    return () => {
      if (!tree?.isConnected || tree.scrollTop === top) return;
      tree.scrollTop = top;
      tree.dispatchEvent(new Event("scroll"));
    };
  }

  private selectObjectType(name: string): boolean {
    // A family is selected the same way (its own item, not its members'); names are unique.
    for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeObjectType}, ${SEL.projectBar} ${SEL.treeFamily}`)) {
      const n = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
      if (n?.textContent?.trim() === name) {
        clickTreeItem(n); // cancels the rename a click on an already selected item starts
        return true;
      }
    }
    return false;
  }
}
