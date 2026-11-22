// Event sheet collaboration: change capture → ops, remote op apply, selection/cursor/typing presence
// and overlays. Mechanism: Construct's own clipboard pipeline (RESEARCH §5, verified r506.4).
import { digestsMatch, textOn, type EventItems, type EventOp, type MemberState, type Path, type SheetDigest, type TypingState } from "@cc/shared";
import type { CollabClient } from "../client.js";
import { SEL } from "../selectors.js";
import { debounce, every, h, isShown, isVisible, log, nextFrame, primaryMod, quiet, sleep, Smoother, synthClick, synthCopy, synthKey, synthPaste, throttle } from "../dom.js";
import { findSheetPane, getActiveDoc } from "../editor.js";
import { health } from "../health.js";
import { avatar } from "../ui/ui.js";
import type { UI } from "../ui/ui.js";
import { childrenAt, diffTrees, nodeAt, parseContainer, pathOfElement, rowRect, selectedPaths, sheetDigestRows, type Edit, type RowNode } from "./eventTree.js";

const CLIP_HEADER = { "is-c3-clipboard-data": true, type: "events" } as const;

interface SheetState {
  tree: RowNode[];
  observer: MutationObserver;
  root: Element;
  /** the DOM changed since `tree` was parsed (set by the observer, cleared on re-parse) */
  dirty: boolean;
}

export class EventSheetSync {
  private sheets = new Map<string, SheetState>();
  private applying = false;
  private capturing = false;
  private quietUntil = 0;
  /** When the last batch of collaborator changes started applying (D62). */
  private batchStart = 0;
  /** The user's last trusted input inside an event sheet (pointer, key, paste…), D62. */
  private sheetInputAt = 0;
  /** After a batch: the user's selection to keep while Construct may still reselect pasted rows. */
  private settling: { sheet: string; saved: { paths: Path[]; els: (Element | null)[] }; token: number } | null = null;
  private settleToken = 0;
  /** A paste Construct hasn't finished: it builds the pasted rows and then selects them a moment
   *  later (asynchronously, ~1 ms on a small sheet; verified r506.4). If those rows are removed or
   *  replaced before that, Construct's own select asserts "cannot select detached view" and the
   *  editor crashes (owner crash report, fast event edits). `known`: row elements before it. */
  private unsettled: { root: Element; known: Set<Element> } | null = null;
  private queue = new Map<string, EventOp[]>(); // remote ops waiting for the sheet to be visible
  private overlay: HTMLElement;
  private typing: TypingState | null = null;
  private dialogSession: { mode: TypingState["mode"]; anchor: Path | null; sheet: string } | null = null;
  // drift detection
  private published: SheetDigest | null = null;
  private drift: { sheet: string; seq: number; with: string; since: number } | null = null;
  private lastAutoRepair = new Map<string, number>();
  private smooth = new Smoother();
  // row locks (D14): the server lock key we hold while our dialog edits a row
  private myRowLock: string | null = null;
  private lastBlockToast = 0;
  /** Row the user last pressed on: "Add action" / double-click open dialogs without selecting it. */
  private lastPress: { sheet: string; path: Path; t: number } | null = null;

  constructor(
    private client: CollabClient,
    private ui: UI,
  ) {
    this.overlay = h("div", { className: "cc-layer" });
    ui.root.append(this.overlay);

    client.on("op", (op, sid) => {
      if (op.k.startsWith("ev.")) this.onRemote(op as EventOp, sid);
    });
    client.on("reject", (op, reason) => {
      if (op.k.startsWith("ev.")) ui.toast(`Your event change was not shared: ${reason}. If sheets look different, open it and use "Resync this sheet" in the Collab panel.`, "#FFC53D", 8000);
    });

    // Watch for sheet views appearing/disappearing: on the next frame after the user acts (D62),
    // and every 700 ms as a backstop.
    every(700, () => this.scanSheets());
    let scanSoon = false;
    const soon = () => {
      if (scanSoon) return;
      scanSoon = true;
      requestAnimationFrame(() => {
        scanSoon = false;
        this.scanSheets();
      });
    };
    for (const t of ["pointerdown", "pointerup", "keydown", "keyup", "paste", "cut", "drop", "input"])
      window.addEventListener(t, (e) => {
        if (!e.isTrusted) return;
        if ((e.target as Element | null)?.closest?.(SEL.eventSheetPane)) this.sheetInputAt = performance.now();
        if (t !== "input") soon();
      }, { capture: true, passive: true });
    every(1000, () => this.driftCheck());
    this.installDialogWatch();
    this.installRowLockGuard();
    this.installDragWatch();
    client.on("lock", (key, holder) => {
      if (key === this.myRowLock && holder && holder !== client.sessionId) this.kickOutOfRow(holder);
    });
    this.installCursor();
    this.renderLoop();
  }

  // ------------------------------------------------------------------ sheet tracking
  private sheetRoot(name: string): { pane: Element; root: Element; body: Element } | null {
    const pane = findSheetPane(name);
    const root = pane?.querySelector(SEL.eventSheetRoot);
    const body = pane?.querySelector(SEL.eventSheetBody);
    return pane && root && body ? { pane, root, body } : null;
  }

  private scanSheets() {
    if (!health.enabled("events")) return;
    const visibleNames = new Set<string>();
    for (const pane of document.querySelectorAll(SEL.eventSheetPane)) {
      const name = pane.querySelector(SEL.paneCaptionText)?.textContent?.trim();
      const root = pane.querySelector(SEL.eventSheetRoot);
      if (!name || !root || !pane.querySelector(SEL.eventSheetBody)) {
        // ~10 s of a shown sheet pane without the expected structure = the editor changed
        if (isShown(pane)) health.fail("events", "event sheet view structure not found", 15);
        continue;
      }
      visibleNames.add(name);
      const st = this.sheets.get(name);
      if (!st || st.root !== root) {
        st?.observer.disconnect();
        // D62: 20 ms after Construct stops changing the rows (was 40 ms in 0.3.12, 120 ms before)
        const later = debounce(() => this.onMutation(name), 20);
        const state: SheetState = { tree: parseContainer(root), observer: null as unknown as MutationObserver, root, dirty: false };
        state.observer = new MutationObserver(() => {
          state.dirty = true;
          later();
        });
        state.observer.observe(root, { childList: true, subtree: true, characterData: true });
        this.sheets.set(name, state);
        log("tracking sheet", name);
      }
      if (isVisible(root) && this.queue.get(name)?.length && !this.anyDialogOpen()) quiet(this.flushQueue(name));
    }
    for (const [name, st] of this.sheets)
      if (!visibleNames.has(name)) {
        st.observer.disconnect();
        this.sheets.delete(name);
      }
    // keep selection presence fresh
    this.updateSelectionPresence();
  }

