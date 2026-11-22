// Sync-before-preview (owner request 2026-11-18): when someone in a room starts a Preview, make
// sure their project contains everyone's latest changes first.
//
//   1. Hold the preview (block the trusted F5 / toolbar click before Construct sees it).
//   2. Push our own unsent changes (event sheet diff, layout poll) and wait until the host has them.
//   3. Ask everyone else (presence.syncReq) to push theirs; each answers with presence.syncAck once
//      the host has acknowledged their changes. The host relays ops before that presence on the
//      same ordered connection, so when every ack is in, all their changes have reached us.
//   4. Apply everything waiting here: open each event sheet / layout with queued changes (Construct
//      only lets us edit what's open), let the sync engine apply them, then go back to the tab we
//      were on, so "Preview layout" previews the same layout.
//   5. Replay the preview (synthetic F5 or toolbar click).
// Each step has a time limit; a collaborator who doesn't answer can't block the preview for long.
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { EventSheetSync } from "./eventsheet.js";
import type { LayoutSync } from "./layout.js";
import type { PropsReplay } from "./propsReplay.js";
import { SEL } from "../selectors.js";
import { clickMenuPath, getActiveDoc, openDoc } from "../editor.js";
import { log, quiet, sleep, synthClick, uuid } from "../dom.js";

// Others answer after sending their own unsent edits (up to OWN_TIMEOUT + a tilemap export), so
// wait longer than that; we continue as soon as everyone has answered.
const ACK_TIMEOUT = 6000;
const OWN_TIMEOUT = 2500;
const APPLY_TIMEOUT = 6000;
/** If no preview window opened this long after replaying, say so and let the next try through.
 *  Long: a big project can take seconds to prepare before Construct opens the window. */
const PREVIEW_CHECK = 12_000;

export class PreviewSync {
  private busy = false;
  private replaying = false;
  private answered = new Set<string>();
  /** after a sync, previews pass straight through for a moment (e.g. if the replay didn't start one) */
  private bypassUntil = 0;
  private lastWindowOpen = 0;
  /** windows Construct opened (previews); a preview into one still open doesn't call window.open */
  private opened: WeakRef<Window>[] = [];

  constructor(
    private client: CollabClient,
    private ui: UI,
    private events: EventSheetSync,
    private layout: LayoutSync,
    private props: PropsReplay,
  ) {
    this.installIntercept();
    // Construct opens previews with window.open: note when that happens (to detect a failed replay).
    const open = window.open;
    window.open = function (this: Window, ...args: Parameters<typeof window.open>) {
      self.lastWindowOpen = performance.now();
      const w = open.apply(this, args);
      if (w) self.opened = [...self.opened.filter((r) => r.deref() && !r.deref()!.closed), new WeakRef(w)].slice(-8);
      return w;
    } as typeof window.open;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    // Answer other people's sync requests.
    client.on("presence", (sid, patch) => {
      const id = patch.syncReq;
      if (!id || sid === client.sessionId || this.answered.has(id)) return;
      this.answered.add(id);
      quiet(this.answer(id));
    });
  }

  /** Is there anything to sync? (alone in the room with nothing queued → preview straight away) */
  private needed(): boolean {
    if (!this.client.live || performance.now() < this.bypassUntil) return false;
    return this.client.members.size > 0 || this.events.queuedSheets().length > 0 || this.layout.pendingLayouts().length > 0 || this.props.pending > 0;
  }

