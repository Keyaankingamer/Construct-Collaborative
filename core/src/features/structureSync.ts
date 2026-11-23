// Live project structure (owner round 14, D75/D76): layouts, event sheets, timelines and flowcharts
// added, renamed or deleted by anyone reach everyone, through the Project Bar's own Copy / Paste /
// Rename / Delete (projectItems.ts); timeline and flowchart contents are set in place
// (itemModels.ts). Before this only the host's structure travelled, as a whole new project copy.
import type { ItemOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import { SEL } from "../selectors.js";
import { drivingEditor, every, isShown, log, quiet, sleep } from "../dom.js";
import { getSdk } from "../sdk.js";
import { projectKey } from "../editor.js";
import { ReplayQueue } from "./replayQueue.js";
import { ITEM_KINDS, copyItem, deleteItem, findItem, itemNames, pasteItem, renameItem, type ItemKind } from "./projectItems.js";
import { contentOf, load, models, save, VIEW_KEYS, type ContentKind } from "./itemModels.js";

const CONTENT_KINDS: ContentKind[] = ["timeline", "flowchart"];
const key = (kind: string, name: string) => `${kind}\u0000${name}`;

export class StructureSync {
  private queue = new ReplayQueue<{ op: ItemOp; who: string }>(4, 800);
  private running = false;
  private lastInput = 0;
  /** Contents as last shared or applied, per timeline / flowchart (stable JSON). */
  private contents = new Map<string, string>();
  private candidates = new Map<string, string>();
  private project: string | null = null;
  /** Content changes for flowcharts open here: applied once their tab is closed. */
  private parked = new Map<string, { op: Extract<ItemOp, { k: "item.content" }>; who: string }>();
  /** After a replay changed the Project Bar: StructureWatch takes the new state as its baseline. */
  onApplied: () => void = () => {};

  constructor(private client: CollabClient, private ui: UI) {
    for (const t of ["pointerdown", "keydown", "pointerup"]) document.addEventListener(t, (e) => {
      if (e.isTrusted) this.lastInput = performance.now();
    }, { capture: true, passive: true });
    client.on("op", (op, sid) => {
      if (sid === client.sessionId || !op.k.startsWith("item.")) return;
      const who = client.memberName(sid);
      const o = op as ItemOp;
      if (o.k === "item.content") {
        // only the newest version of an item's contents matters
        const i = this.queue.items.findIndex((x) => x.op.k === "item.content" && x.op.kind === o.kind && x.op.name === o.name);
        if (i > 0 || (i === 0 && !this.running)) this.queue.items.splice(i, 1);
      }
      this.queue.push({ op: o, who });
      quiet(this.flush());
    });
    every(200, () => quiet(this.flush()));
    every(1000, () => this.pollContents());
  }

  /** Everyone here can sync structure live (else the host's project copy carries it, D23). */
  live(): boolean {
    return !!getSdk() && [...this.client.members.values()].every((m) => m.client.caps.includes("structure"));
  }

  // ------------------------------------------------------------------ sender
  /** StructureWatch found a stable change made by the local user. Returns what it couldn't send. */
  async sendChanges(added: { kind: string; name: string }[], removed: { kind: string; name: string }[]): Promise<void> {
    const items = (xs: { kind: string; name: string }[]) => xs.filter((x) => (ITEM_KINDS as string[]).includes(x.kind));
    const add = items(added), del = items(removed);
    for (const kind of ITEM_KINDS) {
      const a = add.filter((x) => x.kind === kind), d = del.filter((x) => x.kind === kind);
      // one gone and one new of the same kind in one step: a rename
      if (a.length === 1 && d.length === 1) {
        log("item.rename", kind, d[0].name, "→", a[0].name);
        this.client.submit({ k: "item.rename", kind, from: d[0].name, to: a[0].name });
        this.renameContent(kind, d[0].name, a[0].name);
        continue;
      }
      for (const x of d) {
        log("item.delete", kind, x.name);
        this.client.submit({ k: "item.delete", kind, name: x.name });
        this.contents.delete(key(kind, x.name));
      }
      for (const x of a) {
        const data = await copyItem(kind, x.name);
        if (!data) {
          console.warn("[CC] couldn't copy new", kind, x.name);
          this.client.submit({ k: "struct.notice", what: `added ${kind} "${x.name}"` });
          continue;
        }
        log("item.add", kind, x.name, data.length);
        this.client.submit({ k: "item.add", kind, name: x.name, data });
        this.noteContent(kind, x.name);
      }
    }
  }

  private renameContent(kind: string, from: string, to: string) {
    const c = this.contents.get(key(kind, from));
    this.contents.delete(key(kind, from));
    if (c !== undefined) this.contents.set(key(kind, to), c.replace(JSON.stringify(from), JSON.stringify(to)));
  }

  /** Record an item's current contents as known (nothing to send). */
  private noteContent(kind: string, name: string) {
    if (!(CONTENT_KINDS as string[]).includes(kind)) return;
    const m = models(kind as ContentKind).find((x) => x.name === name);
    const j = m && save(m.model, kind as ContentKind);
    if (j) this.contents.set(key(kind, name), JSON.stringify(contentOf(j, kind as ContentKind)));
  }

  /** Timelines and flowcharts the local user changed: send their contents (stable for two polls). */
  private pollContents() {
    if (!this.client.live || !this.live() || this.running) return;
    const pk = projectKey();
    if (pk !== this.project) {
      this.project = pk;
      this.contents.clear();
      this.candidates.clear();
    }
    const recent = performance.now() - this.lastInput < 15_000;
    for (const kind of CONTENT_KINDS) {
      for (const { name, model } of models(kind)) {
        const j = save(model, kind);
        if (!j) continue;
        const c = JSON.stringify(contentOf(j, kind));
        const k = key(kind, name);
        const known = this.contents.get(k);
        if (known === undefined || !recent) {
          this.contents.set(k, c); // first sight, or changed without the user (a load): baseline
          this.candidates.delete(k);
          continue;
        }
        if (known === c) {
          this.candidates.delete(k);
          continue;
        }
        if (this.candidates.get(k) !== c) {
          this.candidates.set(k, c);
          continue;
        }
        this.candidates.delete(k);
        this.contents.set(k, c);
        log("item.content", kind, name, c.length);
        this.client.submit({ k: "item.content", kind, name, json: JSON.parse(c) });
      }
    }
  }

  // ------------------------------------------------------------------ receiver
  private busy(): boolean {
    if (performance.now() - this.lastInput < 400) return true;
    if (document.activeElement?.matches?.(SEL.treeEditInput)) return true;
    for (const d of document.querySelectorAll(SEL.openDialogs)) if (isShown(d)) return true;
    return false;
  }

  private async flush() {
    this.applyParked();
    if (this.running || !this.client.live || !this.queue.items.length || this.busy()) return;
    this.running = true;
    drivingEditor.active = true;
    try {
      await this.queue.drain(async ({ op, who }) => {
        if (this.busy()) return "wait";
        const ok = await this.apply(op, who);
        if (ok === "wait") return "wait";
        if (!ok) console.warn("[CC] structure change did not apply", op);
        return ok ? "applied" : "failed";
      });
    } finally {
      this.running = false;
      drivingEditor.active = false;
      this.onApplied();
      this.renderFailed();
    }
  }

  private renderFailed() {
    const f = this.queue.failed;
    this.ui.banner("struct-failed", f.length ? `${f[0].who}'s change to the project's ${label(f[0].op.kind)} "${"name" in f[0].op ? f[0].op.name : f[0].op.from}" couldn't be applied here${f.length > 1 ? ` (and ${f.length - 1} more)` : ""}.` : null, "#FFC53D",
      f.length ? { label: "Retry", run: () => { this.queue.retry(); quiet(this.flush()); } } : undefined);
  }

  private async apply(op: ItemOp, who: string): Promise<boolean | "wait"> {
    const kind = op.kind as ItemKind;
    if (op.k === "item.add") {
      if (findItem(kind, op.name)) return true; // already here (e.g. both made it)
      const before = new Set(itemNames(kind));
      const made = await pasteItem(kind, op.data, before);
      if (!made) return false;
      if (made !== op.name && !(await renameItem(kind, made, op.name))) return false;
      this.noteContent(kind, op.name);
      this.ui.toast(`${who} added the ${label(kind)} "${op.name}".`, this.client.members.get(this.sidOf(who) ?? "")?.user.color, 4000);
      return true;
    }
    if (op.k === "item.rename") {
      if (!findItem(kind, op.from)) return !!findItem(kind, op.to);
      const ok = await renameItem(kind, op.from, op.to);
      if (ok) this.renameContent(kind, op.from, op.to);
      return ok;
    }
    if (op.k === "item.delete") {
      const ok = await deleteItem(kind, op.name);
      if (ok) this.contents.delete(key(kind, op.name));
      return ok;
    }
    // item.content
    if (op.kind === "flowchart" && flowchartOpen(op.name)) {
      this.parked.set(key(op.kind, op.name), { op, who });
      this.ui.banner(`fc:${op.name}`, `${who} changed the flowchart "${op.name}". It updates when you close its tab.`, "#FFC53D");
      return true;
    }
    return this.applyContent(op);
  }

  private async applyContent(op: Extract<ItemOp, { k: "item.content" }>): Promise<boolean | "wait"> {
    const m = models(op.kind).find((x) => x.name === op.name);
    if (!m) return findItem(op.kind, op.name) ? false : "wait"; // its add may still be on its way
    const cur = save(m.model, op.kind) ?? {};
    const next: Record<string, unknown> = { ...(op.json as Record<string, unknown>) };
    for (const k of VIEW_KEYS[op.kind]) if (k in cur) next[k] = cur[k]; // keep this person's view
    if (!(await load(m.model, op.kind, next))) return false;
    const after = save(m.model, op.kind);
    if (after) this.contents.set(key(op.kind, op.name), JSON.stringify(contentOf(after, op.kind)));
    return true;
  }

  private applyParked() {
    for (const [k, p] of [...this.parked]) {
      if (flowchartOpen(p.op.name) || this.running) continue;
      this.parked.delete(k);
      this.ui.banner(`fc:${p.op.name}`, null);
      this.queue.push(p);
    }
  }

  private sidOf(name: string): string | null {
    for (const m of this.client.members.values()) if (m.user.name === name) return m.sessionId;
    return null;
  }

  /** A different project opened: nothing pending applies to it. */
  reset() {
    this.queue.clear();
    this.parked.clear();
    this.contents.clear();
    this.candidates.clear();
  }

  /** Wait until replays are done (e.g. before a preview). */
  async settle(ms = 3000) {
    for (const end = performance.now() + ms; (this.running || this.queue.items.length) && performance.now() < end; ) await sleep(50);
  }
}

function label(kind: string): string {
  return kind === "eventSheet" ? "event sheet" : kind;
}

/** Is this flowchart open in an editor tab here? */
function flowchartOpen(name: string): boolean {
  for (const t of document.querySelectorAll(SEL.mainTab)) {
    const title = t.getAttribute("title") ?? "";
    if (/^Flowchart: /m.test(title) && title.split("\n")[0].replace(/^Flowchart: /, "").trim() === name) return true;
  }
  return false;
}
