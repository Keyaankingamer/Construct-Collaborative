// Project files live (owner round 5: "uploaded files in the icons or audio files or music files…").
// Sounds, music, videos, fonts, icons and general files are read and written through the editor SDK
// (verified r506.4): IProject.GetProjectFileByName(name) → IProjectFile.GetPath / GetBlob, and
// IProject.AddOrReplaceProjectFile(blob, path, kind) with kind general | sound | music | video | font |
// icon. The SDK can't list files, so the Project Bar's file folders are read (each folder item is
// followed by a sibling ui-treeitem-children holding its files). The file goes through the room's
// blob store (like images); the op carries its hash.
// Scripts (owner round 6) are text edited live in Construct's code editor (Monaco; typing updates the
// project file at once, and replacing the file refreshes an open editor, verified r506.4). They're
// checked every 600 ms while open, and merged line by line on the receiving side (textMerge.ts), so
// two people editing different parts of a script both keep theirs. An incoming change waits while
// the receiver is typing in that script, and their cursor is put back afterwards.
import type { FileKind, FileOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { LayoutSync } from "./layout.js";
import { SEL } from "../selectors.js";
import { getSdk } from "../sdk.js";
import { every, h, log, quiet, sleep } from "../dom.js";
import { menuAction } from "./experimental/dialogTools.js";
import { projectKey } from "../editor.js";
import { merge3 } from "./textMerge.js";

/** Project Bar folder label → AddOrReplaceProjectFile kind (verified r506.4). */
const FOLDER_KIND: Record<string, FileKind> = {
  Sounds: "sound",
  Music: "music",
  Videos: "video",
  Fonts: "font",
  "Icons & screenshots": "icon",
  Files: "general",
  Scripts: "script",
};
/** Bigger files go with the project (Get update) rather than live. */
export const MAX_LIVE_FILE = 25 * 1024 * 1024;
/** Known files re-checked for changes per poll (2.5 s), round-robin. */
const CHECK_PER_POLL = 40;

interface Known { kind: FileKind; path: string; size: number; hash?: string; /** scripts: the text last shared (merge base) */ text?: string }

/** Files shown in the Project Bar's file folders (not Scripts), with their kind. */
export function listProjectFiles(): { name: string; kind: FileKind; item: Element }[] {
  const out: { name: string; kind: FileKind; item: Element }[] = [];
  for (const folder of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeItem}.${SEL.treeFileGroupClass}`)) {
    const label = folder.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim() ?? "";
    const kind = FOLDER_KIND[label];
    const children = folder.nextElementSibling;
    if (!kind || !children?.matches(SEL.treeChildren)) continue;
    for (const item of children.querySelectorAll(SEL.treeItem)) {
      if (item.classList.contains(SEL.treeParentClass)) continue; // a subfolder
      const name = item.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim();
      if (name) out.push({ name, kind, item });
    }
  }
  return out;
}

/** The path AddOrReplaceProjectFile wants: GetPath without the kind's root folder ("media/…",
 *  "fonts/…", "icons/…"; general files have none). */
export function relativePath(kind: FileKind, path: string): string {
  if (kind === "script") return path.replace(/^scripts\/(project\/)?/, ""); // "scripts/project/…" (r506.4)
  return kind === "general" ? path : path.split("/").slice(1).join("/");
}

/** The script open and focused in a code editor tab ("File: <name>"), if any. */
function activeScriptEditor(): { name: string; editor: Element; focused: boolean } | null {
  const tab = document.querySelector(`${SEL.mainTab}[active]`);
  const name = /^File: (.+)$/m.exec(tab?.getAttribute("title") ?? "")?.[1]?.trim();
  const editor = document.querySelector(SEL.codeEditor);
  if (!name || !editor || !(editor as HTMLElement).offsetParent) return null;
  return { name, editor, focused: editor.contains(document.activeElement) };
}

async function sha256(blob: Blob): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export class ProjectFileSync {
  private known = new Map<string, Known>();
  private baselined = false;
  private busy = false;
  private applying = new Set<string>();
  /** the project the baseline belongs to: another project's files aren't "added" */
  private project: string | null = null;
  /** rotating start for re-checking known files (a few per poll, not every file every time) */
  private cursor = 0;
  /** last trusted key press in a code editor (an incoming script change waits while typing) */
  private lastCodeKey = 0;

  constructor(private client: CollabClient, private ui: UI, private layout: LayoutSync) {
    document.addEventListener("keydown", (e) => {
      if (e.isTrusted && (e.target as Element | null)?.closest?.(SEL.codeEditor)) this.lastCodeKey = performance.now();
    }, true);
    // The open script, often: live typing.
    every(200, () => {
      const open = activeScriptEditor();
      // Once typing pauses (0.4 s, D60: was 0.8 s): each version sent is a blob the room keeps.
      if (open && !this.busy && this.known.get(open.name)?.kind === "script" && performance.now() - this.lastCodeKey > 400) quiet(this.poll(open.name));
    });
    client.on("op", (op, sid) => {
      if ((op.k === "file.put" || op.k === "file.delete") && sid !== client.sessionId) quiet(this.applyRemote(op, client.members.get(sid)?.user.name ?? "A collaborator"));
    });
    // A reconnect: start over (a project change is caught by projectKey in poll). "live" is also
    // re-announced on profile updates, which used to lose changes made just before.
    let wasLive = false;
    client.on("status", (s) => {
      if (s === "live" && !wasLive) this.reset();
      wasLive = s === "live";
    });
    // D60: new / deleted files every 0.8 s (the list is cheap); known files' contents in turns.
    every(800, () => quiet(this.poll(undefined, ++this.round % 3 === 0)));
  }

  /** A different project was opened: take a new baseline (send nothing for what's already there). */
  reset() {
    this.known.clear();
    this.baselined = false;
  }

  private round = 0;

  /** Check the files (or just `only`) and send what changed; `contents`: also a batch of known
   *  files' contents (blobs are fetched to compare). */
  private async poll(only?: string, contents = true) {
    if (this.busy) return;
    const sdk = getSdk();
    if (!sdk || !this.client.live) return;
    if (this.layout.suspended) return this.reset(); // project being replaced
    const key = projectKey();
    if (key !== this.project) {
      this.project = key;
      this.reset();
    }
    if (!key) return;
    this.busy = true;
    try {
      const list = listProjectFiles();
      const seen = new Set<string>(list.map((x) => x.name));
      // New files every time; known ones a batch per poll (their blobs are fetched to compare sizes).
      const batch = new Set(list.filter((_, i) => (i - this.cursor + list.length) % list.length < CHECK_PER_POLL).map((x) => x.name));
      if (contents) this.cursor = list.length ? (this.cursor + CHECK_PER_POLL) % list.length : 0;
      for (const { name, kind } of list) {
        if (this.applying.has(name)) continue;
        if (only !== undefined && name !== only) continue;
        if (only === undefined && this.baselined && this.known.has(name) && (!contents || !batch.has(name))) continue;
        const f = sdk.project.GetProjectFileByName(name);
        if (!f) continue;
        const blob = await f.GetBlob();
        const path = f.GetPath();
        const prev = this.known.get(name);
        const text = kind === "script" ? await blob.text() : undefined;
        if (!this.baselined) {
          this.known.set(name, { kind, path, size: blob.size, text });
          continue;
        }
        // Scripts compare text (an edit can keep the size); other files compare size, then hash.
        if (prev && prev.path === path && prev.kind === kind && (kind === "script" ? prev.text === text : prev.size === blob.size)) continue;
        const hash = await sha256(blob);
        if (prev?.hash === hash && prev.path === path && prev.kind === kind) {
          prev.size = blob.size;
          prev.text = text;
          continue;
        }
        this.known.set(name, { kind, path, size: blob.size, hash, text });
        if (blob.size > MAX_LIVE_FILE) {
          this.ui.toast(`"${name}" is too big to sync live (${Math.round(blob.size / 1048576)} MB). Your collaborators get it with the next project update.`, "#FFC53D", 8000);
          continue;
        }
        this.client.putBlob(hash, blob.type || "application/octet-stream", await toBase64(blob));
        const op: FileOp = { k: "file.put", kind, name, path: relativePath(kind, path), hash, size: blob.size, mime: blob.type || "application/octet-stream" };
        log("file.put", name, blob.size);
        this.client.submit(op);
      }
      if (this.baselined && only === undefined) {
        for (const [name, k] of this.known) {
          if (seen.has(name) || this.applying.has(name)) continue;
          this.known.delete(name);
          log("file.delete", name);
          this.client.submit({ k: "file.delete", kind: k.kind, name });
        }
      }
      if (only === undefined) this.baselined = true;
    } finally {
      this.busy = false;
    }
  }

  /** A collaborator's version of a script: merge it with ours (base = the text last shared). */
  private async applyScript(op: Extract<FileOp, { k: "file.put" }>, incoming: Blob, who: string) {
    const sdk = getSdk()!;
    const theirs = await incoming.text();
    // Not in the middle of the user's typing in this script (up to 20 s).
    for (let i = 0; i < 100; i++) {
      const open = activeScriptEditor();
      if (!(open?.name === op.name && open.focused && performance.now() - this.lastCodeKey < 1500)) break;
      await sleep(200);
    }
    const f = sdk.project.GetProjectFileByName(op.name);
    const mine = f ? await (await f.GetBlob()).text() : null;
    const base = this.known.get(op.name)?.text ?? mine ?? theirs;
    let result = mine === null ? theirs : merge3(base, mine, theirs);
    if (result === null) {
      result = mine!;
      this.ui.toast(`${who} and you both changed the same lines of "${op.name}". Your version was kept and sent to them.`, "#FFC53D", 9000);
    }
    // The merge base is now their text: if ours differs (merged or kept), the next check sends it.
    this.known.set(op.name, { kind: "script", path: f?.GetPath() ?? op.path, size: incoming.size, hash: op.hash, text: theirs });
    if (result === mine) return;
    const open = activeScriptEditor();
    const cursor = open?.name === op.name && open.focused ? open.editor.querySelector(SEL.codeCursor)?.getBoundingClientRect() : null;
    sdk.project.AddOrReplaceProjectFile(new Blob([result], { type: incoming.type || "text/javascript" }), op.path, "script");
    // Replacing the file puts the editor's cursor at the start: click where it was (the code editor,
    // never the layout view; verified r506.4 that Monaco takes the synthetic click).
    if (cursor && cursor.height > 0) {
      await sleep(50);
      const x = cursor.x + 1, y = cursor.y + cursor.height / 2;
      const target = document.elementFromPoint(x, y);
      if (target && open!.editor.contains(target)) {
        const o = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: x, clientY: y, detail: 1 };
        target.dispatchEvent(new PointerEvent("pointerdown", { ...o, buttons: 1 }));
        target.dispatchEvent(new MouseEvent("mousedown", { ...o, buttons: 1 }));
        target.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
        target.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
      }
    }
  }

  private async applyRemote(op: FileOp, who: string) {
    const sdk = getSdk();
    if (!sdk || this.layout.suspended) return;
    this.applying.add(op.name);
    try {
      while (this.busy) await sleep(50);
      if (op.k === "file.put") {
        const got = await this.client.getBlob(op.hash);
        if (!got) return this.ui.toast(`${who} added "${op.name}", but the file couldn't be fetched. It comes with the next project update.`, "#FFC53D", 7000);
        const bytes = Uint8Array.from(atob(got.data), (c) => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: op.mime || got.mime });
        if (op.kind === "script") return await this.applyScript(op, blob, who);
        sdk.project.AddOrReplaceProjectFile(blob, op.path, op.kind);
        const f = sdk.project.GetProjectFileByName(op.name);
        this.known.set(op.name, { kind: op.kind, path: f?.GetPath() ?? op.path, size: blob.size, hash: op.hash });
        return;
      }
      // Delete: the SDK has none; use the file's Project Bar context menu (kept invisible).
      const entry = listProjectFiles().find((x) => x.name === op.name && x.kind === op.kind);
      this.known.delete(op.name);
      if (!entry) return;
      const name = entry.item.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
      const hide = h("style", {}, `${SEL.menu}, ${SEL.menuItem} { opacity: 0 !important; }`);
      document.head.append(hide);
      try {
        if (!name || !(await menuAction(name, "Delete", () => true))) throw new Error("no Delete item");
        for (let i = 0; i < 20; i++) {
          const confirm = document.querySelector(`${SEL.confirmDialog}[open]`);
          if (confirm) (confirm.querySelector(SEL.confirmOk) as HTMLElement | null)?.click();
          if (!listProjectFiles().some((x) => x.name === op.name)) return;
          await sleep(50);
        }
        throw new Error("still there");
      } catch (e) {
        log("file.delete failed", op.name, e);
        this.ui.toast(`${who} deleted "${op.name}". It couldn't be deleted here: delete it in the Project Bar.`, "#FFC53D", 7000);
      } finally {
        hide.remove();
      }
    } finally {
      this.applying.delete(op.name);
    }
  }
}