  private installIntercept() {
    const isPreviewKey = (e: KeyboardEvent) => e.key === "F5";
    window.addEventListener(
      "keydown",
      (e) => {
        if (!isPreviewKey(e) || !e.isTrusted || this.replaying) return;
        if (this.busy) return block(e); // already syncing: swallow repeats
        if (!this.needed()) return;
        block(e);
        const init: KeyboardEventInit = { key: e.key, code: e.code, keyCode: e.keyCode, which: e.which, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true };
        const target = (e.target as Element | null) ?? document.body;
        quiet(this.run(() => this.replay(() => {
          target.dispatchEvent(new KeyboardEvent("keydown", init));
          target.dispatchEvent(new KeyboardEvent("keyup", init));
        })));
      },
      true,
    );
    // The toolbar Preview/Debug buttons and the Preview / Remote preview / Debug menu items: hold
    // the whole click sequence, replay it after syncing.
    let held: Element | null = null;
    const onPointer = (e: Event) => {
      if (!e.isTrusted || this.replaying) return;
      const ctl = previewTarget(e.target as Element | null);
      if (!ctl) return;
      if (this.busy) return block(e);
      if (e.type === "pointerdown" || e.type === "mousedown") {
        if (!this.needed()) return;
        held = ctl;
        return block(e);
      }
      if (held !== ctl) return;
      block(e);
      if (e.type === "click") {
        held = null;
        const label = menuLabel(ctl);
        quiet(this.run(() => this.replay(() => (label === null ? synthClick(ctl) : this.replayMenu(ctl, label)))));
      }
    };
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) window.addEventListener(t, onPointer, true);
  }

  /** Click the held menu item again, reopening Menu → Project if syncing closed the menu. */
  private async replayMenu(item: Element, label: string) {
    if (item.isConnected && (item as HTMLElement).offsetParent !== null) return synthClick(item);
    // The menu closed while syncing (Construct removes closed menus). The toolbar dropdown's
    // "Preview layout" is the toolbar button; the main menu's items are under Project.
    const toolbar = /^preview layout$/i.test(label) ? document.querySelector(SEL.previewControl) : null;
    if (toolbar) return synthClick(toolbar);
    if (await clickMenuPath(["Project", label])) return;
    this.bypassUntil = performance.now() + 20_000;
    this.ui.toast(`Everyone's changes are in. Choose ${label} again to start it.`, undefined, 8000);
  }

  private async replay(fire: () => void | Promise<void>) {
    this.replaying = true;
    try {
      await fire();
    } finally {
      this.replaying = false;
    }
  }

  private async run(startPreview: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    const t0 = performance.now();
    this.ui.banner("presync", "Syncing everyone's changes before the preview…", "#0090FF");
    const problems: string[] = [];
    try {
      const back = getActiveDoc();
      // 2. our own changes
      this.events.flushLocal();
      this.layout.flushLocal();
      await Promise.race([this.props.flushLocal(), sleep(OWN_TIMEOUT)]);
      if (!(await this.until(() => this.client.pendingEventOps === 0, OWN_TIMEOUT))) problems.push("your last change is still on its way");
      // 3. everyone else's
      // Only members whose app answers sync requests (older versions don't; don't wait for them).
      const others = [...this.client.members.values()].filter((m) => m.client.caps.includes("presync"));
      if (others.length) {
        const id = uuid();
        this.client.setPresence({ syncReq: id }, true);
        const waiting = () => others.filter((o) => this.client.members.has(o.sessionId) && this.client.members.get(o.sessionId)!.presence.syncAck !== id);
        const ok = await this.until(() => waiting().length === 0, ACK_TIMEOUT);
        this.client.setPresence({ syncReq: null });
        if (!ok) problems.push(`${waiting().map((m) => m.user.name).join(", ")} didn't answer`);
      }
      // 4. apply what's waiting here
      const deadline = performance.now() + APPLY_TIMEOUT;
      for (const { sheet } of this.events.queuedSheets()) {
        openDoc({ kind: "eventsheet", name: sheet });
        const done = await this.until(() => !this.events.queuedSheets().some((q) => q.sheet === sheet), Math.max(500, deadline - performance.now()));
        if (!done) problems.push(`changes to "${sheet}" couldn't be applied`);
      }
      for (const name of this.layout.pendingLayouts()) {
        openDoc({ kind: "layout", name });
        const done = await this.until(() => !this.layout.pendingLayouts().includes(name), Math.max(500, deadline - performance.now()));
        if (!done) problems.push(`layout changes on "${name}" couldn't be applied`);
      }
      // Follow the head of the settings queue, rather than waiting for *all* edits on a layout:
      // A -> B -> A must visit B before the final A edit can finish.
      while (this.props.pending && !this.props.blocked && performance.now() < deadline) {
        const name = this.props.nextLayout();
        const doc = getActiveDoc();
        if (name && (doc?.kind !== "layout" || doc.name !== name)) openDoc({ kind: "layout", name });
        await sleep(50);
      }
      if (this.props.pending) problems.push("object settings are still waiting to be applied");
      if (this.props.failedCount) problems.push("some object settings couldn't be applied (see the banner)");
      if (back) {
        const now = getActiveDoc();
        if (!now || now.kind !== back.kind || now.name !== back.name) {
          openDoc(back);
          await this.until(() => {
            const d = getActiveDoc();
            return !!d && d.kind === back.kind && d.name === back.name;
          }, 2000);
          await sleep(150);
        }
      }
    } finally {
      this.ui.banner("presync", null);
      log(`sync before preview took ${Math.round(performance.now() - t0)} ms`, problems);
      if (problems.length) this.ui.toast(`Previewing, but not fully synced: ${problems.join("; ")}.`, "#FFC53D", 7000);
      this.busy = false;
    }
    const before = this.lastWindowOpen;
    await startPreview();
    // If Construct didn't open a preview, don't leave the user stuck: say so and let the next
    // press go straight through (everything is synced by now anyway).
    // A new window, or a preview window that's still open (Construct reloads it instead of opening
    // another: owner report, the warning appeared although the preview had started).
    const started = () => this.lastWindowOpen !== before || this.opened.some((r) => r.deref() && !r.deref()!.closed);
    quiet((async () => {
      if (await this.until(started, PREVIEW_CHECK)) return;
      this.bypassUntil = performance.now() + 20_000;
      this.ui.toast("Everyone's changes are in, but the preview didn't start. Press F5 (or Preview) again.", "#FFC53D", 8000);
    })());
  }

  /** Another collaborator is about to preview: push our unsent changes, then say we're done. */
  private async answer(id: string) {
    this.events.flushLocal();
    this.layout.flushLocal();
    await Promise.race([this.props.flushLocal(), sleep(OWN_TIMEOUT)]);
    await this.until(() => this.client.pendingEventOps === 0, OWN_TIMEOUT);
    this.client.setPresence({ syncAck: id }, true);
  }

  private async until(cond: () => boolean, ms: number): Promise<boolean> {
    const end = performance.now() + ms;
    while (!cond()) {
      if (performance.now() > end) return false;
      await sleep(50);
    }
    return true;
  }
}

const PREVIEW_ITEM = /^(preview|remote preview|debug)\b/i;

/** The preview control (toolbar button or menu item) an event landed on, if any. */
function previewTarget(t: Element | null): Element | null {
  if (!t?.closest) return null;
  const item = t.closest(SEL.menuItem);
  if (item) return menuLabel(item) !== null ? item : null;
  return t.closest(SEL.previewControl);
}

/** For a Preview / Remote preview / Debug menu item: its label; otherwise null. */
function menuLabel(el: Element): string | null {
  if (!el.matches(SEL.menuItem)) return null;
  const text = el.querySelector(SEL.menuItemText)?.textContent?.trim() ?? "";
  return PREVIEW_ITEM.test(text) ? text : null;
}

function block(e: Event) {
  e.preventDefault();
  e.stopImmediatePropagation();
}