  /** A *visible* modal dialog is open. Construct keeps hidden dialogs with [open] around (verified r506.4). */
  private anyDialogOpen() {
    for (const d of document.querySelectorAll("dialog[open]")) if (isShown(d)) return true;
    return false;
  }

  // ------------------------------------------------------------------ capture
  private onMutation(name: string) {
    if (this.applying || this.capturing || !health.enabled("events")) return;
    const st = this.sheets.get(name);
    if (!st) return;
    if (performance.now() < this.quietUntil && this.sheetInputAt < this.batchStart) {
      // Construct finishes rendering pasted rows a moment later; adopt that as the baseline. A change
      // after the user's own input in the sheet is theirs, and is shared (D62; before, any local edit
      // in this window was dropped until drift repair).
      st.tree = parseContainer(st.root);
      st.dirty = false;
      return;
    }
    if (this.anyDialogOpen()) {
      // wait until the user finishes the dialog
      setTimeout(() => this.onMutation(name), 100);
      return;
    }
    const neu = parseContainer(st.root);
    const edits = diffTrees(st.tree, neu);
    st.tree = neu;
    st.dirty = false;
    if (!edits.length || !this.client.live) return;
    quiet(this.capture(name, edits));
  }

  private async capture(sheet: string, edits: Edit[]) {
    const r = this.sheetRoot(sheet);
    if (!r) return;
    this.capturing = true;
    const saved = this.saveSelection(sheet);
    try {
      for (const e of edits) {
        if (e.k === "delete") this.client.submit({ k: "ev.delete", sheet, path: e.path, count: e.count });
        else if (e.k === "replace") {
          const items = this.copyNodes(r.body, [e.node]);
          if (items && e.headerOnly && items.length === 1) {
            const head = { ...(items[0] as Record<string, unknown>) };
            if ("children" in head) head.children = [];
            this.client.submit({ k: "ev.replace", sheet, path: e.path, items: [head], headerOnly: true });
          } else if (items) this.client.submit({ k: "ev.replace", sheet, path: e.path, items });
        } else {
          const items = this.copyNodes(r.body, e.nodes);
          if (items) this.client.submit({ k: "ev.insert", sheet, path: e.path, items });
        }
      }
    } finally {
      this.restoreSelection(sheet, saved);
      this.capturing = false;
    }
  }

  /** Copy rows through Construct's clipboard (select each row → synthetic copy). */
  private copyNodes(body: Element, nodes: RowNode[]): EventItems | null {
    const items: unknown[] = [];
    for (const n of nodes) {
      synthClick(n.target);
      const txt = synthCopy(body);
      try {
        const j = JSON.parse(txt);
        if (j?.["is-c3-clipboard-data"] && j.type === "events") items.push(...j.items);
        else throw new Error("not event clipboard data");
        health.ok("events");
      } catch {
        log("copy failed for", n);
        health.fail("events", "copying events returned unexpected data", 3);
        return null;
      }
    }
    return items;
  }

