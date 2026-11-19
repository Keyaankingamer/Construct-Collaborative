// Tilemap painting sync (HANDOFF D37), through the Tilemap bar's own export and import (verified r506.4):
//  - sender: while the user paints (trusted pointer on the layout view, undo/redo) on the tilemap the
//    Tilemap bar shows, export it with "Save tilemap to ZIP file" (caught in memory, never saved) over
//    and over during the stroke and once after it (D51: exporting mid-stroke doesn't disturb painting,
//    verified), read the TMX tiles, and send the cells that changed since the last shared state;
//  - receiver: select that tilemap invisibly, take its own TMX (exported, or as this copy last
//    exported/loaded it while nobody painted it here), put the received cells in it, and load it back
//    with "Load tilemap from TMX file" (dialog kept invisible, files handed to its hidden inputs, the
//    tileset image is the object's own). Changes queued for the same map are loaded together.
// The instance keeps its UID, position, size and settings: only the tiles change. Only the cells
// that were painted are replayed, so two people painting different parts of a map both keep theirs.
// NEVER synthesize pointer/mouse events on the layout view: only the bars, tabs and dialogs are driven.
import { TILEMAP_MAX_CELLS, type TilemapOp } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { LayoutSync } from "./layout.js";
import { getSdk, type SdkWorldInstance } from "../sdk.js";
import { SEL } from "../selectors.js";
import { getActiveDoc } from "../editor.js";
import { catchDownload, h, isShown, provideFile, sleep, synthClick } from "../dom.js";
import { propsSubject } from "./propsLock.js";
import { layoutHasSelection } from "../editorInternals.js";
import type { EditorAccess } from "./experimental/editorAccess.js";
import { closeOwnedDialog, until, waitOpen } from "./experimental/dialogTools.js";
import { applyTiles, diffTiles, parseTmx, readZipEntry, sameTiles, withTiles, type TileGrid } from "./tilemapTmx.js";

/** The tilemap instance the Tilemap bar is showing, from its caption "Tilemap: <Type> UID <n>". */
export function tilemapBarSubject(): { bar: Element; objectType: string; uid: number } | null {
  const bar = document.querySelector(SEL.tilemapBar);
  const m = SEL.tilemapTabTitle.exec(bar?.querySelector(SEL.paneCaption)?.textContent?.trim() ?? "");
  return bar && m ? { bar, objectType: m[1], uid: +m[2] } : null;
}

interface Export { grid: TileGrid; text: string }

/** After a stroke ends, export this soon (owner round 7: as live as possible). */
const STROKE_GAP = 40;
/** During a stroke, start an export at most this often (one at a time; each takes ~0.1-1 s). */
const LIVE_EVERY = 200;

export class TilemapSync {
  /** gid → the tiles as last shared with the room (sent by us or applied from others) */
  private baselines = new Map<string, TileGrid>();
  /** tilemap the local user painted on since the last capture */
  private dirty: number | null = null;
  private lastInput = 0;
  private pointerDown = false;
  private working = false;
  private lastSubject: number | null = null;
  private lastFailure = "";
  private lastCapture = 0;
  /** uid → the tiles this copy's map holds, as we last exported or loaded them. Lets the receiver
   *  skip exporting first; dropped as soon as the map is painted or undone here. */
  private held = new Map<number, Export>();

  constructor(private client: CollabClient, private ui: UI, private layout: LayoutSync, private access: EditorAccess) {
    document.addEventListener("pointerdown", (e) => {
      if (!e.isTrusted) return;
      this.pointerDown = true;
      this.lastInput = performance.now();
      // A stroke starts: send it while it's painted, not only once it ends.
      const t = e.target as Element | null;
      if (e.button === 0 && t?.closest?.(SEL.layoutPane)) this.markDirty();
    }, true);
    document.addEventListener("pointerup", (e) => {
      if (!e.isTrusted) return;
      this.pointerDown = false;
      this.lastInput = performance.now();
      const t = e.target as Element | null;
      if (t?.closest?.(`${SEL.layoutPane}, ${SEL.undoRedo}`)) this.markDirty();
    }, true);
    document.addEventListener("keyup", (e) => {
      if (!e.isTrusted) return;
      this.lastInput = performance.now();
      // Undo / redo (Ctrl+Z, Ctrl+Y, Ctrl+Shift+Z) can change tiles; other keys don't paint.
      const undo = (e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key);
      if (undo) this.held.clear(); // may have changed any map's tiles
      if (undo && !(e.target as Element | null)?.closest?.("input, textarea, select, dialog")) this.markDirty();
    }, true);
  }

