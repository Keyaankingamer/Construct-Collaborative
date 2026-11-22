// Object settings lock (owner request, D26): while someone edits an object's settings (the
// properties bar, or its Instance variables / Behaviors / Effects dialogs), everyone else who has
// that object type selected gets the properties bar locked in that person's colour. Layout moves
// stay free: only the settings are locked. A room lock (`props:<type>`) settles simultaneous starts.
import type { MemberState } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import { SEL } from "../selectors.js";
import { drivingEditor, every, h, isShown } from "../dom.js";
import { health } from "../health.js";

/** How long after the last interaction the lock is kept (typing pauses, menus opening). */
const LINGER = 1500;
const DIALOG_CAPTION = /instance variables|behaviors|behaviours|effects|add behavior|add effect|instance variable/i;

/** What the properties bar shows: an object type (and instance), else null (layout, layer, project…).
 *  A family selected in the Project Bar shows "Family properties" (verified r506.4): then
 *  `objectType` is the family's name, `family` is set, `uid` is left out (selecting the family
 *  again shows it) and `shownUid` is the family's instance whose values the bar shows and edits. */
export interface PropsSubject { objectType: string; uid?: number; family?: boolean; shownUid?: number }
export function propsSubject(): PropsSubject | null {
  const bar = document.querySelector(SEL.propertiesBar);
  if (!bar) return null;
  let head: "type" | "family" | null = null;
  let objectType: string | null = null;
  let family = false;
  let uid: number | undefined;
  for (const row of bar.querySelectorAll(SEL.propRow)) {
    const name = row.querySelector(SEL.propName)?.textContent?.trim() ?? "";
    if (row.classList.contains("propertyGroup")) {
      // section headers carry their title as plain text, not in ui-propname (verified r506.4)
      const title = (name || (row.textContent ?? "")).trim().toLowerCase();
      head = title === "object type properties" ? "type" : title === "family properties" ? "family" : null;
      continue;
    }
    const value = row.querySelector(SEL.propValue);
    const text = ((value?.querySelector("input") as HTMLInputElement | null)?.value ?? value?.textContent ?? "").trim();
    if (head && name === "Name" && !objectType) {
      objectType = text || null;
      family = head === "family";
    }
    if (name === "UID") {
      const n = parseInt(text, 10);
      if (Number.isFinite(n)) uid = n;
    }
  }
  if (!objectType) return null;
  return family ? { objectType, family, shownUid: uid } : { objectType, uid };
}

/** A settings dialog's caption names its object type ("Hero behaviors") or a family ("Actors family
 *  behaviors", verified r506.4). Given the caption without its kind suffix, the name. */
export function captionSubject(stripped: string): string {
  const s = propsSubject();
  return s?.family && stripped === `${s.objectType} family` ? s.objectType : stripped;
}

/** Focus is in one of the properties bar's editable controls. A link or button left focused after
 * a click doesn't count: that kept the lock forever after the user had finished. */
function editingControl(): boolean {
  const a = document.activeElement;
  return !!a?.closest?.(SEL.propertiesBar) && (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ||
    a instanceof HTMLSelectElement || (a as HTMLElement).isContentEditable);
}

export class PropsLock {
  private lastTouch = 0;
  private mine: string | null = null; // object type I'm editing (lock held)
  private cover: HTMLElement | null = null;
  private lastToast = 0;
  private lastAcquire = 0;
  private sentKey = "";

  constructor(
    private client: CollabClient,
    private ui: UI,
  ) {
    let soon = false;
    const touch = (e: Event) => {
      const t = e.target as Element | null;
      if (!e.isTrusted || !t?.closest?.(SEL.propertiesBar) || this.lockedFor()) return;
      this.lastTouch = performance.now();
      // D62: take the lock on the next frame (was up to 250 ms later), so two people starting to
      // edit the same object's properties at once find out sooner.
      if (soon) return;
      soon = true;
      requestAnimationFrame(() => {
        soon = false;
        this.tick();
      });
    };
    for (const type of ["pointerdown", "keydown", "input", "change", "focusin"]) document.addEventListener(type, touch, true);
    this.installGuard();
    client.on("lock", (key, holder) => {
      // someone else got the lock first: stop editing
      if (key === lockKey(this.mine ?? "") && holder && holder !== client.sessionId) this.bumped(holder);
    });
    every(250, () => this.tick());
  }

