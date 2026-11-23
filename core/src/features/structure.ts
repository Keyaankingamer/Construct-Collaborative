// Structural changes (HANDOFF Phase 6). Layouts, event sheets, timelines and flowcharts added,
// renamed or deleted are sent live when everyone can take them (StructureSync, D75); otherwise (an
// older copy in the room) collaborators get a notice and the host's project copy carries them.
// Source: project-bar DOM. Collapsed folders keep their items in the DOM (verified r506.4).
import type { NoticeOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import { SEL } from "../selectors.js";
import { every, log, quiet } from "../dom.js";
import { getSdk } from "../sdk.js";
import { projectKey } from "../editor.js";
import type { UI } from "../ui/ui.js";
import type { StructureSync } from "./structureSync.js";

const KIND_LABEL: Record<string, string> = {
  layout: "layout",
  eventSheet: "event sheet",
  objectType: "object type",
  family: "family",
  timeline: "timeline",
  flowchart: "flowchart",
};

/** Snapshot of structural project items as "kind\u0000name" keys. */
export function snapshotProject(): Set<string> {
  const out = new Set<string>();
  const bar = document.querySelector(SEL.projectBar);
  if (!bar) return out;
  for (const kind of SEL.treeStructKinds) {
    for (const it of bar.querySelectorAll(`${SEL.treeItem}.${kind}`)) {
      if (it.classList.contains(SEL.treeParentClass)) continue;
      // Root folders ("Layouts", "Object types", …): ui-tree > ui-treeitem-children > ui-treeitem (verified r506.4)
      if (it.parentElement?.parentElement?.matches(SEL.tree)) continue;
      const name = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim();
      if (name) out.add(`${kind}\u0000${name}`);
    }
  }
  return out;
}

/** Human description of what changed between two snapshots, or null if nothing did. */
export function describeChange(before: Set<string>, after: Set<string>): string | null {
  const added = [...after].filter((k) => !before.has(k)).map(split);
  const removed = [...before].filter((k) => !after.has(k)).map(split);
  if (!added.length && !removed.length) return null;
  const parts: string[] = [];
  // a removal and an addition of the same kind in one step is a rename
  for (const a of [...added]) {
    const r = removed.find((x) => x.kind === a.kind);
    if (r && added.filter((x) => x.kind === a.kind).length === 1 && removed.filter((x) => x.kind === a.kind).length === 1) {
      parts.push(`renamed ${KIND_LABEL[a.kind] ?? a.kind} "${r.name}" to "${a.name}"`);
      added.splice(added.indexOf(a), 1);
      removed.splice(removed.indexOf(r), 1);
    }
  }
  const list = (xs: { kind: string; name: string }[]) =>
    xs.slice(0, 3).map((x) => `${KIND_LABEL[x.kind] ?? x.kind} "${x.name}"`).join(", ") + (xs.length > 3 ? ` and ${xs.length - 3} more` : "");
  if (added.length) parts.push(`added ${list(added)}`);
  if (removed.length) parts.push(`deleted ${list(removed)}`);
  return parts.join("; ");
}

function split(k: string) {
  const [kind, name] = k.split("\u0000");
  return { kind, name };
}

export class StructureWatch {
  private base: Set<string> | null = null;
  private candidate: { key: string; snap: Set<string> } | null = null;
  private lastInput = 0;

  private sending = false;
  private sdkBase = false;

  constructor(
    private client: CollabClient,
    private ui: UI,
    private sync: StructureSync,
  ) {
    for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, (e) => { if (e.isTrusted) this.lastInput = Date.now(); }, { capture: true, passive: true });
    // A collaborator's change we just replayed is not ours to report (D75).
    sync.onApplied = () => {
      this.base = this.filtered();
      this.candidate = null;
    };
    client.on("status", (s) => {
      if (s === "live") this.base = snapshotProject();
    });
    client.on("op", (op, sid) => {
      if (op.k !== "struct.notice" || sid === client.sessionId) return;
      // A notice replayed from the room's log (rejoining after a download) whose sender has since
      // left or reconnected is old news (owner round 14: a stale "deleted object type" kept coming back).
      if (!client.members.has(sid)) return;
      const who = client.members.get(sid)?.user.name ?? "A collaborator";
      const what = String((op as NoticeOp).what).slice(0, 300);
      // The host's app shares an updated copy automatically (project sharing); anyone else's
      // structural change can't reach the room until the host makes it too.
      const byHost = client.members.get(sid)?.role === "host";
      // A notice that arrives after the host's copy already reached us has nothing left to say.
      if (byHost && client.project && Date.now() - client.project.at < 15_000) return;
      if (byHost) this.hostNotices.add(sid);
      this.ui.banner(
        `struct:${sid}`,
        byHost
          ? `${who} ${what}. An updated copy of the project is on its way: accept it when it's offered.`
          : `${who} ${what}. Only the host's project structure is shared, so this change won't reach the others: ask ${who === "A collaborator" ? "them" : who} to have the host make it instead.`,
        "#FFC53D",
        { label: "Dismiss", run: () => this.ui.banner(`struct:${sid}`, null) },
      );
    });
    // The host's updated copy has been offered: its own card takes over, so drop "on its way"
    // notices (one stayed up after the copy was opened, live test).
    client.on("project", () => {
      for (const sid of this.hostNotices) this.ui.banner(`struct:${sid}`, null);
      this.hostNotices.clear();
    });
    every(1000, () => this.scan()); // D62: was 2 s (a change counts after two equal scans)
  }
  private hostNotices = new Set<string>();

  private project: string | null = null;

  /** The snapshot without what syncs live through the SDK (object types and families, D56). */
  private filtered(): Set<string> {
    const all = snapshotProject();
    return getSdk() ? new Set([...all].filter((k) => !(k.startsWith("objectType\u0000") || k.startsWith("family\u0000")))) : all;
  }

  private scan() {
    if (!this.client.live || this.sending) return;
    // Another project opened (e.g. the host's copy replaced ours): new baseline, nothing to report
    // (owner round 8: "Bob deleted object type …" appeared while Bob's copy was being replaced).
    const pk = projectKey();
    if (pk !== this.project) {
      this.project = pk;
      this.base = null;
      this.candidate = null;
    }
    // A new or renamed item shows a placeholder name while its inline name editor is open, and
    // Construct may still be asking something (e.g. "add an event sheet too?").
    if (document.activeElement?.matches(SEL.treeEditInput) || document.querySelector(SEL.openDialog)) return;
    const snap = this.filtered();
    // The bridge just appeared (the Collab object was added): object types leave the snapshot
    // because they now sync live, which isn't anyone deleting them (owner round 14: "Alice deleted
    // object type ConstructCollab" after adding it). Take the new state as the baseline.
    const sdkNow = !!getSdk();
    if (sdkNow !== this.sdkBase) {
      this.sdkBase = sdkNow;
      this.base = snap;
      this.candidate = null;
      return;
    }
    // No project before (start page) or none now (closed): that's opening/closing a project, not a
    // structural edit, so just take the new state as the baseline.
    if (!this.base || this.base.size === 0 || snap.size === 0) {
      this.base = snap;
      this.candidate = null;
      return;
    }
    const key = [...snap].sort().join("\u0001");
    const baseKey = [...this.base].sort().join("\u0001");
    if (key === baseKey) {
      this.candidate = null;
      return;
    }
    // Require the change to be stable across two scans (Construct re-renders the tree in steps).
    if (!this.candidate || this.candidate.key !== key) {
      this.candidate = { key, snap };
      return;
    }
    const before = this.base;
    const what = describeChange(before, snap);
    this.base = snap;
    this.candidate = null;
    // Only report changes the local user made (recent input), not e.g. a project reload.
    if (!what || Date.now() - this.lastInput > 15_000) return;
    // Everyone can take structure live (D75): send the changes themselves.
    if (this.sync.live()) {
      const added = [...snap].filter((k) => !before.has(k)).map(split);
      const removed = [...before].filter((k) => !snap.has(k)).map(split);
      this.sending = true;
      quiet(this.sync.sendChanges(added, removed).finally(() => {
        this.sending = false;
        this.base = this.filtered();
      }));
      return;
    }
    log("structure change:", what);
    this.client.submit({ k: "struct.notice", what });
  }
}