  private markDirty() {
    const s = tilemapBarSubject();
    // Only the tilemap that is selected can be painted. The Tilemap tab keeps showing the last
    // tilemap after the user selects something else, and every click on the layout used to export
    // it again (owner: tilemaps seemed to sync "periodically", the tab flicked).
    if (s && propsSubject()?.uid === s.uid && getActiveDoc()?.kind === "layout" && !this.access.replaying()) {
      if (this.dirty !== null && this.dirty !== s.uid) void this.capture(); // another map still unsent
      this.dirty = s.uid;
      this.held.delete(s.uid);
    }
  }

  /** Timer (propsReplay, every 50 ms): send painted tiles during a stroke and right after it ends;
   *  note a fresh selection's tiles. */
  tick() {
    // Not the settings queue's "busy" (400 ms after any click): painting is what's being sent.
    if (!this.client.live || this.working || this.access.replaying() || [...document.querySelectorAll(SEL.openDialogs)].some(isShown)) return;
    const subject = tilemapBarSubject();
    if (this.dirty !== null) {
      const now = performance.now();
      if (this.pointerDown ? now - this.lastCapture < LIVE_EVERY : now - this.lastInput < STROKE_GAP) return;
      void this.capture();
    } else if (this.pointerDown) {
      return;
    } else if (subject && subject.uid !== this.lastSubject && !this.baselines.has(this.layout.gidOf(subject.uid))) {
      // Remember the tiles before the user paints, so the first stroke sends a diff, not the whole map.
      void this.run(async () => {
        const got = await this.export(subject.uid);
        if (got && this.dirty === null) this.baselines.set(this.layout.gidOf(subject.uid), got.grid);
      });
    }
    this.lastSubject = subject?.uid ?? null;
  }

  /** Preview / project hand-over: send unsent painting now (resolves once it's sent). */
  async flushLocal(): Promise<void> {
    while (this.working) await sleep(30); // a capture or baseline export in progress
    if (this.dirty !== null && this.client.live) await this.capture();
  }

  reset() {
    this.baselines.clear();
    this.held.clear();
    this.dirty = null;
    this.lastSubject = null;
    this.fail(null);
  }

  private async run(job: () => Promise<void>) {
    if (this.working) return;
    this.working = true;
    try { await job(); }
    catch (e) { console.warn("[CC] tilemap sync:", e); }
    finally { this.working = false; }
  }

  private capture() {
    return this.run(async () => {
      const uid = this.dirty;
      this.lastCapture = performance.now();
      const midStroke = this.pointerDown;
      const doc = getActiveDoc();
      const sdk = getSdk();
      if (uid === null || !sdk || doc?.kind !== "layout") return;
      const inst = sdk.project.GetInstanceByUID(uid) as SdkWorldInstance | null;
      if (!inst || inst.GetLayout()?.GetName() !== doc.name) return void (this.dirty = null);
      const before = propsSubject();
      const got = await this.export(uid);
      if (before?.uid !== undefined && before.uid !== uid && propsSubject()?.uid !== before.uid) await this.access.selectInstance(before.uid);
      // Mid-stroke the map stays dirty: the rest of the stroke is sent by the next capture.
      if (this.dirty === uid && !(midStroke && this.pointerDown)) this.dirty = null;
      if (got && this.dirty !== uid) this.held.set(uid, got);
      if (!got) return this.fail("Your tilemap painting couldn't be read, so it wasn't shared. Paint again to retry, or have the host share the project.");
      this.fail(null);
      const { grid } = got;
      if (grid.w * grid.h > TILEMAP_MAX_CELLS) return this.fail(`This tilemap is too big to sync live (${grid.w}×${grid.h} tiles).`);
      const gid = this.layout.gidOf(uid);
      const base = this.baselines.get(gid);
      const cells = base ? diffTiles(base, grid) : null;
      this.baselines.set(gid, grid);
      if (cells && !cells.length) return;
      const op: TilemapOp = { k: "inst.tilemap", objectType: inst.GetObjectType().GetName(), layout: doc.name, gid, w: grid.w, h: grid.h };
      if (cells && cells.length < grid.tiles.length) op.cells = cells;
      else op.tiles = grid.tiles;
      this.client.submit(op);
    });
  }