  /** The selected rows, by element (rows a remote change moved are found again) and by path. */
  private saveSelection(sheet: string): { paths: Path[]; els: (Element | null)[] } {
    const st = this.sheets.get(sheet);
    if (!st) return { paths: [], els: [] };
    const tree = parseContainer(st.root);
    const paths = selectedPaths(tree);
    return { paths, els: paths.map((p) => nodeAt(tree, p)?.target ?? null) };
  }
  /** Put the user's selection back after we clicked rows: nothing selected stays nothing selected
   *  (owner: rows a collaborator changed came out selected). Escape doesn't clear an event sheet's
   *  selection; a click on the sheet's own background does (verified r506.4). */
  private restoreSelection(sheet: string, saved: { paths: Path[]; els: (Element | null)[] }) {
    const r = this.sheetRoot(sheet);
    if (!r) return;
    this.clearSelection(r.body, r.root);
    const tree = parseContainer(r.root);
    const seen = new Set<string>();
    let first = true;
    saved.paths.forEach((p, i) => {
      const el = saved.els[i];
      // A row that still exists is reselected where it is now (remote inserts shift paths); a row that
      // was replaced falls back to its old position.
      const where = (el?.isConnected ? pathOfElement(tree, el) : null) ?? p;
      const n = nodeAt(tree, where);
      if (!n || seen.has(where.join())) return;
      seen.add(where.join());
      synthClick(n.target, first ? {} : primaryMod());
      first = false;
    });
  }
  /** Deselect every row: a press on the sheet body itself, below the rows (any spot works, verified).
   *  `always`: press even with nothing selected, to make the sheet Construct's active window. */
  private clearSelection(body: Element, root: Element, always = false) {
    if (!always && !root.querySelector("[selected]")) return;
    const b = body.getBoundingClientRect();
    const x = b.x + Math.min(200, b.width / 2);
    const y = Math.min(b.bottom - 4, root.getBoundingClientRect().bottom + 20);
    const o: PointerEventInit = { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1, clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", isPrimary: true, view: window };
    body.dispatchEvent(new PointerEvent("pointerdown", o));
    body.dispatchEvent(new MouseEvent("mousedown", o));
    body.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
    body.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
    body.dispatchEvent(new MouseEvent("click", { ...o, buttons: 0 }));
  }

  // ------------------------------------------------------------------ apply
  private onRemote(op: EventOp, sid: string) {
    if (!health.enabled("events")) return;
    const q = this.queue.get(op.sheet) ?? [];
    q.push(op);
    this.queue.set(op.sheet, q);
    const r = this.sheetRoot(op.sheet);
    if (r && isVisible(r.root) && !this.anyDialogOpen()) quiet(this.flushQueue(op.sheet, sid));
    else this.ui.banner(`q:${op.sheet}`, `${q.length} change(s) from collaborators waiting for "${op.sheet}". They apply when you open it.`);
  }

  private flushing = false;
  private async flushQueue(sheet: string, sid?: string) {
    if (this.flushing) return;
    const q = this.queue.get(sheet);
    const r = this.sheetRoot(sheet);
    if (!q?.length || !r) return;
    this.flushing = true;
    this.applying = true;
    // The user's own selection. If the last batch's selection check is still pending, Construct may
    // be showing pasted rows as selected: keep what was saved before that batch.
    const pending = this.settling?.sheet === sheet ? this.settling.saved : null;
    this.settling = null;
    const saved = pending ?? this.saveSelection(sheet);
    const color = sid ? this.client.members.get(sid)?.user.color : undefined;
    const flashed: Path[] = [];
    const started = (this.batchStart = performance.now());
    // The sheet as our pastes left it, read before the waits below: an edit the user makes during
    // them must not become part of the baseline (it would never be shared; D62, live test).
    let ours: RowNode[] | null = null;
    try {
      while (q.length) {
        const op = q.shift()!;
        const ok = await this.applyOp(r.body, r.root, op);
        if (!ok) {
          this.ui.toast(`Couldn't apply a change to "${sheet}"; sheets may differ. Ask the host to resync.`, "#E5484D", 8000);
          log("apply failed", op);
        } else if (op.k !== "ev.delete" && op.k !== "ev.sheetReplace") flashed.push(op.path);
      }
      ours = parseContainer(r.root);
    } finally {
      // Construct selects pasted rows a few ms after the paste (measured r506.4): put the user's
      // selection back after that.
      await this.settlePaste();
      await nextFrame();
      await sleep(30);
      this.restoreSelection(sheet, saved);
      const st = this.sheets.get(sheet);
      if (st) {
        st.tree = ours ?? parseContainer(st.root);
        st.dirty = false;
      }
      // D62: no more fixed 250 ms pause here (the next batch waited for it). Rows Construct still
      // re-renders are adopted as the baseline by onMutation's quiet window, unless the user acted.
      this.quietUntil = performance.now() + 500;
      this.applying = false;
      this.flushing = false;
      this.ui.banner(`q:${sheet}`, null);
    }
    // The user worked in the sheet while this batch was applied: share what they did now.
    if (this.sheetInputAt > started) this.onMutation(sheet);
    if (color) for (const p of flashed) this.flash(sheet, p, color);
    // Changes that arrived while this batch was applied: apply them now.
    if (this.queue.get(sheet)?.length) return void quiet(this.flushQueue(sheet, sid));
    quiet(this.recheckSelection(sheet, saved));
  }

  /** Construct sometimes reselects pasted rows a little later: check once more, in the background,
   *  unless another batch started or the user did something in the sheet meanwhile. */
  private async recheckSelection(sheet: string, saved: { paths: Path[]; els: (Element | null)[] }) {
    const token = ++this.settleToken;
    this.settling = { sheet, saved, token };
    const root = this.sheetRoot(sheet)?.root;
    const now = () => [...(root?.querySelectorAll("[selected]") ?? [])];
    const want = now();
    const since = performance.now();
    await sleep(200);
    if (this.settling?.token !== token) return;
    this.settling = null;
    if (this.flushing || this.capturing || this.sheetInputAt > since) return;
    const got = now();
    if (got.length !== want.length || got.some((e, i) => e !== want[i])) this.restoreSelection(sheet, saved);
  }

  /** Paste rows and remember the paste until Construct has selected what it pasted. */
  private paste(body: Element, root: Element, text: string): boolean {
    const known = new Set<Element>();
    if (!this.unsettled) {
      const walk = (ns: RowNode[]) => { for (const n of ns) { for (const el of n.headEls) known.add(el); walk(n.children); } };
      walk(parseContainer(root));
    }
    const ok = synthPaste(body, text);
    // Several pastes in one step: keep the rows from before the first (later ones only add rows).
    if (ok && !this.unsettled) this.unsettled = { root, known };
    return ok;
  }

  /** Wait until Construct has selected the rows of our last paste (a row none of whose ancestors
   *  existed before it), then one more frame for any later paste of the same step. */
  private async settlePaste(): Promise<void> {
    const p = this.unsettled;
    if (!p) return;
    const fresh = () => [...p.root.querySelectorAll("[selected]")].some((el) => {
      for (let a: Element | null = el; a && a !== p.root; a = a.parentElement) if (p.known.has(a)) return false;
      return true;
    });
    for (const end = performance.now() + 1500; p.root.isConnected && !fresh() && performance.now() < end; ) await sleep(2);
    await nextFrame();
    if (this.unsettled === p) this.unsettled = null;
  }

  private async applyOp(body: Element, root: Element, op: EventOp): Promise<boolean> {
    // Never change rows while Construct is still finishing our previous paste (crash, see unsettled).
    await this.settlePaste();
    // Construct only takes a paste in its active window. If the user last pressed outside the sheet
    // (e.g. opened it from the Project Bar), pasting into an empty sheet or a whole-sheet resync
    // failed with "Couldn't apply a change" (live test, 0.3.9). A press on the sheet's background
    // makes it active (and deselects; each step below selects what it needs).
    this.clearSelection(body, root, true);
    const tree = () => parseContainer(root);
    const clip = (items: EventItems) => JSON.stringify({ ...CLIP_HEADER, items });
    const select = (n: RowNode | null) => {
      if (!n) return false;
      synthKey(body, "Escape", "Escape", 27);
      synthClick(n.target);
      return true;
    };

    // Everything below runs within one task: Construct applies pastes and deletes synchronously
    // (verified r506.4), so the browser only ever paints the final result (no flicker of a
    // half-applied change, e.g. both the old and new version of an edited event).
    if (op.k === "ev.sheetReplace") {
      // select every root row (click the first, shift-click the last), delete once, then paste
      for (let guard = 0; guard < 50; guard++) {
        const t = tree();
        if (!t.length) break;
        select(t[0]);
        if (t.length > 1) synthClick(t[t.length - 1].target, { shiftKey: true });
        synthKey(body, "Delete", "Delete", 46);
      }
      synthKey(body, "Escape", "Escape", 27);
      // Pasting an empty item list throws inside Construct ("array is empty", verified r506.4).
      return op.items.length ? this.paste(body, root, clip(op.items)) : true;
    }
    if ((op.k === "ev.insert" || op.k === "ev.replace") && !op.items.length) return false;

    const parentPath = op.path.slice(0, -1);
    const idx = op.path[op.path.length - 1];

    if (op.k === "ev.delete") {
      for (let i = 0; i < op.count; i++) {
        const sib = childrenAt(tree(), parentPath);
        if (!sib || !select(sib[idx] ?? null)) return false;
        synthKey(body, "Delete", "Delete", 46);
      }
      return true;
    }

    if (op.k === "ev.replace") {
      const sib = childrenAt(tree(), parentPath);
      const old = sib?.[idx] ?? null;
      const item = op.items[0] as Record<string, unknown> | undefined;
      // Named rows (variables) and group headers: edit in place through their own dialog. Pasting a
      // copy first would clash with the existing name (Construct renames it "Score2", verified r506.4).
      if (old && item && op.items.length === 1 && ((old.kind === "variable" && item.eventType === "variable") || (old.kind === "group" && item.eventType === "group" && op.headerOnly))) {
        if (await this.editRowInPlace(body, old, item)) return true;
        if (old.kind === "group") return false; // header-only ops carry no children: drift repair takes over
        // variable without its dialog: delete first, then insert (no name clash)
        if (!select(old)) return false;
        synthKey(body, "Delete", "Delete", 46);
        return this.applyOp(body, root, { k: "ev.insert", sheet: op.sheet, path: op.path, items: op.items });
      }
      // paste the new version after the old one, then delete the old one (same task: no flicker)
      if (!old || !select(old)) return false;
      if (!this.paste(body, root, clip(op.items))) return false;
      // the old row's element survives the paste (verified r506.4); re-find it if it didn't
      const again = old.target.isConnected ? old : (childrenAt(tree(), parentPath)?.[idx] ?? null);
      if (!select(again)) return false;
      synthKey(body, "Delete", "Delete", 46);
      return true;
    }

    // ev.insert
    const sib = childrenAt(tree(), parentPath);
    if (!sib) return false;
    if (idx > 0) {
      if (!select(sib[Math.min(idx, sib.length) - 1] ?? null)) return false;
      return this.paste(body, root, clip(op.items));
    }
    if (sib.length > 0) {
      // index 0: paste after the first row, then move the original first row after the new rows
      if (!select(sib[0]) || !this.paste(body, root, clip(op.items))) return false;
      const s2 = childrenAt(tree(), parentPath)!;
      select(s2[0]);
      const cut = synthCopy(body, "cut");
      if (!cut) return false;
      const s3 = childrenAt(tree(), parentPath)!;
      select(s3[op.items.length - 1]);
      return this.paste(body, root, cut);
    }
    if (!parentPath.length) {
      // empty sheet: paste with nothing selected appends at the end
      synthKey(body, "Escape", "Escape", 27);
      return this.paste(body, root, clip(op.items));
    }
    // empty child container: rewrite the parent with the new children
    const parent = nodeAt(tree(), parentPath);
    if (!select(parent)) return false;
    const j = JSON.parse(synthCopy(body) || "null");
    if (!j?.items?.[0]) return false;
    j.items[0].children = [...(j.items[0].children ?? []), ...op.items];
    if (!this.paste(body, root, JSON.stringify(j))) return false;
    if (!select(nodeAt(tree(), parentPath))) return false;
    synthKey(body, "Delete", "Delete", 46);
    return true;
  }

  /** Edit a variable or a group's header through its own dialog (opened by double-click, kept invisible). */
  private async editRowInPlace(body: Element, node: RowNode, item: Record<string, unknown>): Promise<boolean> {
    const isVar = node.kind === "variable";
    const dlgSel = `${isVar ? SEL.dlgEditVariable : SEL.dlgEditGroup}[open]`;
    const hide = h("style", {}, `${isVar ? SEL.dlgEditVariable : SEL.dlgEditGroup} { opacity: 0 !important; }`);
    document.head.append(hide);
    try {
      synthKey(body, "Escape", "Escape", 27);
      synthClick(node.target);
      // Enter on the selected row opens its edit dialog (verified r506.4 for groups; double-click
      // doesn't for groups). Double-click as a fallback (works for variables).
      synthKey(body, "Enter", "Enter", 13);
      let d: Element | null = null;
      for (let i = 0; i < 20 && !(d = document.querySelector(dlgSel)); i++) await sleep(25);
      if (!d) {
        const r = node.target.getBoundingClientRect();
        node.target.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, composed: true, button: 0, detail: 2, clientX: r.x + 20, clientY: r.y + Math.min(10, r.height / 2) }));
        for (let i = 0; i < 20 && !(d = document.querySelector(dlgSel)); i++) await sleep(25);
      }
      if (!d) return false;
      const set = (sel: string, v: unknown) => {
        const el = d!.querySelector(sel) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | null;
        if (!el || v === undefined) return;
        if (el instanceof HTMLInputElement && el.type === "checkbox") {
          if (el.checked !== !!v) el.click();
          return;
        }
        el.value = String(v);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      if (isVar) {
        set(SEL.varType, item.type); // first: the initial-value control depends on the type
        set(SEL.varName, item.name);
        set(SEL.varInitial, item.initialValue);
        set(SEL.varDesc, item.comment);
        set(SEL.varStatic, item.isStatic);
        set(SEL.varConstant, item.isConstant);
      } else {
        set(SEL.groupName, item.title);
        set(SEL.groupDesc, item.description);
        set(SEL.groupActive, item.isActiveOnStart);
      }
      const ok = [...d.querySelectorAll("button")].find((b) => b.textContent?.trim() === "OK") as HTMLElement | undefined;
      if (!ok) return closeDialog(d), false;
      ok.click();
      for (let i = 0; i < 40 && document.querySelector(dlgSel); i++) await sleep(25);
      return !document.querySelector(dlgSel);
    } finally {
      hide.remove();
    }
  }

  // ------------------------------------------------------------------ presence: selection
  private lastSel = "";
  private updateSelectionPresence() {
    const doc = getActiveDoc();
    if (!doc || doc.kind !== "eventsheet") {
      if (this.lastSel) {
        this.lastSel = "";
        this.client.setPresence({ selEvents: null });
      }
      return;
    }
    const st = this.sheets.get(doc.name);
    if (!st) return;
    const paths = selectedPaths(st.tree, st.root);
    const key = doc.name + JSON.stringify(paths);
    if (key === this.lastSel) return;
    this.lastSel = key;
    this.client.setPresence({ selEvents: paths.length ? { sheet: doc.name, paths } : null });
  }

  // ------------------------------------------------------------------ presence: cursor
  private installCursor() {
    const send = throttle((sheet: string, path: Path | null, fx: number, fy: number) => {
      this.client.setPresence({ cursor: { space: "eventsheet", sheet, path, fx, fy } });
    }, 25);
    let pending: PointerEvent | null = null;
    document.addEventListener(
      "pointermove",
      (ev) => {
        if (!this.client.live || !(ev.target as Element).closest?.(SEL.eventSheetPane)) return;
        // work out the row under the pointer at most once per frame
        if (pending) return void (pending = ev);
        pending = ev;
        requestAnimationFrame(() => {
          const e = pending!;
          pending = null;
          onMove(e);
        });
      },
      { passive: true },
    );
    const onMove = (e: PointerEvent) => {
      {
        const pane = (e.target as Element).closest?.(SEL.eventSheetPane);
        if (!pane) return;
        const sheet = pane.querySelector(SEL.paneCaptionText)?.textContent?.trim();
        const st = sheet && this.sheets.get(sheet);
        if (!st || !sheet) return;
        const path = pathOfElement(st.tree, e.target as Element);
        const n = path && nodeAt(st.tree, path);
        const rc = n ? rowRect(n) : st.root.getBoundingClientRect();
        if (!rc) return;
        send(sheet, path, (e.clientX - rc.left) / Math.max(1, rc.width), (e.clientY - rc.top) / Math.max(1, rc.height));
        this.selectionDirty();
      }
    };
    // D62: on the frame after the press / release / key (was 60 ms later), so others see the
    // selection change as it happens.
    let selSoon = false;
    const soon = () => {
      if (selSoon) return;
      selSoon = true;
      requestAnimationFrame(() => {
        selSoon = false;
        this.updateSelectionPresence();
      });
    };
    for (const t of ["pointerdown", "pointerup", "keydown", "keyup"]) document.addEventListener(t, soon, true);
  }
  private selectionDirty = throttle(() => this.updateSelectionPresence(), 50);

  // ------------------------------------------------------------------ presence: typing
  private installDialogWatch() {
    const update = throttle(() => this.readDialogs(), 40); // D62: was 150 ms
    new MutationObserver(update).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    for (const t of ["input", "keyup", "change"])
      document.addEventListener(t, (e) => {
        if ((e.target as Element).closest?.(SEL.dlgParams)) update();
      }, true);
    // inline editing (e.g. a comment's text) shows up as focus moving into the sheet
    document.addEventListener("focusin", update, true);
    document.addEventListener("focusout", () => setTimeout(update, 0), true);
  }

  private caption(d: Element) {
    return (d.querySelector(SEL.dlgCaption)?.textContent ?? (d as HTMLElement).innerText.split("\n")[0] ?? "").trim();
  }

  private readDialogs() {
    if (this.applying) return; // our own (hidden) in-place edit dialogs aren't the user editing
    const openVis = (sel: string) => {
      const d = document.querySelector(`${sel}[open]`);
      return d && isShown(d) ? d : null;
    };
    const pick = openVis(SEL.dlgPickObject);
    const ace = openVis(SEL.dlgPickAce);
    const params = openVis(SEL.dlgParams);
    // Editing a group / variable / function / comment… (dialog), or typing inline in the sheet.
    let rowEdit: Element | null = null;
    for (const d of document.querySelectorAll("dialog[open]")) {
      if (!isShown(d) || d === pick || d === ace || d === params) continue;
      if (d.matches(SEL.dlgRowEdit) || SEL.dlgRowEditCaption.test(this.caption(d))) rowEdit = d;
    }
    const act = document.activeElement as HTMLElement | null;
    const inline =
      !rowEdit && act && act !== document.body && act.closest(SEL.eventSheetRoot) && (act.isContentEditable || /^(INPUT|TEXTAREA)$/.test(act.tagName)) ? act : null;
    const doc = getActiveDoc();
    if (!pick && !ace && !params && !rowEdit && !inline) {
      this.dialogSession = null;
      this.releaseRowLock();
      if (this.typing) {
        this.typing = null;
        this.client.setPresence({ typing: null }, true);
      }
      return;
    }
    if (!doc || doc.kind !== "eventsheet") return;
    if (!this.dialogSession || this.dialogSession.sheet !== doc.name) {
      const st = this.sheets.get(doc.name);
      const sel = st ? selectedPaths(parseContainer(st.root)) : [];
      let mode: TypingState["mode"] = pick || ace || params ? "edit" : "other";
      if (rowEdit || inline) mode = "edit";
      if (pick) {
        const cap = this.caption(pick);
        mode = /action/i.test(cap) ? "action" : /condition/i.test(cap) ? "condition" : "other";
      }
      // anchor = the row just pressed (e.g. its "Add action" link), else the selected row
      const press = this.lastPress && this.lastPress.sheet === doc.name && performance.now() - this.lastPress.t < 3000 ? this.lastPress.path : null;
      this.dialogSession = { mode, anchor: press ?? sel[sel.length - 1] ?? null, sheet: doc.name };
      const anchor = this.dialogSession.anchor;
      if (anchor && this.client.live) {
        const holder = this.rowLockHolder(doc.name, anchor);
        if (holder) return this.kickOutOfRow(holder.sessionId);
        this.releaseRowLock();
        this.myRowLock = rowLockKey(doc.name, anchor);
        this.client.acquireLock(this.myRowLock, 30_000);
      }
    }
    const s = this.dialogSession;
    const t: TypingState = { sheet: s.sheet, anchor: s.anchor, mode: s.mode, stage: params ? "params" : ace ? "ace" : pick ? "object" : "edit" };
    if (t.stage === "edit") {
      const cap = rowEdit ? this.caption(rowEdit) : "";
      const m = SEL.dlgRowEditCaption.exec(cap);
      const row = s.anchor ? nodeAt(parseContainer(this.sheets.get(s.sheet)?.root ?? document.body), s.anchor) : null;
      t.what = (m ? m[2] : row?.kind === "block" ? "event" : row?.kind)?.toLowerCase() ?? "event";
    }
    if (ace && !params) {
      const m = /'(.+)'/.exec(this.caption(ace));
      if (m) t.objectName = m[1];
    }
    if (params) {
      const m = /Parameters for (.+?): (.+)$/.exec(this.caption(params));
      if (m) {
        t.objectName = m[1];
        t.aceName = m[2];
      }
      t.params = [...params.querySelectorAll(SEL.paramControl)].map((p) => ((p as HTMLElement).innerText ?? "").trim().slice(0, 60)).slice(0, 8);
    }
    const key = JSON.stringify(t);
    if (key !== JSON.stringify(this.typing)) {
      this.typing = t;
      this.client.setPresence({ typing: t });
    }
  }

  // ------------------------------------------------------------------ overlays
  private flash(sheet: string, path: Path, color: string) {
    const st = this.sheets.get(sheet);
    const n = st && nodeAt(parseContainer(st.root), path);
    const rc = n && rowRect(n);
    if (!rc) return;
    const f = h("div", { className: "cc-flash" });
    f.style.cssText = `left:${rc.left}px;top:${rc.top}px;width:${rc.width}px;height:${rc.height}px`;
    f.style.setProperty("--c", color);
    this.ui.root.append(f);
    setTimeout(() => f.remove(), 900);
  }

  private renderLoop() {
    const draw = () => {
      try {
        this.draw();
      } catch (e) {
        log("draw error", e);
      }
      requestAnimationFrame(draw); // every frame: cursors are eased (Smoother)
    };
    requestAnimationFrame(draw);
  }

  /** Per sheet: the selections / locks / bubbles layer, reused until something it shows changes. */
  private staticLayers = new Map<string, { key: string; el: HTMLElement }>();
  private treeIds = new WeakMap<RowNode[], number>();
  private nextTreeId = 1;

  private draw() {
    if (!this.client.live) {
      if (this.overlay.childElementCount) this.overlay.replaceChildren();
      this.staticLayers.clear();
      return;
    }
    const members = [...this.client.members.values()];
    const keep: HTMLElement[] = [];
    for (const [name, st] of this.sheets) {
      if (!isVisible(st.root)) continue;
      const paneRect = (st.root.closest(SEL.eventSheetBody) ?? st.root).getBoundingClientRect();
      const rootRect = st.root.getBoundingClientRect(); // moves when the sheet scrolls
      const tree = st.tree;
      const local = (rc: DOMRect) => ({ x: rc.left - paneRect.left, y: rc.top - paneRect.top, w: rc.width, hh: rc.height });
      const mkLayer = () => {
        const layer = h("div", { className: "cc-layer" });
        layer.style.cssText = `left:${paneRect.left}px;top:${paneRect.top}px;width:${paneRect.width}px;height:${paneRect.height}px`;
        return layer;
      };
      // Rebuilding every highlight every frame was very slow on big sheets (one layout read per
      // selected row, 60× a second). Only rebuild when the sheet, its scroll/size, or what others
      // have selected / are editing / are dragging changes. Cursors still update every frame.
      if (!this.treeIds.has(tree)) this.treeIds.set(tree, this.nextTreeId++);
      const key = [
        this.treeIds.get(tree),
        paneRect.left, paneRect.top, paneRect.width, paneRect.height, rootRect.left, rootRect.top, rootRect.width,
        ...members.map((m) => `${m.sessionId}${m.user.color}${m.user.name}${JSON.stringify([m.presence.selEvents, m.presence.typing, m.presence.evDrag])}`),
      ].join("|");
      let cached = this.staticLayers.get(name);
      if (!cached || cached.key !== key) {
        const el = mkLayer();
        for (const m of members) this.drawMember(m, name, tree, el, local, paneRect);
        cached = { key, el };
        this.staticLayers.set(name, cached);
      }
      if (cached.el.childElementCount) keep.push(cached.el);
      const cursors = mkLayer();
      for (const m of members) this.drawCursor(m, name, tree, cursors, local);
      if (cursors.childElementCount) keep.push(cursors);
    }
    for (const k of [...this.staticLayers.keys()]) if (!this.sheets.has(k)) this.staticLayers.delete(k);
    this.overlay.replaceChildren(...keep);
  }

  /**
   * Share event rows the user is dragging to a new place: a trusted left-button press on a row,
   * then a move of a few pixels with the button held (Construct drags the selected rows).
   */
  private installDragWatch() {
    let press: { sheet: string; x: number; y: number } | null = null;
    let sent = false;
    const end = () => {
      press = null;
      if (sent) this.client.setPresence({ evDrag: null }, true);
      sent = false;
    };
    document.addEventListener("pointerdown", (e) => {
      if (!e.isTrusted || e.button !== 0 || !this.client.live) return;
      const doc = getActiveDoc();
      const st = doc?.kind === "eventsheet" ? this.sheets.get(doc.name) : undefined;
      const t = e.target as Element;
      if (!st || !doc || !st.root.contains(t) || !pathOfElement(st.tree, t)) return;
      press = { sheet: doc.name, x: e.clientX, y: e.clientY };
    }, true);
    document.addEventListener("pointermove", (e) => {
      if (!press || sent || !(e.buttons & 1) || Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6) return;
      const st = this.sheets.get(press.sheet);
      const paths = st ? selectedPaths(st.tree, st.root) : [];
      if (!paths.length) return;
      sent = true;
      this.client.setPresence({ evDrag: { sheet: press.sheet, paths } }, true);
    }, { capture: true, passive: true });
    for (const t of ["pointerup", "pointercancel"]) document.addEventListener(t, end, true);
    window.addEventListener("blur", end);
  }

  private drawMember(
    m: MemberState,
    sheet: string,
    tree: RowNode[],
    layer: HTMLElement,
    local: (rc: DOMRect) => { x: number; y: number; w: number; hh: number },
    pane: DOMRect,
  ) {
    const p = m.presence;
    const color = m.user.color;
    const tag = (text: string) => {
      const t = h("span", { className: "cc-seltag" }, text);
      t.style.setProperty("--c", color);
      t.style.setProperty("--tc", textOn(color));
      return t;
    };
    // rows being dragged to a new place
    if (p.evDrag?.sheet === sheet) {
      p.evDrag.paths.forEach((path, i) => {
        const n = nodeAt(tree, path);
        const rc = n && rowRect(n);
        if (!rc) return;
        const l = local(rc);
        const box = h("div", { className: "cc-evdrag" });
        box.style.cssText = `left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.hh}px`;
        box.style.setProperty("--c", color);
        if (i === 0) box.append(tag(`${m.user.name} is moving ${p.evDrag!.paths.length === 1 ? "this" : `${p.evDrag!.paths.length} rows`}`));
        layer.append(box);
      });
    }
    // selections
    if (p.selEvents?.sheet === sheet) {
      // Consecutive selected rows (same parent) become one box: only their first and last rows are
      // measured, and runs scrolled out of view are skipped.
      const runs: Path[][] = [];
      for (const path of p.selEvents.paths) {
        const last = runs[runs.length - 1];
        const prev = last?.[last.length - 1];
        const next = prev && prev.length === path.length && prev.slice(0, -1).every((v, k) => v === path[k]) && path[path.length - 1] === prev[prev.length - 1] + 1;
        if (next) last.push(path);
        else runs.push([path]);
      }
      let tagged = false;
      for (const run of runs) {
        const a = nodeAt(tree, run[0]);
        const b = run.length > 1 ? nodeAt(tree, run[run.length - 1]) : a;
        const ra = a && rowRect(a);
        const rb = b && (b === a ? ra : rowRect(b));
        if (!ra || !rb || rb.bottom < pane.top || ra.top > pane.bottom) continue;
        const l = local(ra);
        const box = h("div", { className: "cc-rowsel" });
        box.style.cssText = `left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${rb.bottom - ra.top}px`;
        box.style.setProperty("--c", color);
        if (!tagged) box.append(tag(run.length > 1 || runs.length > 1 ? `${m.user.name} (${p.selEvents.paths.length})` : m.user.name));
        tagged = true;
        layer.append(box);
      }
    }
    // typing bubble (WhatsApp style) below the anchor row
    if (p.typing?.sheet === sheet) {
      const t = p.typing;
      const n = t.anchor ? nodeAt(tree, t.anchor) : null;
      const rc = n ? rowRect(n) : null;
      const l = rc ? local(rc) : { x: 8, y: 4, w: 300, hh: 0 };
      const bubble = h("div", { className: "cc-typing" });
      bubble.style.setProperty("--c", color);
      bubble.style.left = `${l.x + 24}px`;
      bubble.style.top = `${l.y + l.hh + 2}px`;
      const verb =
        t.mode === "action" ? "is adding an action" : t.mode === "condition" ? "is adding a condition" : t.mode === "edit" ? "is editing" : "is adding";
      bubble.append(avatar(m.user.name, color));
      if (t.stage === "edit") {
        bubble.append(h("span", {}, `${m.user.name} is editing ${t.what ? `this ${t.what}` : "this row"}`));
      } else if (t.stage === "params" && t.aceName) {
        bubble.append(h("span", { className: "cc-preview" }, `${t.objectName ?? ""} ▸ ${t.aceName}${t.params?.length ? ` (${t.params.join(", ")})` : ""}`));
      } else {
        bubble.append(h("span", {}, `${m.user.name} ${verb}${t.objectName ? `: ${t.objectName}` : ""}`));
      }
      const dots = h("span", { className: "cc-dots-anim" }, h("i"), h("i"), h("i"));
      bubble.append(dots);
      if (n && rc) {
        // the row is locked for everyone else while this member's dialog edits it (D14)
        const lock = h("div", { className: "cc-rowlock" });
        lock.style.cssText = `left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.hh}px`;
        lock.style.setProperty("--c", color);
        layer.append(lock);
      }
      layer.append(bubble);
    }
  }

  private drawCursor(
    m: MemberState,
    sheet: string,
    tree: RowNode[],
    layer: HTMLElement,
    local: (rc: DOMRect) => { x: number; y: number; w: number; hh: number },
  ) {
    const p = m.presence;
    const color = m.user.color;
    const c = p.cursor;
    if (c && c.space === "eventsheet" && c.sheet === sheet) {
      const n = c.path ? nodeAt(tree, c.path) : null;
      const rc = n ? rowRect(n) : null;
      if (rc) {
        const l = local(rc);
        const s = this.smooth.step(`${m.sessionId}:${sheet}`, l.x + c.fx * l.w, l.y + c.fy * l.hh);
        layer.append(cursorEl(m.user.name, color, s.x, s.y, !!p.idle));
      }
    }
  }

  /** Host-side: send the whole sheet as canonical (drift repair). */
  async sendSheetReplace(sheet: string) {
    const r = this.sheetRoot(sheet);
    if (!r) return this.ui.toast(`Open "${sheet}" first to resync it.`);
    this.capturing = true;
    const saved = this.saveSelection(sheet);
    try {
      const tree = parseContainer(r.root);
      // One copy of the whole sheet (click the first row, shift-click the last) instead of one per
      // row: on big sheets per-row copying froze the editor for many seconds.
      let items: EventItems | null = null;
      if (tree.length) {
        synthKey(r.body, "Escape", "Escape", 27);
        synthClick(tree[0].target);
        if (tree.length > 1) synthClick(tree[tree.length - 1].target, { shiftKey: true });
        try {
          const j = JSON.parse(synthCopy(r.body) || "null");
          if (j?.["is-c3-clipboard-data"] && j.type === "events" && j.items.length === tree.length) items = j.items;
        } catch {
          /* fall back below */
        }
      } else items = [];
      if (!items) items = this.copyNodes(r.body, tree); // older behaviour if range selection didn't work
      if (items) this.client.submit({ k: "ev.sheetReplace", sheet, items });
      else this.ui.toast(`Couldn't read "${sheet}" to resync it.`, "#E5484D");
    } finally {
      this.restoreSelection(sheet, saved);
      this.capturing = false;
    }
  }

  // ------------------------------------------------------------------ drift detection
  /** True when this client has nothing in flight for the sheet, so its DOM reflects server seq `head`. */
  private isClean(sheet: string, st: SheetState): boolean {
    if (this.applying || this.capturing || this.flushing || this.queue.get(sheet)?.length) return false;
    if (this.client.pendingEventOps > 0 || this.anyDialogOpen() || performance.now() < this.quietUntil) return false;
    // an unprocessed local edit (observer debounce still pending) is not drift yet
    return !st.dirty;
  }

  private driftCheck() {
    if (this.myRowLock) this.client.acquireLock(this.myRowLock, 30_000); // keep the row lock alive
    const doc = getActiveDoc();
    const sheet = this.client.live && doc?.kind === "eventsheet" ? doc.name : null;
    const st = sheet ? this.sheets.get(sheet) : undefined;
    if (!sheet || !st || !isVisible(st.root)) {
      if (this.published) {
        this.published = null;
        this.client.setPresence({ sheetDigest: null });
      }
      this.setDrift(null);
      return;
    }
    if (this.isClean(sheet, st)) {
      const d: SheetDigest = { sheet, seq: this.client.head, rows: sheetDigestRows(st.tree) };
      if (JSON.stringify(d) !== JSON.stringify(this.published)) {
        this.published = d;
        this.client.setPresence({ sheetDigest: d });
      }
    }
    const mine = this.published;
    if (!mine || mine.sheet !== sheet) return this.setDrift(null);
    let other: MemberState | null = null;
    for (const m of this.client.members.values()) {
      const d = m.presence.sheetDigest;
      if (d && d.sheet === sheet && d.seq === mine.seq && !digestsMatch(mine, d)) {
        other = m;
        break;
      }
    }
    if (!other) return this.setDrift(null);
    const now = Date.now();
    if (!this.drift || this.drift.sheet !== sheet || this.drift.seq !== mine.seq || this.drift.with !== other.sessionId)
      this.drift = { sheet, seq: mine.seq, with: other.sessionId, since: now };
    const age = now - this.drift.since;
    if (age < 3000) return;
    const name = other.user.name;
    if (this.client.role === "host" && age >= 4000 && now - (this.lastAutoRepair.get(sheet) ?? 0) > 30_000) {
      // The host's copy is canonical (HANDOFF D12): repair automatically.
      this.lastAutoRepair.set(sheet, now);
      log("drift with", name, "on", sheet, "→ sending sheetReplace");
      this.ui.toast(`"${sheet}" had drifted from ${name}'s copy. Sent your version to everyone.`, "#FFC53D", 6000);
      this.ui.banner(`drift:${sheet}`, null);
      quiet(this.sendSheetReplace(sheet));
      return;
    }
    this.ui.banner(
      `drift:${sheet}`,
      this.client.role === "host"
        ? `"${sheet}" differs from ${name}'s copy.`
        : `"${sheet}" differs from ${name}'s copy. The host resyncs it automatically when they have it open, or:`,
      "#FFC53D",
      {
        label: "Send my copy to everyone",
        run: () => {
          this.ui.banner(`drift:${sheet}`, null);
          quiet(this.sendSheetReplace(sheet));
        },
      },
    );
  }

  // ------------------------------------------------------------------ row locks (D14)
  /** Member editing the row at `path` (or, with `orAncestor`, a row inside it), if not us. */
  private rowLockHolder(sheet: string, path: Path, orAncestor = false): MemberState | null {
    const covers = (anchor: Path) =>
      orAncestor ? path.length <= anchor.length && path.every((v, i) => v === anchor[i]) : sameRow(anchor, path);
    for (const m of this.client.members.values()) {
      const t = m.presence.typing;
      if (t?.sheet === sheet && t.anchor && covers(t.anchor)) return m;
    }
    // server locks cover the moment before presence arrives
    for (const [key, sid] of this.client.locks) {
      if (sid === this.client.sessionId || !key.startsWith(`ev:${sheet}:`)) continue;
      const anchor = key.slice(4 + sheet.length).split(".").filter(Boolean).map(Number);
      const m = this.client.members.get(sid);
      if (m && covers(anchor)) return m;
    }
    return null;
  }

  private releaseRowLock() {
    if (this.myRowLock) this.client.releaseLock(this.myRowLock);
    this.myRowLock = null;
  }

  /** Someone else got the row first: close our dialog. */
  private kickOutOfRow(holderSid: string) {
    this.myRowLock = null;
    this.dialogSession = null;
    for (const sel of [SEL.dlgParams, SEL.dlgPickAce, SEL.dlgPickObject]) {
      const d = document.querySelector(`${sel}[open]`);
      if (d && isShown(d)) closeDialog(d);
    }
    // group / variable / function / comment edit dialogs, and inline editing in the sheet
    for (const d of document.querySelectorAll("dialog[open]"))
      if (isShown(d) && (d.matches(SEL.dlgRowEdit) || SEL.dlgRowEditCaption.test(this.caption(d)))) closeDialog(d);
    const act = document.activeElement as HTMLElement | null;
    if (act?.closest(SEL.eventSheetRoot) && (act.isContentEditable || /^(INPUT|TEXTAREA)$/.test(act.tagName))) {
      act.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
      act.blur();
    }
    const m = this.client.members.get(holderSid);
    if (Date.now() - this.lastBlockToast < 2500) return;
    this.lastBlockToast = Date.now();
    this.ui.toast(`🔒 ${m?.user.name ?? "A collaborator"} is already editing that event. Try again when they're done.`, m?.user.color, 5000);
  }

  /** Block the user's own (trusted) input on rows other people are editing. */
  private installRowLockGuard() {
    const blocked = (m: MemberState) => {
      if (Date.now() - this.lastBlockToast > 2500) {
        this.lastBlockToast = Date.now();
        this.ui.toast(`🔒 ${m.user.name} is editing this event right now.`, m.user.color, 3000);
      }
    };
    const sheetAt = (target: Element) => {
      const pane = target.closest?.(SEL.eventSheetPane);
      const name = pane?.querySelector(SEL.paneCaptionText)?.textContent?.trim();
      const st = name ? this.sheets.get(name) : undefined;
      return name && st ? { name, st } : null;
    };
    const onPointer = (e: Event) => {
      if (!e.isTrusted || !this.client.live || !health.enabled("events")) return;
      const target = e.target as Element;
      const at = sheetAt(target);
      if (!at) return;
      const path = pathOfElement(at.st.tree, target);
      const m = path && this.rowLockHolder(at.name, path);
      if (!m) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "pointerdown" || e.type === "dblclick") blocked(m);
    };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "contextmenu"]) window.addEventListener(type, onPointer, true);
    // Remember which row a press landed on (runs after the guard, so blocked presses never count).
    document.addEventListener(
      "pointerdown",
      (e) => {
        const at = sheetAt(e.target as Element);
        const path = at && pathOfElement(at.st.tree, e.target as Element);
        this.lastPress = at && path ? { sheet: at.name, path, t: performance.now() } : null;
      },
      true,
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (!e.isTrusted || !this.client.live || !health.enabled("events")) return;
        const destructive = e.key === "Delete" || e.key === "Backspace" || ((e.ctrlKey || e.metaKey) && /^[xX]$/.test(e.key));
        if (!destructive) return;
        const doc = getActiveDoc();
        const st = doc?.kind === "eventsheet" ? this.sheets.get(doc.name) : undefined;
        if (!doc || !st) return;
        if ((e.target as Element).closest?.("input, textarea, [contenteditable]")) return;
        for (const p of selectedPaths(parseContainer(st.root))) {
          const m = this.rowLockHolder(doc.name, p, true);
          if (m) {
            e.preventDefault();
            e.stopImmediatePropagation();
            blocked(m);
            return;
          }
        }
      },
      true,
    );
  }

  private setDrift(d: null) {
    if (this.drift) this.ui.banner(`drift:${this.drift.sheet}`, null);
    this.drift = d;
  }

  // ------------------------------------------------------------------ preview hook
  /** Capture any not-yet-shared local edits right now (called before Preview). */
  flushLocal() {
    for (const name of this.sheets.keys()) this.onMutation(name);
  }

  /** A different project was opened (project sharing): forget queued changes and tracked sheets. */
  resetProject() {
    for (const [sheet] of this.queue) this.ui.banner(`q:${sheet}`, null);
    this.queue.clear();
    for (const st of this.sheets.values()) st.observer.disconnect();
    this.sheets.clear();
  }

  /** Sheets with collaborator changes that haven't been applied here yet. */
  queuedSheets(): { sheet: string; count: number }[] {
    return [...this.queue].filter(([, q]) => q.length).map(([sheet, q]) => ({ sheet, count: q.length }));
  }
}

