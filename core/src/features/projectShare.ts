// Project sharing (D23, owner request): the room works on the host's project.
//
// Host (the person whose app runs the room): whenever they have a project open that the room
// doesn't have yet, we capture it as a .c3p (Menu → Project → Save as → Download a copy, grabbed in
// memory: nothing is written to disk), hand it to the app, and announce it (project.share).
//
// Everyone else: a prompt offers to download and open it (size, a time warning for big projects,
// progress with speed and time left), or to open their own copy manually. After opening, the
// client rejoins asking for every change made since the capture, so nothing is lost. Clients can't
// open other projects while in a room (Menu → New/Open, the start page, dropped .c3p files).
import type { ProjectInfo } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { AppTransport } from "../transport.js";
import type { EventSheetSync } from "./eventsheet.js";
import type { LayoutSync } from "./layout.js";
import type { PropsReplay } from "./propsReplay.js";
import { app } from "../app.js";
import { SEL } from "../selectors.js";
import { clickMenuPath, getDocTabs, getOpenProjects, getProjectFiles, getProjectName } from "../editor.js";
import { catchDownload, every, h, hideUi, log, quiet, sleep, synthClick } from "../dom.js";
import { snapshotProject } from "./structure.js";
import { getSdk } from "../sdk.js";
import { ADDON_ID } from "../addon.js";

const BIG_PROJECT = 30 * 1024 * 1024;
const TYPICAL_SPEED = 2 * 1024 * 1024; // bytes/s, a cautious guess for a VPN connection
const UPLOAD_CHUNK = 512 * 1024;

export function fmtSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

export function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "";
  if (sec < 60) return `${Math.max(1, Math.round(sec))} s`;
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** The open project's identity: name, file, and its structure (layouts, sheets, object types…).
 *  Structure changes can't sync live, so a change here makes the host share an updated copy. */
function projectIdentity(): string | null {
  const name = getProjectName();
  if (!name) return null;
  const tab = getDocTabs()[0];
  const file = /Project file: (.+)$/m.exec(tab?.el.getAttribute("title") ?? "")?.[1]?.trim() ?? "";
  return `${name}\u0000${file}\u0000${[...snapshotProject()].sort().join("\u0001")}`;
}