  private fail(text: string | null) {
    if (text && text !== this.lastFailure) console.warn("[CC] tilemap sync:", text);
    this.lastFailure = text ?? "";
    this.ui.banner("tilemap-sync", text, "#FFC53D", text ? { label: "Dismiss", run: () => this.fail(null) } : undefined);
  }

  // ------------------------------------------------------------------ receiver
  async apply(op: TilemapOp, current: () => boolean): Promise<boolean> {
    const sdk = getSdk();
    const uid = this.layout.uidOf(op.gid);
    if (!sdk || uid === null) return false;
    const inst = sdk.project.GetInstanceByUID(uid) as SdkWorldInstance | null;
    if (!inst) return true; // deleted since
    if (inst.GetLayout()?.GetName() !== op.layout || inst.GetObjectType().GetName() !== op.objectType) return false;
    const before = propsSubject();
    const focus = document.activeElement as HTMLElement | null;
    const hide = h("style", {}, `${SEL.loadTilemapDialog} { opacity: 0 !important; }`);
    document.head.append(hide);
    const view = await this.showBar(uid, current);
    try {
      if (!view) return false;
      // What the map holds: as we last exported / loaded it, unless it was painted here since.
      const cached = this.dirty !== uid ? this.held.get(uid) : undefined;
      const mine = cached && cached.grid.w === op.w && cached.grid.h === op.h ? cached : await this.exportFrom(view.bar);
      if (!mine || !current()) return false;
      const want = applyTiles(mine.grid, op);
      if (!sameTiles(want, mine.grid)) {
        const text = withTiles(mine.text, want.tiles);
        this.held.delete(uid);
        if (!(await this.load(view.bar, text, inst, current))) return false;
        // The load dialog closed without an error: the map now holds `want` (each load writes the
        // whole map, so a later load would also repair this one).
        if (this.dirty !== uid) this.held.set(uid, { grid: want, text });
      } else if (!cached) this.held.set(uid, mine);
      // The room's state of this map now includes the change. Diff against it, not against our
      // export, so tiles painted here and not yet sent are still sent.
      const base = this.baselines.get(op.gid);
      if (base) this.baselines.set(op.gid, applyTiles(base, op));
      else if (this.dirty !== uid) this.baselines.set(op.gid, want);
      return true;
    } finally {
      view?.restore();
      hide.remove();
      if (current()) {
        if (before?.uid !== undefined && before.uid !== uid) await this.access.selectInstance(before.uid);
        else if (before && before.uid === undefined) this.access.selectObjectType(before.objectType);
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      }
    }
  }

  // ------------------------------------------------------------------ Tilemap bar
  /** Export a tilemap's tiles (selecting it and showing the Tilemap bar for a moment if needed). */
  private async export(uid: number): Promise<Export | null> {
    const view = await this.showBar(uid, () => true);
    if (!view) return null;
    try { return await this.exportFrom(view.bar); }
    finally { view.restore(); }
  }