  /** A settings dialog (instance variables, behaviors, effects…) is open. */
  private dialogOpen(): boolean {
    for (const d of document.querySelectorAll("dialog[open]")) {
      if (!isShown(d)) continue;
      const cap = (d.querySelector(SEL.dlgCaption)?.textContent ?? "").trim();
      if (DIALOG_CAPTION.test(cap)) return true;
    }
    return false;
  }

  private tick() {
    if (drivingEditor.active) return; // our own replay of someone else's edit, not the user
    if (!this.client.live || !health.enabled("layout")) return this.release();
    const subject = propsSubject();
    const active =
      !!subject &&
      (performance.now() - this.lastTouch < LINGER || this.dialogOpen() || editingControl());
    if (active && subject) {
      if (this.mine !== subject.objectType) {
        this.release();
        const other = this.holder(subject.objectType);
        if (other) return this.bumped(other.sessionId);
        this.mine = subject.objectType;
        this.client.acquireLock(lockKey(this.mine), 20_000);
        this.lastAcquire = performance.now();
      } else if (performance.now() - this.lastAcquire > 5000) {
        this.client.acquireLock(lockKey(this.mine), 20_000); // keep it alive
        this.lastAcquire = performance.now();
      }
      const key = `${subject.objectType}#${subject.uid ?? ""}`;
      if (key !== this.sentKey) {
        this.sentKey = key;
        this.client.setPresence({ editingProps: { objectType: subject.objectType, uid: subject.uid ?? null } });
      }
    } else this.release();
    this.renderCover(subject);
  }

  private release() {
    if (!this.mine) return;
    this.client.releaseLock(lockKey(this.mine));
    this.mine = null;
    this.sentKey = "";
    this.client.setPresence({ editingProps: null });
  }

  /** Someone else is editing this object type's settings. */
  private holder(objectType: string): MemberState | null {
    const lockHolder = this.client.locks.get(lockKey(objectType));
    for (const m of this.client.members.values()) {
      if (m.sessionId === lockHolder || m.presence.editingProps?.objectType === objectType) return m;
    }
    return null;
  }

  private lockedFor(): MemberState | null {
    const s = propsSubject();
    return s ? this.holder(s.objectType) : null;
  }

  private bumped(holderSid: string) {
    this.mine = null;
    this.sentKey = "";
    this.client.setPresence({ editingProps: null });
    (document.activeElement as HTMLElement | null)?.closest?.(SEL.propertiesBar) && (document.activeElement as HTMLElement).blur();
    const m = this.client.members.get(holderSid);
    if (performance.now() - this.lastToast > 2500) {
      this.lastToast = performance.now();
      this.ui.toast(`🔒 ${m?.user.name ?? "A collaborator"} is editing these settings. Try again when they're done.`, m?.user.color, 5000);
    }
  }

  private renderCover(subject: { objectType: string } | null) {
    const m = subject ? this.holder(subject.objectType) : null;
    const bar = document.querySelector(SEL.propertiesBar);
    if (!m || !bar || !isShown(bar)) {
      this.cover?.remove();
      this.cover = null;
      return;
    }
    const r = bar.getBoundingClientRect();
    if (!this.cover) {
      this.cover = h("div", { className: "cc-propslock" }, h("span", { className: "cc-seltag" }));
      this.ui.root.append(this.cover);
    }
    this.cover.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    this.cover.style.setProperty("--c", m.user.color);
    const tag = this.cover.firstChild as HTMLElement;
    tag.textContent = `🔒 ${m.user.name} is editing ${subject!.objectType}'s settings`;
  }

  /** Block the user's own input into a locked properties bar. */
  private installGuard() {
    const block = (e: Event) => {
      if (!e.isTrusted || !(e.target as Element | null)?.closest?.(SEL.propertiesBar)) return;
      const m = this.lockedFor();
      if (!m) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === "pointerdown" || e.type === "keydown") this.bumped(m.sessionId);
    };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "keydown", "keypress", "input", "wheel"])
      window.addEventListener(type, block, { capture: true, passive: false });
    document.addEventListener(
      "focusin",
      (e) => {
        if (e.isTrusted && (e.target as Element)?.closest?.(SEL.propertiesBar) && this.lockedFor()) (e.target as HTMLElement).blur();
      },
      true,
    );
  }
}

function lockKey(objectType: string): string {
  return `props:${objectType}`;
}
