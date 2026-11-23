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
import { FOLDER_KINDS, ITEM_KINDS, addFolder, copyItem, deleteFolder, deleteItem, findItem, folderPathOf, folderSnapshot, itemNames, moveItem, pasteItem, renameFolder, renameItem, type FolderKind, type ItemKind } from "./projectItems.js";
import { contentOf, load, models, save, VIEW_KEYS, type ContentKind } from "./itemModels.js";

const CONTENT_KINDS: ContentKind[] = ["timeline", "flowchart", "ease"];
/** The Project Bar kind an item of contents is listed under (custom eases are under Timelines). */
const barKind = (k: ContentKind): ItemKind => (k === "ease" ? "timeline" : k);
const key = (kind: string, name: string) => `${kind}\u0000${name}`;

export class StructureSync {
  private queue = new ReplayQueue<{ op: ItemOp; who: string; tries?: number }>(4, 800);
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
    every(1000, () => this.pollFolders());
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
        const at = findItem(kind, x.name);
        this.client.submit({ k: "item.add", kind, name: x.name, data, folder: at ? folderPathOf(at) : "" });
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

  // ------------------------------------------------------------------ folders (D80)
  private folderBase = new Map<FolderKind, { folders: Set<string>; placement: Map<string, string> }>();
  private folderCandidate = "";
  private folderProject: string | null = null;

  private snapFolders() {
    return new Map(FOLDER_KINDS.map((k) => [k, folderSnapshot(k)] as const));
  }
  private rebaseFolders() {
    this.folderBase = this.snapFolders();
    this.folderCandidate = "";
  }

  /** Folders added, renamed or deleted and items moved between folders by the local user. */
  private pollFolders() {
    if (!this.client.live || !this.live() || this.running || this.queue.items.length) return;
    if (document.activeElement?.matches?.(SEL.treeEditInput) || document.querySelector(SEL.openDialog)) return; // naming, or Construct asking
    const pk = projectKey();
    const now = this.snapFolders();
    if (pk !== this.folderProject || !this.folderBase.size) {
      this.folderProject = pk;
      this.folderBase = now;
      return;
    }
    const keyOf = (m: Map<FolderKind, { folders: Set<string>; placement: Map<string, string> }>) =>
      JSON.stringify([...m].map(([k, v]) => [k, [...v.folders].sort(), [...v.placement].sort()]));
    const nowKey = keyOf(now);
    if (nowKey === keyOf(this.folderBase)) return void (this.folderCandidate = "");
    if (this.folderCandidate !== nowKey) return void (this.folderCandidate = nowKey); // stable for two polls
    this.folderCandidate = "";
    const base = this.folderBase;
    this.folderBase = now;
    if (performance.now() - this.lastInput > 15_000) return; // not the user's doing (a project reload)
    const depth = (p: string) => p.split("/").length;
    const dir = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
    for (const kind of FOLDER_KINDS) {
      const b = base.get(kind)!, n = now.get(kind)!;
      const before = new Set(b.folders);
      const placement = new Map(b.placement);
      let added = [...n.folders].filter((p) => !before.has(p));
      let removed = [...before].filter((p) => !n.folders.has(p));
      // a folder renamed: one gone and one new beside it (its contents' paths change with it)
      for (const r of [...removed].sort((x, y) => depth(x) - depth(y))) {
        if (!removed.includes(r)) continue;
        const cands = added.filter((a) => dir(a) === dir(r) && depth(a) === depth(r));
        if (cands.length !== 1 || removed.filter((x) => dir(x) === dir(r) && depth(x) === depth(r)).length !== 1) continue;
        const to = cands[0];
        this.client.submit({ k: "item.folderRename", kind, from: r, to });
        const moved = (p: string) => (p === r ? to : p.startsWith(r + "/") ? to + p.slice(r.length) : p);
        for (const p of [...before]) { before.delete(p); before.add(moved(p)); }
        for (const [name, p] of placement) placement.set(name, moved(p));
        added = [...n.folders].filter((p) => !before.has(p));
        removed = [...before].filter((p) => !n.folders.has(p));
      }
      for (const p of added.sort((x, y) => depth(x) - depth(y))) this.client.submit({ k: "item.folderAdd", kind, path: p });
      // items moved (a new item lands in the root on the others' side, so a new one inside a folder is a move too)
      for (const [name, p] of n.placement) if ((placement.get(name) ?? "") !== p) this.client.submit({ k: "item.move", kind, name, folder: p });
      for (const p of removed.sort((x, y) => depth(y) - depth(x))) this.client.submit({ k: "item.folderDelete", kind, path: p });
      if (added.length || removed.length) log("folders", kind, { added, removed });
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
      await this.queue.drain(async ({ op, who, tries }) => {
        if (this.busy()) return "wait";
        const ok = await this.apply(op, who, tries);
        if (ok === "wait") return "wait";
        if (!ok) console.warn("[CC] structure change did not apply", op);
        return ok ? "applied" : "failed";
      });
    } finally {
      this.running = false;
      drivingEditor.active = false;
      this.rebaseFolders(); // what we just replayed is not ours to send
      this.onApplied();
      this.renderFailed();
    }
  }