  /** Make the Tilemap bar show `uid`. It shares a tab group with the Layers bar and only exists while
   *  its tab is active: switch to it, and `restore()` switches back. */
  private async showBar(uid: number, current: () => boolean): Promise<{ bar: Element; restore: () => void } | null> {
    let changed = false;
    if (tilemapBarSubject()?.uid !== uid) {
      // The Properties bar keeps showing a deselected object, but the Tilemap bar empties: select it.
      const selected = propsSubject()?.uid === uid && layoutHasSelection() !== false;
      if (!selected && !(await this.access.selectInstance(uid))) return null;
      if (!(await until(() => propsSubject()?.uid === uid, current, 1000))) return null;
      changed = true;
    }
    let restore = () => {};
    if (tilemapBarSubject()?.uid !== uid) {
      let tab: Element | undefined;
      await until(() => !!(tab = [...document.querySelectorAll(SEL.paneTab)].find((t) => +(SEL.tilemapTabTitle.exec(t.textContent?.trim() ?? "")?.[2] ?? -1) === uid)), current, 1000);
      if (!tab) return null;
      const prev = [...(tab.parentElement?.querySelectorAll(SEL.paneTab) ?? [])].find((t) => t !== tab && t.hasAttribute("active"));
      synthClick(tab);
      if (prev) restore = () => { if (prev.isConnected && !prev.hasAttribute("active")) synthClick(prev); };
      if (!(await until(() => tilemapBarSubject()?.uid === uid, current, 1000))) { restore(); return null; }
      changed = true;
    }
    // A bar that has just been shown or switched ignores its buttons for a moment (live test: the
    // export did nothing straight after the switch, and worked 100 ms later).
    if (changed) await sleep(150);
    const bar = tilemapBarSubject();
    if (!bar || bar.uid !== uid || !current()) { restore(); return null; }
    return { bar: bar.bar, restore };
  }

  private async exportFrom(bar: Element): Promise<Export | null> {
    const save = bar.querySelector(SEL.tilemapSave);
    if (!save) return null;
    // Takes ~0.1–1.2 s (a worker zips it). A click straight after the bar appears can be ignored, so
    // click again if nothing has come after 1.5 s; one catcher takes whichever export finishes.
    const zip = await catchDownload(".zip", () => (synthClick(save), true), 5000, 1500);
    if (!zip) return null;
    const tmx = await readZipEntry(await zip.arrayBuffer(), (n) => n.toLowerCase().endsWith(".tmx"));
    if (!tmx) return null;
    const text = new TextDecoder().decode(tmx);
    return { grid: parseTmx(text), text };
  }

  /** "Load tilemap from TMX file" with our TMX and the object's own tileset image. */
  private async load(bar: Element, tmx: string, inst: SdkWorldInstance, current: () => boolean): Promise<boolean> {
    const image = await inst.GetObjectType().GetImage?.()?.GetBlob();
    const button = bar.querySelector(SEL.tilemapLoad);
    if (!image || !button || !current()) return false;
    synthClick(button);
    const d = await waitOpen(SEL.loadTilemapDialog, current);
    if (!d) return false;
    try {
      const stem = `${inst.GetObjectType().GetName()}_${inst.GetUID()}`;
      const pick = (sel: string) => () => { const b = d.querySelector(sel); if (b) synthClick(b); };
      if (!(await provideFile(pick(SEL.loadTilemapMap), new File([tmx], `${stem}.tmx`)))) return false;
      if (!(await provideFile(pick(SEL.loadTilemapGraphics), new File([image], `${stem}.png`, { type: image.type || "image/png" })))) return false;
      const go = d.querySelector(SEL.loadTilemapGo) as HTMLButtonElement | null;
      const named = (sel: string) => !!d.querySelector(sel)?.textContent?.trim();
      if (!go || !(await until(() => !go.disabled && named(SEL.loadTilemapMapName) && named(SEL.loadTilemapGraphicsName), current))) return false;
      synthClick(go);
      return await until(() => !d.isConnected || !d.hasAttribute("open"), current, 3000);
    } finally {
      if (d.isConnected && d.hasAttribute("open")) {
        console.warn("[CC] tilemap load didn't finish:", (d as HTMLElement).innerText.replace(/\s+/g, " ").slice(-160));
        const cancel = d.querySelector(SEL.loadTilemapCancel) as HTMLElement | null;
        if (cancel) synthClick(cancel);
        else await closeOwnedDialog(d);
      }
    }
  }
}
