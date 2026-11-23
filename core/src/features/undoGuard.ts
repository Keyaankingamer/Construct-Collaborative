// Undo after a collaborator's change (owner round 14, D79). Construct's undo history is its own and
// linear: a collaborator's change applied here sits on top of it, so Ctrl+Z (Cmd+Z) would revert
// *their* change, and that revert would then be shared with everyone. When the newest change here
// came from someone else, the first press only explains; pressing again within a few seconds
// undoes as usual (Construct's history can't be reordered from outside).
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import { IS_MAC } from "../dom.js";

/** Op kinds that change the project (not presence, selections, cursors or notices). */
const EDIT = /^(ev\.|inst\.(?!snapshot)|extras\.|props\.|type\.|item\.|img\.|file\.|layout\.)/;
const AGAIN_MS = 4000;

// Registered when the core loads (an initialization script, before Construct's own scripts), so this
// capture listener runs before Construct's shortcut handling and can hold the first press back.
let handler: ((e: KeyboardEvent) => void) | null = null;
if (typeof window !== "undefined") window.addEventListener("keydown", (e) => handler?.(e), true);

export class UndoGuard {
  private lastMine = 0;
  private lastTheirs = 0;
  private theirsBy = "";
  private warnedAt = 0;

  constructor(client: CollabClient, private ui: UI) {
    const submit = client.submit.bind(client);
    client.submit = ((op) => {
      if (EDIT.test(op.k)) this.lastMine = performance.now();
      return submit(op);
    }) as typeof client.submit;
    client.on("op", (op, sid) => {
      if (sid === client.sessionId || !EDIT.test(op.k)) return;
      this.lastTheirs = performance.now();
      this.theirsBy = client.memberName(sid);
    });
    handler = (e) => this.onKey(e);
  }

  private onKey(e: KeyboardEvent) {
    if (!e.isTrusted || e.key.toLowerCase() !== "z" || e.shiftKey || e.altKey || !(IS_MAC ? e.metaKey : e.ctrlKey)) return;
    const a = document.activeElement as HTMLElement | null;
    // typing: the text box's own undo
    if (a && (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a.isContentEditable)) return;
    if (this.lastTheirs <= this.lastMine) return; // the newest change is mine: undo as usual
    const now = performance.now();
    if (now - this.warnedAt < AGAIN_MS) return; // pressed again: go ahead
    this.warnedAt = now;
    e.preventDefault();
    e.stopImmediatePropagation();
    const key = IS_MAC ? "Cmd+Z" : "Ctrl+Z";
    this.ui.toast(`The last change here was ${this.theirsBy}'s: undo would revert it for everyone. Press ${key} again to undo anyway.`, "#FFC53D", AGAIN_MS);
  }
}