export function cursorEl(name: string, color: string, x: number, y: number, idle: boolean): HTMLElement {
  if (!/^#[0-9a-f]{6}$/i.test(color)) color = "#888888"; // only validated hex reaches innerHTML
  const el = h("div", { className: `cc-cursor${idle ? " idle" : ""}` });
  el.style.transform = `translate(${x}px, ${y}px)`;
  el.innerHTML = `<svg width="16" height="20" viewBox="0 0 16 20"><path d="M1 1 L1 16 L5 12 L8 19 L11 18 L8 11 L14 11 Z" fill="${color}" stroke="${textOn(color)}" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
  const tg = h("span", { className: "cc-tag" }, name);
  tg.style.setProperty("--c", color);
  tg.style.setProperty("--tc", textOn(color));
  el.append(tg);
  return el;
}

function rowLockKey(sheet: string, path: Path): string {
  return `ev:${sheet}:${path.join(".")}`;
}

function sameRow(a: Path, b: Path): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Close a Construct dialog: Escape first, then its Cancel/Close button if it's still shown. */
function closeDialog(d: Element) {
  synthKey(d, "Escape", "Escape", 27);
  if (!isShown(d)) return;
  const btn = [...d.querySelectorAll("button, ui-button")].find((b) => /^(cancel|close)$/i.test((b.textContent ?? "").trim()));
  if (btn) (btn as HTMLElement).click();
  else (d as HTMLDialogElement).close?.();
}