/** The identity to compare: without object types and families when those sync live (D56). */
function comparable(id: string | null, typesLive: boolean): string | null {
  if (!id || !typesLive) return id;
  const [name, file, rest] = splitIdentity(id);
  return `${name}\u0000${file}\u0000${rest.split("\u0001").filter((k) => !(k.startsWith("objectType\u0000") || k.startsWith("family\u0000"))).join("\u0001")}`;
}
function splitIdentity(id: string): [string, string, string] {
  const a = id.indexOf("\u0000");
  const b = id.indexOf("\u0000", a + 1);
  return [id.slice(0, a), id.slice(a + 1, b), id.slice(b + 1)];
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export class ProjectShare {
  // host
  private sharedIdentity: string | null = null;
  private sharedHash: string | null = null;
  private candidate: string | null = null;
  private sharing = false;
  // client
  private openedHash: string | null = null;
  private manualFor: string | null = null; // hash the user chose to open manually
  private card: HTMLElement | null = null;
  private download: { info: ProjectInfo; started: number; cancelled: boolean; gotFirst: boolean; sync?: boolean } | null = null;
  /** A full project sync that arrived while another copy was still opening (D64). */
  private pendingSync: ProjectInfo | null = null;
  private opening = false;
  /** Projects a guest may have open: what was open when they joined, and every room project. */
  private allowed = new Set<string>();
  private intruder: string | null = null;
  private closing = false;

  constructor(
    private client: CollabClient,
    private ui: UI,
    private transport: AppTransport,
    private hosting: () => boolean,
    private events: EventSheetSync,
    private layout: LayoutSync,
    private installAddon: () => void,
    private propsReplay: PropsReplay,
  ) {
    client.on("project", (info) => this.onProject(info));
    client.on("project.syncRequest", (by, from) => {
      if (!this.hosting()) return;
      this.ui.toast(`${by} asked for a full project sync: sending them your whole project.`, undefined, 6000);
      this.fullSync(from);
    });
    client.on("project.missing", () => {
      if (this.download) this.fail("The host's project changed while you were downloading it. The new version will be offered in a moment.");
    });
    client.on("status", (s) => {
      if (s === "live") this.allowed = new Set(getOpenProjects().map((p) => p.key));
      if (s === "live" && this.client.project) this.onProject(this.client.project);
      if (s === "offline") this.closeCard();
    });
    transport.onprogress = (received, total) => this.onProgress(received, total);
    transport.onproject = (hash) => quiet(this.onDownloaded(hash));
    every(500, () => this.hostCheck()); // D62: was 1 s (a change is shared after two equal checks)
    every(1000, () => this.clientCheck());
    this.installGuards();
  }

  // ------------------------------------------------------------------ host
  private hostCheck() {
    if (!this.client.live || !this.hosting() || this.sharing) return;
    // Object types sync live only if everyone here has SDK access ("layout" cap): else share copies.
    const typesLive = !!getSdk() && [...this.client.members.values()].every((m) => m.client.caps.includes("layout"));
    const id = projectIdentity();
    if (!id) return;
    const roomHas = this.client.project?.hash;
    const upToDate = comparable(id, typesLive) === comparable(this.sharedIdentity, typesLive) && !!roomHas && roomHas === this.sharedHash;
    if (upToDate) return void (this.candidate = null);
    // wait until the project has finished opening (same identity on two checks, no dialog open)
    if (this.candidate !== id || document.querySelector(SEL.openDialog)) return void (this.candidate = id);
    this.candidate = null;
    quiet(this.share(id));
  }

  // ------------------------------------------------------------------ full project sync (D64)
  private forced: string | null = null;
  /** "Sync entire project" in the Collab panel. Host: share a fresh copy that everyone opens now.
   *  Others: ask the host for one (only the asker opens it right away; others get the update card). */
  requestFullSync() {
    if (!this.client.live) return;
    if (this.hosting()) return this.fullSync("all");
    this.client.send({ t: "project.sync", by: this.client.settings.name });
    this.ui.toast("Asked the host for a fresh copy of the whole project. It opens here when it arrives.", undefined, 7000);
  }
  private fullSync(target: string) {
    // a share already running: do another one right after it (it may predate the request)
    this.forced = this.forced && this.forced !== target ? "all" : target;
    if (!this.sharing) quiet(this.runForced());
  }
  private async runForced() {
    while (this.forced && !this.sharing) {
      const id = projectIdentity();
      if (!id) return void (this.forced = null);
      const target = this.forced;
      this.forced = null;
      await this.share(id, target);
    }
  }

  private async share(id: string, sync?: string) {
    this.sharing = true;
    const name = getProjectName() ?? "Project";
    this.ui.banner("share", `Sharing "${name}" with your collaborators…`, "#0090FF");
    try {
      const blob = await this.capture();
      if (!blob) throw new Error("Construct didn't produce a project file");
      quiet(this.layout.geometry.loadC3p(blob)); // drawing settings for exact overlay boxes (D43)
      // Everyone who opens this file identifies its objects by UID ("uid:<n>"). Re-baseline ours
      // the same way, or objects made earlier this session keep their "<creator>:<uid>" ids here
      // and get re-created as duplicates on the other side.
      this.layout.resetProject();
      const buf = await blob.arrayBuffer();
      const hash = await sha256Hex(buf);
      const bytes = new Uint8Array(buf);
      const n = Math.max(1, Math.ceil(bytes.length / UPLOAD_CHUNK));
      for (let i = 0; i < n; i++) await app().projectPut(hash, i, i === n - 1, toBase64(bytes.subarray(i * UPLOAD_CHUNK, (i + 1) * UPLOAD_CHUNK)));
      this.client.send({ t: "project.share", info: { name, size: bytes.length, hash, by: this.client.settings.name, ...(sync ? { sync } : {}) } });
      this.sharedIdentity = id;
      this.sharedHash = hash;
      this.openedHash = hash;
      log(`shared project "${name}" (${fmtSize(bytes.length)})`);
      this.ui.toast(`Shared "${name}" (${fmtSize(bytes.length)}) with the room.`, "#46A758");
    } catch (e) {
      log("share failed", e);
      this.ui.toast(`Couldn't share "${name}" with the room: ${(e as Error).message}. Trying again shortly.`, "#E5484D", 7000);
    } finally {
      this.ui.banner("share", null);
      this.sharing = false;
      if (this.forced) quiet(this.runForced());
    }
  }

  /** Menu → Project → Save as → Download a copy, catching the .c3p in memory instead of saving it. */
  private async capture(): Promise<Blob | null> {
    // Invisibly: the menus, the file name prompt and Construct's progress dialog.
    const show = hideUi(`${SEL.menu}, ${SEL.menuItem}, ${SEL.inputDialog}, ${SEL.progressDialog}`);
    try {
      return await this.downloadCopy();
    } finally {
      show();
    }
  }

  private downloadCopy(): Promise<Blob | null> {
    return catchDownload(".c3p", async () => {
      if (!(await clickMenuPath(["Project", "Save as", "Download a copy"]))) return false;
      // "Enter the name of the file to download": leave it empty (= project name) and confirm.
      let dlg: Element | null = null;
      for (let i = 0; i < 40 && !(dlg = document.querySelector(SEL.inputDialog)); i++) await sleep(50);
      const ok = dlg && [...dlg.querySelectorAll("button")].find((b) => b.textContent?.trim() === "OK");
      if (!ok) return false;
      ok.click();
      return true;
    }, 60_000); // big projects take a while to zip
  }

  // ------------------------------------------------------------------ client
  private onProject(info: ProjectInfo | null) {
    if (this.hosting()) return;
    if (!info) return this.closeCard();
    // A full project sync for everyone, or one this client asked for: open it now (D64).
    if (info.sync && (info.sync === "all" || info.sync === this.client.sessionId)) {
      if (this.download?.info.hash === info.hash) return;
      if (this.opening) return void (this.pendingSync = info); // after the copy being opened now
      if (this.download) this.download.cancelled = true;
      this.ui.toast(`Full project sync: opening ${info.by}'s current copy of "${info.name}"…`, "#0090FF", 6000);
      return this.startDownload(info, true);
    }
    if (info.hash === this.openedHash || info.hash === this.manualFor || this.download?.info.hash === info.hash) return;
    this.showOffer(info);
  }

  private showOffer(info: ProjectInfo) {
    const open = getProjectName();
    const big = info.size > BIG_PROJECT;
    // Already on an earlier version of the room's project: this is an update (e.g. new object types).
    const update = !!this.openedHash && open === info.name;
    const body = h("div", { className: "cc-card-body" });
    body.append(
      h(
        "div",
        { className: "cc-hint" },
        update
          ? `${fmtSize(info.size)} · ${info.by} changed the project's structure (layouts, event sheets, object types…). Get the update to stay in sync.`
          : `${fmtSize(info.size)} · everyone in the room works on this project.`,
      ),
      ...(big ? [h("div", { className: "cc-warn" }, `Big project: downloading takes about ${fmtDuration(info.size / TYPICAL_SPEED)} on a typical connection.`)] : []),
      ...(open && !update ? [h("div", { className: "cc-hint" }, `"${open}" will be closed without saving. Save it first if you need it.`)] : []),
    );
    const dl = h("button", { className: "cc-btn primary" }, update ? "Get update" : "Download & open");
    dl.onclick = () => this.startDownload(info);
    const manual = h("button", { className: "cc-btn" }, update ? "Later" : "Open project manually");
    manual.title = update ? "Keep working; you can get the update from the room panel" : "Open your own copy of the same project instead";
    manual.onclick = () => {
      this.manualFor = info.hash;
      this.closeCard();
      if (!update) this.ui.toast(`Open your copy of "${info.name}" (Menu → Project → Open). It has to be the same project as ${info.by}'s.`, undefined, 9000);
    };
    this.showCard(update ? `${info.by} updated "${info.name}"` : `${info.by} opened "${info.name}"`, body, [dl, manual]);
  }

  private startDownload(info: ProjectInfo, sync = false) {
    this.download = { info, started: performance.now(), cancelled: false, gotFirst: false, sync };
    this.renderProgress(0, info.size);
    this.client.send({ t: "project.get", hash: info.hash });
    const d = this.download;
    setTimeout(() => {
      if (this.download === d && !d.gotFirst && !d.cancelled) this.fail("The host's app didn't send the project. Make sure everyone has the latest Construct Collab.");
    }, 15_000);
  }

  private onProgress(received: number, total: number) {
    const d = this.download;
    if (!d || d.cancelled) return;
    d.gotFirst = true;
    this.renderProgress(received, total);
  }

  private renderProgress(received: number, total: number) {
    const d = this.download!;
    const secs = (performance.now() - d.started) / 1000;
    const speed = secs > 0.5 ? received / secs : 0;
    const left = speed > 0 ? (total - received) / speed : NaN;
    const pct = total ? Math.min(100, (received / total) * 100) : 0;
    const bar = h("div", { className: "cc-progress" }, h("div", { className: "cc-progress-fill" }));
    (bar.firstChild as HTMLElement).style.width = `${pct.toFixed(1)}%`;
    const stats = [`${fmtSize(received)} of ${fmtSize(total)}`, speed ? `${fmtSize(speed)}/s` : "", Number.isFinite(left) && received < total ? `about ${fmtDuration(left)} left` : received >= total ? "opening…" : "starting…"]
      .filter(Boolean)
      .join(" · ");
    const cancel = h("button", { className: "cc-btn" }, "Cancel");
    cancel.onclick = () => {
      d.cancelled = true;
      this.download = null;
      this.manualFor = null;
      this.closeCard();
    };
    this.showCard(`Downloading "${d.info.name}"`, h("div", { className: "cc-card-body" }, bar, h("div", { className: "cc-hint" }, stats)), [cancel]);
  }

  private async onDownloaded(hash: string) {
    const d = this.download;
    if (!d || d.cancelled || d.info.hash !== hash) return;
    this.renderProgress(d.info.size, d.info.size);
    const parts: BlobPart[] = [];
    for (let i = 0; ; i++) {
      const b64 = await app().projectTake(hash, i);
      if (!b64) break;
      parts.push(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) as Uint8Array<ArrayBuffer>);
    }
    const file = new File(parts, `${d.info.name}.c3p`, { type: "application/zip" });
    if (file.size !== d.info.size) return this.fail("The download was incomplete. Try again.");
    quiet(this.layout.geometry.loadC3p(file)); // drawing settings for exact overlay boxes (D43)
    await this.openFile(file, d.info, !!d.sync);
  }

  /** Open a .c3p the way a user would: drop it on the editor; close the previous project if asked. */
  private async openFile(file: File, info: ProjectInfo, sync = false) {
    this.opening = true;
    try {
      this.events.flushLocal();
      this.layout.flushLocal();
      await Promise.race([this.propsReplay.flushLocal(), sleep(3000)]);
      await this.propsReplay.suspendForProject();
      this.layout.suspended = true;
      this.layout.resetProject(); // drop creates still waiting for a layout of the old project
      await sleep(300);
      // Close what's open first (the user agreed in our prompt), so the download is the only
      // project. Construct usually closes without asking; when it asks about unsaved changes the
      // user answers, except in a full project sync (D64): everything in this copy is already the
      // room's, so it's closed without saving (owner round 10: the sync waited on that prompt).
      for (let tries = 0; getProjectFiles().length && tries < 6; tries++) {
        const before = getProjectFiles().length;
        if (!(await clickMenuPath(["Project", "Close project"]))) break;
        for (let i = 0; i < 1200 && getProjectFiles().length >= before; i++) {
          const ask = sync ? document.querySelector(SEL.unsavedChangesDialog) : null;
          const dont = ask && [...ask.querySelectorAll("button")].find((b) => /^don.t save$/i.test(b.textContent?.trim() ?? ""));
          if (dont) (dont as HTMLElement).click();
          await sleep(100);
        }
      }
      const drop = () => {
        const dt = new DataTransfer();
        dt.items.add(file);
        for (const t of ["dragenter", "dragover", "drop"]) document.body.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
      };
      drop();
      // A drop right after Construct closed a project through its "unsaved changes" prompt was
      // ignored (live test, r506.4): drop again while nothing shows that it's opening.
      let drops = 1, quietSince = Date.now();
      // "Open second project": the user agreed to close theirs in our prompt.
      // Done when the only open project is the downloaded file (tabs say "Project file: <name>.c3p").
      const opened = () => {
        const files = getProjectFiles();
        return files.length === 1 && files[0] === file.name;
      };
      for (let i = 0; i < 1200; i++) {
        // The project needs addons this editor doesn't have: Construct refuses to open it.
        const missing = document.querySelector(SEL.missingAddonsDialog);
        if (missing) {
          const text = missing.textContent ?? "";
          (missing.querySelector("button") as HTMLElement | null)?.click();
          return this.missingAddons(text, info);
        }
        const confirm = document.querySelector(SEL.confirmCheckDialog);
        const close = confirm && [...confirm.querySelectorAll("button")].find((b) => /close previous project/i.test(b.textContent ?? ""));
        if (close) (close as HTMLElement).click();
        if (opened() && !document.querySelector(SEL.progressDialog) && !confirm) break;
        if (getProjectFiles().length || document.querySelector(SEL.openDialog)) quietSince = Date.now();
        else if (Date.now() - quietSince > 4000 && drops < 4) {
          drops++;
          quietSince = Date.now();
          console.debug("[CC] project drop not picked up, dropping again");
          drop();
        }
        await sleep(100);
      }
      if (!opened()) return this.fail(`"${info.name}" didn't open. Try opening it again.`);
      this.openedHash = info.hash;
      this.download = null;
      this.closeCard();
      // Start clean on the new project, then ask the room for every change made since the capture.
      this.events.resetProject();
      this.layout.resetProject();
      this.propsReplay.resetProject();
      this.client.rejoinFrom(info.seq);
      this.ui.toast(`You're on ${info.by}'s project "${info.name}".`, "#46A758");
    } finally {
      this.layout.suspended = false;
      this.opening = false;
      this.propsReplay.resume();
      const next = this.pendingSync;
      this.pendingSync = null;
      if (next && next.hash !== this.openedHash) this.onProject(next);
    }
  }

  /** Construct listed addons the downloaded project needs. Ours we can install; others the user must. */
  private missingAddons(dialogText: string, info: ProjectInfo) {
    this.download = null;
    const others = [...dialogText.matchAll(/(?:Plugin|Behavior|Effect|Theme)\s+(.+?)\s+\(([\w-]+)\)/g)].filter((m) => m[2] !== ADDON_ID).map((m) => m[1]);
    const ours = dialogText.includes(ADDON_ID);
    const parts: string[] = [];
    if (ours) parts.push("the Construct Collab addon (Construct restarts after installing it)");
    if (others.length) parts.push(`${others.join(", ")} (install ${others.length === 1 ? "it" : "them"} from the Addon Exchange or ask ${info.by})`);
    const buttons: HTMLElement[] = [];
    if (ours) {
      const inst = h("button", { className: "cc-btn primary" }, "Install addon");
      inst.onclick = () => {
        this.closeCard();
        this.installAddon();
      };
      buttons.push(inst);
    }
    const retry = h("button", { className: "cc-btn" }, "Try again");
    retry.onclick = () => this.startDownload(info);
    buttons.push(retry);
    this.showCard(`"${info.name}" needs addons you don't have`, h("div", { className: "cc-card-body" }, h("div", { className: "cc-hint" }, `Install ${parts.join(" and ")}, then download the project again.`)), buttons);
  }

  private fail(msg: string) {
    const d = this.download;
    this.download = null;
    const retry = h("button", { className: "cc-btn primary" }, "Try again");
    retry.onclick = () => (d ? this.startDownload(d.info) : this.closeCard());
    const close = h("button", { className: "cc-btn" }, "Close");
    close.onclick = () => this.closeCard();
    this.showCard("Couldn't get the project", h("div", { className: "cc-card-body" }, h("div", { className: "cc-hint" }, msg)), d ? [retry, close] : [close]);
  }

  /** A client has some other project open than the room's: say so (syncing it would make a mess). */
  private clientCheck() {
    this.closeIntruders();
    const info = this.client.project;
    if (!this.client.live || this.hosting() || !info || this.opening || this.download) return void this.ui.banner("wrongproject", null);
    const name = getProjectName();
    if (!name || name === info.name) return void this.ui.banner("wrongproject", null);
    this.ui.banner("wrongproject", `You have "${name}" open, but the room is working on ${info.by}'s "${info.name}". Your changes won't match theirs.`, "#E5484D", {
      label: `Get "${info.name}"`,
      run: () => {
        this.ui.banner("wrongproject", null);
        this.manualFor = null;
        this.showOffer(info);
      },
    });
  }

  /** Backstop for the guards below (owner report: a guest opened another project anyway, e.g.
   *  through Open's submenu or the start page). A project a guest opens while in the room that isn't
   *  the room's is closed again. Projects open before joining get the red banner instead. */
  private closeIntruders() {
    if (!this.blocked() || this.opening || this.download || this.closing) return void (this.intruder = null);
    const open = getOpenProjects();
    // Nothing open at all (not even a project with its tabs closed): forget what was allowed, so a
    // new project that happens to have an old one's name and file isn't let through.
    if (!open.length && !document.querySelector(SEL.treeProject)) this.allowed.clear();
    // The room's project, while it's the only one open (two can share a name, e.g. "New project").
    const room = this.client.project?.name;
    if (room && open.length === 1 && open[0].name === room) this.allowed.add(open[0].key);
    const other = open.find((p) => !this.allowed.has(p.key));
    if (!other) return void (this.intruder = null);
    // Seen on two checks with no dialog up: the project has finished opening.
    if (this.intruder !== other.key || document.querySelector(SEL.openDialog)) return void (this.intruder = other.key);
    this.intruder = null;
    this.closing = true;
    const { name, key } = other;
    quiet((async () => {
      try {
        if (!other.active) {
          synthClick(other.tab);
          await sleep(300);
        }
        // Close Project closes the active project: make sure it's that one.
        if (getOpenProjects().find((p) => p.active)?.key !== key) return;
        log(`closing "${name}": guests can't open projects in a room`);
        await clickMenuPath(["Project", "Close project"]);
        this.ui.toast(`"${name}" was closed: while you're in a room, only the host opens projects. Leave the room to work on it.`, "#FFC53D", 9000);
      } finally {
        this.closing = false;
      }
    })());
  }

  // ------------------------------------------------------------------ clients can't open projects
  private blocked(): boolean {
    return this.client.live && !this.hosting();
  }

  private installGuards() {
    const say = () =>
      this.ui.toast("While you're in a room, only the host opens projects. Use the download prompt, or leave the room to open something else.", "#FFC53D", 7000);
    const isOpenControl = (t: Element | null): boolean => {
      if (!t?.closest) return false;
      if (t.closest(SEL.startPageProjectLinks)) return true;
      const item = t.closest(SEL.menuItem);
      const label = item?.querySelector(SEL.menuItemText)?.textContent?.trim();
      // "Open" stays allowed after the user chose "Open project manually".
      return label === "New" || (label === "Open" && !this.manualFor);
    };
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"])
      window.addEventListener(
        type,
        (e) => {
          if (!e.isTrusted || !this.blocked() || !isOpenControl(e.target as Element)) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (type === "click") say();
        },
        true,
      );
    // Dropping a project file on the editor. Only drops: file names aren't readable during
    // dragover, and other files (images, sounds, addons) must still be droppable. Our own
    // download is a synthetic drop, so it passes.
    window.addEventListener(
      "drop",
      (e) => {
        if (!e.isTrusted || !this.blocked()) return;
        const names = [...(e.dataTransfer?.files ?? [])].map((f) => f.name.toLowerCase());
        if (!names.some((n) => n.endsWith(".c3p") || n.endsWith(".c3proj"))) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        say();
      },
      true,
    );
  }

  // ------------------------------------------------------------------ card UI
  private showCard(title: string, body: HTMLElement, buttons: HTMLElement[]) {
    this.card?.remove();
    const card = h("div", { className: "cc-card cc-interactive", role: "dialog" }, h("h4", {}, title), body, h("div", { className: "cc-btns" }, ...buttons));
    this.ui.root.append(card);
    this.card = card;
  }

  private closeCard() {
    this.card?.remove();
    this.card = null;
  }
}