  private renderFailed() {
    const f = this.queue.failed;
    const what = (op: ItemOp) => ("name" in op ? op.name : "path" in op ? op.path : op.from);
    this.ui.banner("struct-failed", f.length ? `${f[0].who}'s change to the project's ${label(f[0].op.kind)} "${what(f[0].op)}" couldn't be applied here${f.length > 1 ? ` (and ${f.length - 1} more)` : ""}.` : null, "#FFC53D",
      f.length ? { label: "Retry", run: () => { this.queue.retry(); quiet(this.flush()); } } : undefined);
  }

  private async apply(op: ItemOp, who: string, tries = 0): Promise<boolean | "wait"> {
    // Project Bar folders (D80)
    if (op.k === "item.folderAdd") return addFolder(op.kind, op.path);
    if (op.k === "item.folderRename") return renameFolder(op.kind, op.from, op.to);
    if (op.k === "item.folderDelete") return deleteFolder(op.kind, op.path);
    if (op.k === "item.move") {
      const r = await moveItem(op.kind, op.name, op.folder);
      if (r !== "missing") return r;
      // The item itself hasn't arrived yet (its add, or a new object type, is still on its way):
      // set the move aside until the item exists (up to 20 s) rather than holding up the queue.
      if (tries === 0) this.waitingMoves.push({ op, who, until: performance.now() + 60_000 });
      return true;
    }
    const kind = op.kind as ItemKind;
    if (op.k === "item.add") {
      if (findItem(kind, op.name)) return true; // already here (e.g. both made it)
      const before = new Set(itemNames(kind));
      const made = await pasteItem(kind, op.data, before, op.folder ?? "");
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
    if (!m) {
      if (findItem(barKind(op.kind), op.name)) return false;
      // its add may still be on its way: set aside (not "wait": that would hold up that very add)
      this.waitingContent.push({ op, until: performance.now() + 30_000 });
      return true;
    }
    const cur = save(m.model, op.kind) ?? {};
    const next: Record<string, unknown> = { ...(op.json as Record<string, unknown>) };
    for (const k of VIEW_KEYS[op.kind]) if (k in cur) next[k] = cur[k]; // keep this person's view
    if (!(await load(m.model, op.kind, next))) return false;
    const after = save(m.model, op.kind);
    if (after) this.contents.set(key(op.kind, op.name), JSON.stringify(contentOf(after, op.kind)));
    return true;
  }

  /** Moves whose item hadn't arrived: back in the queue once it has. */
  private waitingMoves: { op: Extract<ItemOp, { k: "item.move" }>; who: string; until: number }[] = [];

  /** Contents whose item hadn't arrived. */
  private waitingContent: { op: Extract<ItemOp, { k: "item.content" }>; until: number }[] = [];

  private applyParked() {
    const now = performance.now();
    this.waitingContent = this.waitingContent.filter((w) => {
      if (models(w.op.kind).some((x) => x.name === w.op.name)) { this.queue.push({ op: w.op, who: "" }); return false; }
      return now < w.until;
    });
    this.waitingMoves = this.waitingMoves.filter((w) => {
      if (findItem(w.op.kind, w.op.name)) { this.queue.push({ op: w.op, who: w.who, tries: 1 }); return false; }
      return now < w.until;
    });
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
    this.waitingMoves = [];
    this.waitingContent = [];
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
