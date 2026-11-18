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
import { SEL } from "../selectors.js";
import { getActiveDoc, openDoc } from "../editor.js";
import { log, quiet, sleep, synthClick, uuid } from "../dom.js";

const ACK_TIMEOUT = 4000;
const OWN_TIMEOUT = 3000;
const APPLY_TIMEOUT = 6000;

export class PreviewSync {
  private busy = false;
  private replaying = false;
  private answered = new Set<string>();

  constructor(
    private client: CollabClient,
    private ui: UI,
    private events: EventSheetSync,
    private layout: LayoutSync,
  ) {
    this.installIntercept();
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
    if (!this.client.live) return false;
    return this.client.members.size > 0 || this.events.queuedSheets().length > 0 || this.layout.pendingLayouts().length > 0;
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
    // The toolbar Preview/Debug buttons: hold the whole click sequence, replay it after syncing.
    let held: Element | null = null;
    const onPointer = (e: Event) => {
      if (!e.isTrusted || this.replaying) return;
      const ctl = (e.target as Element | null)?.closest?.(SEL.previewControl);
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
        quiet(this.run(() => this.replay(() => synthClick(ctl))));
      }
    };
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) window.addEventListener(t, onPointer, true);
  }

  private async replay(fire: () => void) {
    this.replaying = true;
    try {
      fire();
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
      if (!(await this.until(() => this.client.pendingEventOps === 0, OWN_TIMEOUT))) problems.push("your last change is still on its way");
      // 3. everyone else's
      const others = [...this.client.members.values()];
      if (others.length) {
        const id = uuid();
        this.client.setPresence({ syncReq: id }, true);
        const ok = await this.until(() => [...this.client.members.values()].every((m) => m.presence.syncAck === id || !others.some((o) => o.sessionId === m.sessionId)), ACK_TIMEOUT);
        this.client.setPresence({ syncReq: null });
        if (!ok) {
          const late = [...this.client.members.values()].filter((m) => m.presence.syncAck !== id).map((m) => m.user.name);
          if (late.length) problems.push(`${late.join(", ")} didn't answer`);
        }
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
        if (!done) problems.push(`new objects on "${name}" couldn't be created`);
      }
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
    await startPreview();
  }

  /** Another collaborator is about to preview: push our unsent changes, then say we're done. */
  private async answer(id: string) {
    this.events.flushLocal();
    this.layout.flushLocal();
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

function block(e: Event) {
  e.preventDefault();
  e.stopImmediatePropagation();
}
