// Layout view collaboration: remote cursors + selection boxes (DOM overlay on the WebGL canvas),
// and instance transform sync through the SDK bridge addon (if the project includes it).
//
// Layout ↔ screen mapping (RESEARCH §6, spike S6 option A): the status bar shows the mouse position
// in layout coordinates. Pairing it with the pointer's client position gives an affine map
// client = o + layout * s, solved from two samples (s also cross-checked against "Zoom: N%").
import { textOn, type InstanceOp, type MemberState, type Transform } from "@cc/shared";
import type { CollabClient } from "../client.js";
import { SEL } from "../selectors.js";
import { h, isVisible, nextFrame, quiet, Smoother, throttle, uuid } from "../dom.js";
import { findLayoutPane, getActiveDoc, getObjectTypeNames } from "../editor.js";
import { activeLayoutView, layerZOrder, layoutHasSelection, selectedInstances, setInstanceUid, setLayerZOrder, type SdkLayoutView } from "../editorInternals.js";
import type { UI } from "../ui/ui.js";
import { cursorEl } from "./eventsheet.js";
import { getSdk, typeReady, type SdkBridge, type SdkLayer, type SdkLayout, type SdkWorldInstance } from "../sdk.js";
import { InstanceTracker, zOrderChanged, type TrackedInst } from "./instances.js";
import { probeActiveLayout } from "./layoutProbe.js";
import { ViewGeometry } from "./viewGeometry.js";
import { health } from "../health.js";
import { diffProps, discoverIds, readProps, writeProps } from "./props.js";
import { isDrag, marqueeRect, pointInQuad } from "./marquee.js";
import { fitView, layoutToScreen, perspectiveScale, projectPoint, solveMap, type AxisSample, type Sample } from "./viewmap.js";

const makeColor = (r: number, g: number, b: number, a: number) => {
  const C = (globalThis as { SDK?: { Color?: new (r: number, g: number, b: number, a: number) => unknown } }).SDK?.Color;
  return C ? new C(r, g, b, a) : { r, g, b, a };
};

interface ViewMap {
  ox: number;
  oy: number;
  s: number;
  ts: number;
}

export class LayoutSync {
  /** D32: a DOM adapter may attempt real deletes; the marker stays until SDK removal is seen. */
  onRemoteDelete: ((layout: string, gid: string, who: string) => void) | null = null;
  onRemoteLayer: ((layout: string, gid: string, layer: string, who: string) => void) | null = null;
  private maps = new Map<string, ViewMap>();
  /** measured layout margins (exact mapping), recent samples, and this frame's view of each layout */
  /** margins (layout units) and the real zoom measured at the shown zoom `shown` (see fitView) */
  private margins = new Map<string, { x: number; y: number; shown: number; zoom: number }>();
  private marginSamples = new Map<string, { shown: number; xs: AxisSample[]; ys: AxisSample[] }>();
  /** This frame's view of each visible layout. `api`: Construct's own layout → canvas mapping (the active
   *  layout view, exact at any scroll / zoom / layout setting); otherwise margins measured from mouse samples. */
  private view = new Map<string, {
    zoom: number; cl: number; ct: number; cw: number; ch: number;
    api?: { lv: SdkLayoutView; ox: number; oy: number; dpr: number; mode: string };
    mx?: number; my?: number; left?: number; top?: number; sl?: number; st?: number;
  }>();
  /** project / layout / layer drawing settings (D43), from the shared project file + settings edits */
  readonly geometry = new ViewGeometry();
  private samples = new Map<string, Sample[]>();
  private overlay: HTMLElement;
  private tracker: InstanceTracker;
  private layouts = new Map<string, SdkLayout>(); // ILayout objects seen via instances or the drop probe
  private raw = new Map<number, SdkWorldInstance>(); // instances on the active layout (last poll)
  private smooth = new Smoother();
  private mySelUid: number | null = null;
  // property sync (🧪): discovered property IDs per object type, last values of the selected instance
  private propIds = new Map<string, Set<string>>();
  private propLabelsKey = "";
  private propDiscoverAt = 0;
  /** the selected instances' plugin property values at the last scan, by UID */
  private selProps = new Map<number, Record<string, unknown>>();
  /** "layout\u0000layer" → its instances bottom → top (gids) as last seen or applied */
  private zOrders = new Map<string, string[]>();
  // layout drift / late join (D17)
  private publishedDigest = "";
  private layoutDrift: { key: string; since: number } | null = null;
  private lastSnapshotSent = new Map<string, number>();
  private lastConflictToast = 0;
  private pointerDown = false;
  private lastPoll = 0;
  /** a full scan is due at this time (the user just did something: D60) */
  private dirtyAt = 0;
  /** read the selected instances every frame until then (a key held, a gizmo…) */
  private hotUntil = 0;
  private lastLayoutInput = 0;
  /** object types whose GetAllInstances throws (single-global plugins): skipped when scanning */
  private noInstances = new Set<string>();
  // local box selection being dragged (see marquee.ts)
  private drag: { layout: string; lx: number; ly: number; cx: number; cy: number; box: boolean | null; sent: boolean } | null = null;

  constructor(
    private client: CollabClient,
    private ui: UI,
  ) {
    this.overlay = h("div", { className: "cc-layer" });
    ui.root.append(this.overlay);
    // Creator id for instances made this session: collab user + per-tab nonce (no ":" allowed).
    this.tracker = new InstanceTracker(`${client.settings.userId.replace(/[^\w-]/g, "").slice(0, 12)}.${uuid().slice(0, 6)}`);
    this.installCursor();
    client.on("op", (op, sid) => {
      if (op.k.startsWith("inst.") && op.k !== "inst.tilemap") this.applyRemote(op as InstanceOp, sid);
    });
    // Errors here used to be swallowed silently, which hid a bug that broke layout sync entirely.
    // Now: warn once per distinct error, and turn the feature off (red banner) if it keeps failing.
    const warned = new Set<string>();
    let failures = 0;
    const loop = () => {
      try {
        this.draw();
        this.poll();
        failures = 0;
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (!warned.has(msg)) {
          warned.add(msg);
          console.warn("[CC] layout sync error:", e);
        }
        if (++failures > 600) health.fail("layout", `layout sync keeps failing (${msg})`, 1);
      }
      requestAnimationFrame(loop); // poll() is time-gated itself
    };
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------------ mapping + local cursor
  private statusOf(pane: Element) {
    const mouse = pane.querySelector(SEL.layoutStatusMouse)?.textContent ?? "";
    const m = /\((-?[\d.]+),\s*(-?[\d.]+)\)/.exec(mouse);
    const z = /Zoom:\s*([\d.]+)%/.exec(pane.querySelector(SEL.layoutStatus)?.textContent ?? "");
    return { lx: m ? +m[1] : NaN, ly: m ? +m[2] : NaN, zoom: z ? +z[1] / 100 : NaN };
  }

  private installCursor() {
    const send = throttle((layout: string, x: number, y: number) => {
      this.client.setPresence({ cursor: { space: "layout", layout, x, y } });
    }, 25);
    const onMove = async (e: PointerEvent) => {
      if (!health.enabled("layout")) return;
      const t = e.target as Element;
      const area = t.closest?.(SEL.layoutScroll) ?? t.closest?.(SEL.layoutCanvasWrap);
      const pane = area?.closest(SEL.layoutPane);
      if (!pane) return;
      const layout = pane.querySelector(SEL.paneCaptionText)?.textContent?.trim();
      if (!layout) return;
      const cx = e.clientX, cy = e.clientY;
      // D60: Construct's own mapping, no waiting for its status bar to update.
      const exact = this.clientToLayout(layout, cx, cy);
      if (exact && this.client.live) {
        this.lastLayoutInput = performance.now();
        send(layout, exact.x, exact.y);
        const d = this.drag;
        if (d && d.layout === layout && d.box && (d.sent || isDrag(d.cx, d.cy, cx, cy))) {
          d.sent = true;
          sendBox(layout, d.lx, d.ly, exact.x, exact.y);
        }
        return;
      }
      await nextFrame(); // let Construct update its status bar
      const st = this.statusOf(pane);
      if (!Number.isFinite(st.lx)) {
        // the pointer is over the layout, so the status bar must show "Mouse: (x, y)"
        health.fail("layout", "layout status bar mouse position not found", 40);
        return;
      }
      health.ok("layout");
      this.lastLayoutInput = performance.now();
      this.addSample(layout, { cx, cy, lx: st.lx, ly: st.ly }, st.zoom);
      // exact mapping: measure the layout's margins from this sample (see viewmap.ts)
      const sc = pane.querySelector(SEL.layoutScroll) as HTMLElement | null;
      if (sc && Number.isFinite(st.zoom) && st.zoom > 0) {
        const r = sc.getBoundingClientRect();
        // Samples from another zoom level are dropped: they put boxes 40 px off (live test).
        let set = this.marginSamples.get(layout);
        if (!set || set.shown !== st.zoom) this.marginSamples.set(layout, (set = { shown: st.zoom, xs: [], ys: [] }));
        set.xs.push([st.lx, cx - r.left + sc.scrollLeft]);
        set.ys.push([st.ly, cy - r.top + sc.scrollTop]);
        if (set.xs.length > 15) {
          set.xs.shift();
          set.ys.shift();
        }
        const fit = fitView(set.xs, set.ys, st.zoom);
        if (fit) this.margins.set(layout, { x: fit.mx, y: fit.my, shown: st.zoom, zoom: fit.zoom });
      }
      if (!this.client.live) return;
      send(layout, st.lx, st.ly);
      // box selection: share the rectangle while the drag lasts
      const d = this.drag;
      if (d && d.layout === layout && d.box && (d.sent || isDrag(d.cx, d.cy, cx, cy))) {
        d.sent = true;
        sendBox(layout, d.lx, d.ly, st.lx, st.ly);
      }
    };
    const sendBox = throttle((layout: string, x1: number, y1: number, x2: number, y2: number) => {
      if (this.drag?.sent) this.client.setPresence({ marquee: { layout, x1, y1, x2, y2 } });
    }, 25);
    const endDrag = () => {
      const d = this.drag;
      this.drag = null;
      // after the throttle's last call, so the box doesn't come back
      if (d?.sent) setTimeout(() => this.client.setPresence({ marquee: null }), 60);
    };
    // D60: what the user does is sent at once, not at the next poll. A press, key, wheel or value
    // change asks for a full scan on the next frame (Construct has applied it by then); keys and
    // presses also read the selected instances every frame for a moment (nudges, held keys).
    const soon = (hot: number) => (e: Event) => {
      if (!e.isTrusted) return;
      // Typing in a text box changes nothing on the layout until it's committed ("change").
      if (e.type.startsWith("key") && (e.target as Element | null)?.closest?.("input, textarea, [contenteditable], .monaco-editor")) return;
      const now = performance.now();
      this.dirtyAt = this.dirtyAt ? Math.min(this.dirtyAt, now + 16) : now + 16;
      if (hot) this.hotUntil = Math.max(this.hotUntil, now + hot);
    };
    for (const t of ["pointerup", "keyup", "change"]) document.addEventListener(t, soon(0), { capture: true, passive: true });
    document.addEventListener("keydown", soon(400), { capture: true, passive: true });
    document.addEventListener("pointermove", (e) => quiet(onMove(e)), { passive: true });
    document.addEventListener("wheel", (e) => quiet(onMove(e as unknown as PointerEvent)), { passive: true });
    document.addEventListener("pointerdown", (e) => {
      const t = e.target as Element;
      const area = t.closest?.(SEL.layoutScroll) ?? t.closest?.(SEL.layoutCanvasWrap);
      if (!area) return;
      this.pointerDown = true;
      // Only a plain left-button drag can be a box selection (middle/right/space-drag pan or menu).
      if (!e.isTrusted || e.button !== 0 || !this.client.live) return;
      const pane = area.closest(SEL.layoutPane);
      const layout = pane?.querySelector(SEL.paneCaptionText)?.textContent?.trim();
      if (!pane || !layout) return;
      const exact = this.clientToLayout(layout, e.clientX, e.clientY);
      const st = exact ? { lx: exact.x, ly: exact.y, zoom: this.view.get(layout)?.zoom ?? NaN } : this.statusOf(pane);
      if (!Number.isFinite(st.lx)) return;
      const d = (this.drag = { layout, lx: st.lx, ly: st.ly, cx: e.clientX, cy: e.clientY, box: null as boolean | null, sent: false });
      quiet(this.classifyDrag(d, st.zoom));
    }, true);
    for (const t of ["pointerup", "pointercancel"])
      document.addEventListener(t, () => {
        this.pointerDown = false;
        endDrag();
      }, true);
    window.addEventListener("blur", endDrag);
  }

  /** Box selection or moving/resizing an object? Decided once per drag. */
  private async classifyDrag(d: NonNullable<LayoutSync["drag"]>, zoom: number) {
    const sdk = getSdk();
    if (sdk && this.raw.size && getActiveDoc()?.name === d.layout) {
      // Exact: is the press on an instance, or on the selected instance's resize handles?
      const handle = 10 / (Number.isFinite(zoom) && zoom > 0 ? zoom : 1); // ~10 screen px
      const sel = this.mySelUid;
      let onObject = false;
      for (const [uid, inst] of this.raw) {
        const q = quadArr(inst);
        if (!q) continue;
        const z = zOf(inst);
        const lay = inst.GetLayer?.()?.GetName();
        const lg = lay ? this.geometry.layer(d.layout, lay) : null;
        // Elevated or parallax-shifted objects: test where they appear on screen.
        const moved = z !== 0 || (!!lg?.inEditor && (lg.px !== 1 || lg.py !== 1));
        const pts = moved ? [0, 2, 4, 6].map((k) => this.toScreen(d.layout, q[k], q[k + 1], z, lay)) : null;
        const hit = !pts ? pointInQuad(q, d.lx, d.ly, uid === sel ? handle : 0)
          : pts.every((p) => p) && pointInQuad(pts.flatMap((p) => [p!.x, p!.y]), d.cx, d.cy, uid === sel ? 10 : 0);
        if (hit) {
          onObject = true;
          break;
        }
      }
      d.box = !onObject;
      return;
    }
    // Without the addon: pressing on an object selects it (the properties bar shows its UID);
    // pressing on empty space clears the selection. (Ctrl/Shift box-adding isn't detected here.)
    await nextFrame();
    await nextFrame();
    if (this.drag === d) d.box = this.selectedUid() === null;
  }

  private addSample(layout: string, s: Sample, zoom: number) {
    const map = solveMap(this.samples.get(layout) ?? [], s, zoom);
    this.samples.set(layout, map.samples);
    this.maps.set(layout, { s: map.s, ox: map.ox, oy: map.oy, ts: performance.now() });
  }

  /** Layout → screen. Exact (scroll container + margins + zoom) once the margins are measured; follows
   *  scrolling and zooming instantly. Falls back to the mouse-sample estimate before that. */
  private toClient(layout: string, x: number, y: number) {
    const v = this.view.get(layout);
    if (v?.api) {
      try {
        const [dx, dy] = v.api.lv.LayoutToClientDevice(x, y);
        if (Number.isFinite(dx) && Number.isFinite(dy)) return { x: v.api.ox + dx / v.api.dpr, y: v.api.oy + dy / v.api.dpr, s: v.zoom };
      } catch { /* fall through */ }
    }
    if (v && v.mx !== undefined) return { x: layoutToScreen(x, v.mx, v.zoom, v.left!, v.sl!), y: layoutToScreen(y, v.my!, v.zoom, v.top!, v.st!), s: v.zoom };
    const m = this.maps.get(layout);
    return m ? { x: m.ox + x * m.s, y: m.oy + y * m.s, s: m.s } : null;
  }

  /** Layout point on an object (its layer, total Z elevation `z`) → screen, where Construct draws it
   *  (owner: boxes should be exact). Measured r506.4 (RESEARCH "Owner round 4"):
   *  - a layer with "Parallax in editor" on is shifted by (1 − parallax) × (view centre − viewport / 2);
   *  - with Projection: Perspective, objects above Z = 0 are magnified about the vanishing point.
   *  Null if it can't be placed. */
  private toScreen(layout: string, x: number, y: number, z: number, layer?: string): { x: number; y: number } | null {
    const v = this.view.get(layout);
    const lg = layer ? this.geometry.layer(layout, layer) : null;
    if (v && lg?.inEditor && (lg.px !== 1 || lg.py !== 1)) {
      const c = this.viewCentre(layout);
      if (c) {
        const vp = this.geometry.viewport;
        x += (1 - lg.px) * (c.x - vp.w / 2);
        y += (1 - lg.py) * (c.y - vp.h / 2);
      }
    }
    const p = this.toClient(layout, x, y);
    if (!p || !z || !v || v.api?.mode === "3d") return p; // 3D view: Construct's camera, Z not modelled
    const lay = this.geometry.layout(layout);
    if (lay.projection !== "perspective") return p;
    const k = perspectiveScale(v.ch, v.zoom, z, this.geometry.fov);
    return k === null ? null : projectPoint(p.x, p.y, v.cl + lay.vpX * v.cw, v.ct + lay.vpY * v.ch, k);
  }

  /** The view's centre in layout units (for "Parallax in editor"): the mapping is linear in a 2D view. */
  private viewCentre(layout: string): { x: number; y: number } | null {
    const v = this.view.get(layout);
    const a = this.toClient(layout, 0, 0), b = this.toClient(layout, 1000, 1000);
    if (!v || !a || !b || b.x === a.x || b.y === a.y) return null;
    return { x: ((v.cl + v.cw / 2 - a.x) * 1000) / (b.x - a.x), y: ((v.ct + v.ch / 2 - a.y) * 1000) / (b.y - a.y) };
  }

  /** Once per frame: each visible layout's scroll, position and zoom (for toClient). */
  private readViews() {
    this.view.clear();
    const active = activeLayoutView();
    for (const pane of document.querySelectorAll(SEL.layoutPane)) {
      const layout = pane.querySelector(SEL.paneCaptionText)?.textContent?.trim();
      if (!layout) continue;
      const canvas = pane.querySelector(SEL.layoutCanvas);
      if (active?.layout === layout && canvas) {
        // Exact: Construct's own mapping (owner: boxes were still offset with the measured one).
        try {
          const c = canvas.getBoundingClientRect();
          const zoom = active.view.GetZoomFactor();
          if (c.width > 0 && zoom > 0) {
            this.view.set(layout, { zoom, cl: c.left, ct: c.top, cw: c.width, ch: c.height, api: { lv: active.view, ox: c.left, oy: c.top, dpr: devicePixelRatio || 1, mode: active.view.GetViewMode() } });
            continue;
          }
        } catch { /* measured mapping below */ }
      }
      const mg = this.margins.get(layout);
      const sc = pane.querySelector(SEL.layoutScroll) as HTMLElement | null;
      if (!mg || !sc) continue;
      const shown = this.statusOf(pane).zoom;
      if (!Number.isFinite(shown) || shown <= 0) continue;
      // The measured zoom while the readout is unchanged; margins don't depend on the zoom.
      const zoom = mg.shown === shown ? mg.zoom : shown;
      const r = sc.getBoundingClientRect();
      // the canvas: its centre is the vanishing point (default 50 %, 50 %), its height sets the camera
      const c = (pane.querySelector(SEL.layoutCanvasWrap) ?? sc).getBoundingClientRect();
      this.view.set(layout, { mx: mg.x, my: mg.y, zoom, left: r.left, top: r.top, sl: sc.scrollLeft, st: sc.scrollTop, cl: c.left, ct: c.top, cw: c.width, ch: c.height });
    }
  }

  // ------------------------------------------------------------------ overlay
  private draw() {
    this.readViews(); // also used by the box-selection hit test
    // Nothing to draw (alone, no ✕ markers): don't rebuild the overlay every frame.
    if (!this.client.live || !health.enabled("layout") || (!this.client.members.size && !this.tracker.pendingDeletes.size)) {
      if (this.overlay.childElementCount) this.overlay.replaceChildren();
      return;
    }
    this.overlay.replaceChildren();
    for (const pane of document.querySelectorAll(SEL.layoutPane)) {
      const wrap = pane.querySelector(SEL.layoutScroll) ?? pane.querySelector(SEL.layoutCanvasWrap);
      if (!wrap || !isVisible(wrap)) continue;
      const layout = pane.querySelector(SEL.paneCaptionText)?.textContent?.trim();
      if (!layout || (!this.maps.has(layout) && !this.view.has(layout))) continue;
      const wr = wrap.getBoundingClientRect();
      const layer = h("div", { className: "cc-layer" });
      layer.style.cssText = `left:${wr.left}px;top:${wr.top}px;width:${wr.width}px;height:${wr.height}px`;
      this.drawPendingDeletes(layout, layer, wr);
      for (const m of this.client.members.values()) this.drawMember(m, layout, layer, wr);
      if (layer.childElementCount) this.overlay.append(layer);
    }
  }

  private drawMember(m: MemberState, layout: string, layer: HTMLElement, wr: DOMRect) {
    const p = m.presence;
    const color = m.user.color;
    // box selection in progress (axis-aligned in layout coordinates, like Construct's own)
    const mq = p.marquee;
    if (mq?.layout === layout) {
      const a = this.toClient(layout, mq.x1, mq.y1);
      const b = this.toClient(layout, mq.x2, mq.y2);
      if (a && b) {
        const r = marqueeRect(a.x - wr.left, a.y - wr.top, b.x - wr.left, b.y - wr.top);
        const box = h("div", { className: "cc-marquee" });
        box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
        box.style.setProperty("--c", color);
        layer.append(box);
      }
    }
    // selection boxes (quads sent by the selecting user, in layout coordinates)
    if (p.selLayout?.layout === layout && p.selLayout.quads) {
      p.selLayout.quads.forEach((q, i) => {
        const z = p.selLayout!.zs?.[i] ?? 0;
        const lay = p.selLayout!.layers?.[i];
        const pts = [0, 2, 4, 6].map((k) => this.toScreen(layout, q[k], q[k + 1], z, lay));
        if (pts.some((x) => !x)) return;
        const [a, b, , d] = pts as { x: number; y: number }[];
        const w = Math.hypot(b.x - a.x, b.y - a.y);
        const hh = Math.hypot(d.x - a.x, d.y - a.y);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const box = h("div", { className: "cc-selbox" });
        box.style.cssText = `left:${a.x - wr.left}px;top:${a.y - wr.top}px;width:${w}px;height:${hh}px;transform:rotate(${ang}rad)`;
        box.style.setProperty("--c", color);
        if (i === 0) {
          const t = h("span", { className: "cc-seltag" }, m.user.name);
          t.style.setProperty("--c", color);
          t.style.setProperty("--tc", textOn(color));
          box.append(t);
        }
        layer.append(box);
      });
    }
    const c = p.cursor;
    if (c && c.space === "layout" && c.layout === layout) {
      const pt = this.toClient(layout, c.x, c.y);
      if (pt) {
        const s = this.smooth.step(`${m.sessionId}:${layout}`, pt.x - wr.left, pt.y - wr.top);
        layer.append(cursorEl(m.user.name, color, s.x, s.y, !!p.idle));
      }
    }
  }

  // ------------------------------------------------------------------ instance sync (SDK bridge)
  /** The selected instance. The Properties bar keeps showing the last object after a deselect, so
   *  the layout view is asked first (`propsBar`: what the Properties bar shows, selected or not). */
  private selectedUid(propsBar = false): number | null {
    if (!propsBar && layoutHasSelection() === false) return null;
    const bar = document.querySelector(SEL.propertiesBar);
    if (!bar) return null;
    for (const row of bar.querySelectorAll(SEL.propRow)) {
      if (row.querySelector(SEL.propName)?.textContent?.trim() !== "UID") continue;
      const v = row.querySelector(SEL.propValue);
      const n = parseInt((v?.querySelector("input") as HTMLInputElement | null)?.value ?? v?.textContent ?? "", 10);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  /** All world instances on `layout`, plus a cache of the ILayout objects we come across. */
  private instancesOn(sdk: SdkBridge, layout: string): { list: TrackedInst[]; raw: Map<number, SdkWorldInstance> } {
    const list: TrackedInst[] = [];
    const raw = new Map<number, SdkWorldInstance>();
    for (const name of getObjectTypeNames()) {
      if (this.noInstances.has(name)) continue;
      const ot = sdk.project.GetObjectTypeByName(name);
      if (!ot?.GetAllInstances) continue;
      let all: SdkWorldInstance[];
      try {
        all = ot.GetAllInstances() as SdkWorldInstance[];
      } catch {
        // Single-global types (our own Construct Collab object, 3D camera, …) throw
        // "unexpected type" here (verified r506.4). They have no layout instances: skip them.
        this.noInstances.add(name);
        continue;
      }
      for (const i of all) {
        const lay = i.GetLayout?.();
        if (!lay) continue;
        this.layouts.set(lay.GetName(), lay);
        if (lay.GetName() !== layout) continue;
        const uid = i.GetUID();
        raw.set(uid, i);
        list.push({ uid, layout, layer: i.GetLayer?.()?.GetName() ?? "", objectType: name, t: readT(i) });
      }
    }
    return { list, raw };
  }

  private lastSelKey = "";
  /** True while a downloaded project replaces the open one (projectShare.openFile): no scans and no
   * remote ops. The room replays everything after the capture (rejoinFrom), so nothing is lost; without
   * this, creates queued for the OLD project were applied to the new one as duplicates (live test). */
  suspended = false;

  private poll() {
    if (this.suspended) return;
    const sdk = getSdk();
    const doc = getActiveDoc();
    if (!sdk || !this.client.live || !doc || !health.enabled("layout")) return;
    const now = performance.now();
    // Another tab in front (an event sheet, a script…) while the Properties bar still shows an
    // instance: its plugin properties are still shared (sync audit: only the layout tick sent them).
    if (doc.kind !== "layout") {
      if (now - this.lastPoll < 400) return;
      this.lastPoll = now;
      const barUid = this.selectedUid(true);
      const bi = barUid !== null ? (sdk.project.GetInstanceByUID(barUid) as SdkWorldInstance | null) : null;
      const lay = bi?.GetLayout?.()?.GetName?.();
      if (bi && lay) this.syncSelectedProps(lay, [bi]);
      return;
    }
    // D60 hot path: while the user presses on the layout or holds a key, the selected instances
    // are read every frame and their changes sent at once (a full scan reads every instance).
    if (this.pointerDown || now < this.hotUntil) this.fastScan(sdk, doc.name);
    // Full scans: right after the user did something, else every 250 ms while they work on the
    // layout and every 500 ms otherwise (catches remote-driven and other changes).
    const busy = this.pointerDown || now - this.lastLayoutInput < 1500;
    const due = (this.dirtyAt && now >= this.dirtyAt) || now - this.lastPoll >= (busy ? 250 : 500);
    if (!due) return;
    this.dirtyAt = 0;
    this.lastPoll = now;

    const uid = this.selectedUid();
    this.mySelUid = uid;
    const inst = uid !== null ? (sdk.project.GetInstanceByUID(uid) as SdkWorldInstance | null) : null;
    this.shareSelection(doc.name, uid !== null ? selectedInstances() ?? (inst ? [inst] : []) : []);

    // create / delete / transform diff for the active layout
    if (!findLayoutPane(doc.name)) return;
    const { list, raw } = this.instancesOn(sdk, doc.name);
    this.raw = raw;
    const barUid = this.selectedUid(true); // its property edits still apply after a deselect
    // Several selected: the Properties bar edits them all at once (owner round 8).
    const many = selectedInstances();
    const targets = many && many.length > 1 ? many
      : [barUid === uid ? inst : barUid !== null ? (sdk.project.GetInstanceByUID(barUid) as SdkWorldInstance | null) : null].filter((x): x is SdkWorldInstance => !!x);
    this.syncSelectedProps(doc.name, targets);
    // Layer changes first (owner round 5): a renamed layer must reach others before anything that
    // refers to its new name, and its instances didn't move.
    this.beforeScan?.(doc.name);
    const ops = this.tracker.scan(doc.name, list);
    for (const op of ops) {
      if (op.k === "inst.create") {
        // carry the new instance's properties along (IDs known for its type so far)
        const ids = this.propIds.get(op.objectType);
        const ri = raw.get(this.tracker.uidOf(op.gid) ?? -1);
        if (ids?.size && ri) op.props = readProps(ri, ids);
      }
      this.client.submit(op);
    }
    this.retryPendingCreates();
    this.scanZOrder(doc.name, raw.size);
    this.probeEmptyLayout(doc.name);
    if (!ops.length && !this.pointerDown && !this.pendingCreates.length) this.checkLayoutDrift(doc.name, list);
  }

  private probing = false;
  private lastProbe = new Map<string, number>();
  /** Creates are waiting for the open layout but no instance on it has shown us its ILayout (it's
   *  empty): get it from Construct's file-drop handler instead (D39). */
  private probeEmptyLayout(name: string) {
    if (this.probing || this.layouts.has(name) || this.pointerDown || !this.pendingCreates.some((p) => p.op.layout === name)) return;
    if (document.querySelector(SEL.openDialog)) return; // a modal open: Construct may ignore the drop
    if (Date.now() - (this.lastProbe.get(name) ?? 0) < 3000) return;
    this.lastProbe.set(name, Date.now());
    this.probing = true;
    quiet(
      probeActiveLayout()
        .then((lay) => {
          // Only the layout we asked about, and only if it's still the open one.
          if (!lay || lay.GetName() !== name || this.suspended || getActiveDoc()?.name !== name) return;
          this.layouts.set(name, lay);
          this.retryPendingCreates();
        })
        .finally(() => (this.probing = false)),
    );
  }

  /** Labels of the plugin's own "Properties" section (Text, Font, Size…). Common rows (position,
   *  size, angle…) are synced as transforms; instance variables, behaviors and effects aren't
   *  reachable through the SDK (verified r506.4: "invalid property id"). */
  private propertyLabels(): string[] {
    const bar = document.querySelector(SEL.propertiesBar);
    if (!bar) return [];
    const out: string[] = [];
    let inProps = false;
    for (const row of bar.querySelectorAll(SEL.propRow)) {
      if (row.classList.contains("propertyGroup")) {
        inProps = /^\s*properties\s*$/i.test(row.querySelector(SEL.propName)?.textContent || row.textContent || "");
        continue;
      }
      const label = inProps ? row.querySelector(SEL.propName)?.textContent?.trim() : "";
      if (label) out.push(label);
    }
    return out;
  }

  /** Discover property IDs for the selected instances' types, and share their property edits. */
  private syncSelectedProps(layout: string, insts: SdkWorldInstance[]) {
    const next = new Map<number, Record<string, unknown>>();
    const labels = insts.length ? this.propertyLabels() : [];
    for (const inst of insts) {
      if (!inst.GetPropertyValue) continue;
      const uid = inst.GetUID();
      const type = inst.GetObjectType?.()?.GetName?.();
      if (!type) continue;
      const lkey = type + "|" + labels.join("|");
      // Discovery can come up empty (owner round 12: a Sprite's properties never synced; asking
      // again later found them all), so an empty result is retried every 2 s, not kept for good.
      const retry = labels.length > 0 && !this.propIds.get(type)?.size && performance.now() - this.propDiscoverAt > 2000;
      if (lkey !== this.propLabelsKey || retry) {
        this.propLabelsKey = lkey;
        this.propDiscoverAt = performance.now();
        const ids = this.propIds.get(type) ?? new Set<string>();
        for (const id of discoverIds(inst, labels, false)) ids.add(id);
        this.propIds.set(type, ids);
      }
      const ids = this.propIds.get(type);
      if (!ids?.size) continue;
      const values = readProps(inst, ids);
      const before = this.selProps.get(uid);
      if (before) {
        const changed = diffProps(before, values);
        if (changed) this.client.submit({ k: "inst.props", layout, gid: this.tracker.gidOf(uid), props: changed });
      }
      next.set(uid, values);
    }
    this.selProps = next;
  }

  /** Z order (owner round 8): each layer's instances bottom → top; a change is sent as the whole list. */
  private scanZOrder(layout: string, count: number) {
    const lay = this.layouts.get(layout);
    if (!lay || !count) return;
    let layers: SdkLayer[];
    try { layers = lay.GetAllLayers(); } catch { return; }
    for (const layer of layers) {
      const order = layerZOrder(layer, true);
      if (!order) continue;
      const key = layout + "\u0000" + layer.GetName();
      const gids = order.map((i) => this.tracker.gidOf(i.GetUID()));
      const prev = this.zOrders.get(key);
      this.zOrders.set(key, gids);
      if (!prev || !zOrderChanged(prev, gids)) continue;
      this.client.submit({ k: "inst.zorder", layout, layer: layer.GetName(), gids });
    }
  }

  private applyZOrder(op: Extract<InstanceOp, { k: "inst.zorder" }>) {
    const sdk = getSdk();
    const layer = this.layouts.get(op.layout)?.GetAllLayers().find((l) => l.GetName() === op.layer);
    if (!sdk || !layer) return;
    const target: SdkWorldInstance[] = [];
    const cur = layerZOrder(layer, true);
    if (!cur) return;
    const here = new Map(cur.map((i) => [i.GetUID(), i]));
    for (const gid of op.gids) {
      const uid = this.tracker.uidOf(gid);
      const i = uid !== null ? here.get(uid) : undefined;
      if (i) target.push(i);
    }
    if (!setLayerZOrder(layer, target)) console.warn("[CC] couldn't apply the Z order of", op.layer);
    // what we now have, so it isn't sent back
    const now = layerZOrder(layer, true);
    if (now) this.zOrders.set(op.layout + "\u0000" + op.layer, now.map((i) => this.tracker.gidOf(i.GetUID())));
  }

  /** Publish our layout digest; if the host sees a lasting mismatch with someone, it sends a snapshot. */
  private checkLayoutDrift(layout: string, list: TrackedInst[]) {
    const d = { layout, seq: this.client.head, ...this.tracker.digest(list) };
    const key = JSON.stringify(d);
    if (key !== this.publishedDigest) {
      this.publishedDigest = key;
      this.client.setPresence({ layoutDigest: d });
    }
    if (this.client.role !== "host") return;
    const other = [...this.client.members.values()].find((m) => {
      const o = m.presence.layoutDigest;
      return o && o.layout === layout && o.seq === d.seq && o.hash !== d.hash;
    });
    if (!other) {
      this.layoutDrift = null;
      return;
    }
    const dkey = `${layout}|${d.seq}|${other.sessionId}`;
    if (this.layoutDrift?.key !== dkey) this.layoutDrift = { key: dkey, since: Date.now() };
    const now = Date.now();
    if (now - this.layoutDrift.since < 4000 || now - (this.lastSnapshotSent.get(layout) ?? 0) < 20_000) return;
    this.lastSnapshotSent.set(layout, now);
    console.debug("[CC] layout drift with", other.user.name, "on", layout, "→ sending snapshot");
    const sdk = getSdk();
    const insts = list.map((i) => {
      const snap = this.tracker.snapshotOf(i);
      const ids = this.propIds.get(i.objectType);
      const ri = sdk?.project.GetInstanceByUID(i.uid) as SdkWorldInstance | null;
      if (ids?.size && ri) snap.props = readProps(ri, ids);
      return snap;
    });
    this.client.submit({ k: "inst.snapshot", layout, insts });
  }

  /** Make our copy of a layout match the host's snapshot. */
  private applySnapshot(sdk: SdkBridge, op: Extract<InstanceOp, { k: "inst.snapshot" }>, who: string) {
    const { list, raw } = this.instancesOn(sdk, op.layout);
    if (!this.tracker.isBaselined(op.layout)) this.tracker.scan(op.layout, list);
    const plan = this.tracker.reconcile(list, op.insts);
    for (const mv of plan.move) {
      const inst = raw.get(mv.uid);
      if (inst) this.setTransform(inst, mv.t);
    }
    for (const change of plan.layers)
      this.onRemoteLayer?.(op.layout, this.tracker.gidOf(change.uid), change.layer, who);
    for (const sn of op.insts) {
      const uid = this.tracker.uidOf(sn.gid);
      const inst = uid !== null ? raw.get(uid) : undefined;
      if (inst && sn.props) writeProps(inst, sn.props, makeColor);
    }
    for (const c of plan.create)
      this.applyCreate(sdk, { k: "inst.create", layout: op.layout, layer: c.layer, gid: c.gid, objectType: c.objectType, t: c.t, props: c.props }, who);
    for (const uid of plan.remove) {
      this.tracker.markRemoteDelete(uid, `${who} (resync)`, op.layout);
      this.onRemoteDelete?.(op.layout, this.tracker.gidOf(uid), who);
    }
    const n = plan.move.length + plan.layers.length + plan.create.length + plan.remove.length;
    if (n)
      this.ui.toast(
        `"${op.layout}" was brought in line with ${who}'s copy: ${plan.move.length} moved, ${plan.layers.length} layer changes queued, ${plan.create.length} added${plan.remove.length ? `, ${plan.remove.length} deletions pending` : ""}.`,
        "#FFC53D",
        7000,
      );
  }

  private setTransform(inst: SdkWorldInstance, t: Partial<Transform>) {
    writeT(inst, t);
    this.tracker.noteApplied(inst.GetUID(), readT(inst)); // echo suppression
  }

  private applyRemote(op: InstanceOp, sid: string) {
    const sdk = getSdk();
    if (!sdk || this.suspended) return;
    const who = this.client.members.get(sid)?.user.name ?? "A collaborator";
    if (op.k === "inst.create") return this.applyCreate(sdk, op, who);
    if (op.k === "inst.snapshot") return this.applySnapshot(sdk, op, who);
    if (op.k === "inst.zorder") return this.applyZOrder(op);
    const uid = this.tracker.uidOf(op.gid);
    if (op.k === "inst.layer") return this.onRemoteLayer?.(op.layout, op.gid, op.layer, who);
    if (op.k === "inst.props") {
      const target = uid !== null ? (sdk.project.GetInstanceByUID(uid) as SdkWorldInstance | null) : null;
      if (!target || uid === null) return;
      writeProps(target, op.props, makeColor);
      const seen = uid !== null ? this.selProps.get(uid) : undefined;
      if (seen) this.selProps.set(uid!, { ...seen, ...op.props }); // no echo
      return;
    }
    const inst = uid !== null ? (sdk.project.GetInstanceByUID(uid) as SdkWorldInstance | null) : null;
    if (op.k === "inst.delete") {
      if (!inst || uid === null) return;
      // Mark before attempting the Instances Bar delete. A successful removal is suppressed by
      // the next tracker scan; a failed attempt keeps D13's visible fallback (D32).
      this.tracker.markRemoteDelete(uid, who, op.layout);
      if (this.onRemoteDelete) return this.onRemoteDelete(op.layout, op.gid, who);
      this.ui.toast(`${who} deleted ${inst.GetObjectType?.()?.GetName?.() ?? "an object"} in "${op.layout}". It's marked with ✕: select it and press Delete.`, "#FFC53D", 7000);
      return;
    }
    if (!inst?.SetXY || uid === null) return;
    if (this.pointerDown && uid === this.mySelUid && Date.now() - this.lastConflictToast > 4000) {
      // both of us are dragging the same object: last change wins, so say so
      this.lastConflictToast = Date.now();
      const color = this.client.members.get(sid)?.user.color;
      this.ui.toast(`${who} is moving this object too. The last change wins.`, color, 3500);
    }
    this.setTransform(inst, op.t);
  }

  private pendingCreates: { op: Extract<InstanceOp, { k: "inst.create" }>; who: string }[] = [];
  /** gid → when its create first waited for its object type */
  private typeWait = new Map<string, number>();

  /** UIDs of the instances on the open layout, as of the last scan (instance extras, D77). */
  activeUids(): number[] {
    return [...this.raw.keys()];
  }

  /** Instance id ↔ local UID (props replay, D30). */
  gidOf(uid: number): string {
    return this.tracker.gidOf(uid);
  }
  uidOf(gid: string): number | null {
    return this.tracker.uidOf(gid);
  }
  noteLayerApplied(uid: number, layer: string) { this.tracker.noteLayerApplied(uid, layer); }
/** Run before each instance scan of the open layout (layer sync). */
  beforeScan: ((layout: string) => void) | null = null;
  /** A layer was renamed (here or by a collaborator): update instance tracking, no layer ops. */
  renameLayer(layout: string, from: string, to: string) { this.tracker.renameLayer(layout, from, to); }
  /** A layout's layer names, bottom → top (null until we have its ILayout). */
  layerNames(layout: string): string[] | null {
    try {
      return this.layouts.get(layout)?.GetAllLayers().map((l) => l.GetName()) ?? null;
    } catch {
      return null;
    }
  }


  /** A different project was opened (project sharing): forget instance ids and pending creates. */
  resetProject() {
    this.tracker = new InstanceTracker(`${this.client.settings.userId.replace(/[^\w-]/g, "").slice(0, 12)}.${uuid().slice(0, 6)}`);
    this.pendingCreates = [];
    this.layouts.clear();
    this.lastProbe.clear();
    this.raw.clear();
    this.ui.banner("inst-pending", null);
  }

  /** Every frame while the user drags / nudges: only the selected instances (D60). */
  private fastScan(sdk: SdkBridge, layout: string) {
    const sel = selectedInstances() ?? (this.mySelUid !== null ? [sdk.project.GetInstanceByUID(this.mySelUid) as SdkWorldInstance | null].filter((x): x is SdkWorldInstance => !!x) : []);
    if (!sel.length) return;
    const list: TrackedInst[] = [];
    for (const i of sel.slice(0, 300)) {
      try {
        if (i.GetLayout()?.GetName() !== layout) continue;
        list.push({ uid: i.GetUID(), layout, layer: i.GetLayer?.()?.GetName() ?? "", objectType: i.GetObjectType().GetName(), t: readT(i) });
      } catch { /* deleted meanwhile */ }
    }
    for (const op of this.tracker.scanSome(layout, list)) this.client.submit(op);
    this.shareSelection(layout, sel);
  }

  /** Selection presence: the selected instances' quads (others draw a box for each). */
  private shareSelection(layout: string, sel: SdkWorldInstance[]) {
    const uids: number[] = [], quads: number[][] = [], zs: number[] = [], layers: string[] = [];
    for (const i of sel.slice(0, 50)) {
      const q = quadArr(i);
      if (!q) continue;
      uids.push(i.GetUID());
      quads.push(q);
      zs.push(zOf(i));
      layers.push(i.GetLayer?.()?.GetName() ?? "");
    }
    const key = JSON.stringify([layout, uids, quads, zs, layers]);
    if (key === this.lastSelKey) return;
    this.lastSelKey = key;
    this.client.setPresence({ selLayout: uids.length ? { layout, uids, quads, zs, layers } : null });
  }

  /** Screen → layout point through Construct's own mapping (2D view), or null. */
  private clientToLayout(layout: string, cx: number, cy: number): { x: number; y: number } | null {
    const v = this.view.get(layout);
    if (!v?.api || v.api.mode !== "2d") return null;
    const a = this.toClient(layout, 0, 0), b = this.toClient(layout, 1000, 1000);
    if (!a || !b || b.x === a.x || b.y === a.y) return null;
    return { x: ((cx - a.x) * 1000) / (b.x - a.x), y: ((cy - a.y) * 1000) / (b.y - a.y) };
  }

  /** Send local layout changes now instead of at the next poll (sync-before-preview). */
  flushLocal() {
    this.lastPoll = 0;
    this.poll();
  }

  /** Layouts with collaborators' new objects waiting to be created here (need the layout open). */
  pendingLayouts(): string[] {
    return [...new Set(this.pendingCreates.map((p) => p.op.layout))];
  }

  private applyCreate(sdk: SdkBridge, op: Extract<InstanceOp, { k: "inst.create" }>, who: string) {
    const existing = this.tracker.uidOf(op.gid);
    if (existing !== null && sdk.project.GetInstanceByUID(existing)) return;
    const ot = sdk.project.GetObjectTypeByName(op.objectType);
    if (!ot?.CreateWorldInstance || !typeReady(op.objectType)) {
      // A new object type comes as its own op, possibly just after its first instance (D56).
      const since = this.typeWait.get(op.gid) ?? Date.now();
      this.typeWait.set(op.gid, since);
      if (Date.now() - since < 30_000) return void this.pendingCreates.push({ op, who });
      this.typeWait.delete(op.gid);
      this.ui.toast(`${who} added a "${op.objectType}", which this project doesn't have yet. Reload once they've saved and shared it.`, "#FFC53D", 7000);
      return;
    }
    this.typeWait.delete(op.gid);
    const layout = this.layouts.get(op.layout);
    const layer = layout?.GetAllLayers().find((l) => l.GetName() === op.layer) ?? layout?.GetAllLayers()[0];
    if (!layer) {
      // We learn ILayout objects from instances on them, or (empty layouts) from probeEmptyLayout
      // once the layout is open; wait until then.
      this.pendingCreates.push({ op, who });
      this.ui.banner("inst-pending", `${this.pendingCreates.length} object(s) from collaborators will appear once you open their layout.`);
      return;
    }
    // CreateWorldInstance can throw after making the instance (3D Shape, r506.4: "reading 'TM'"):
    // find it anyway, or it's reported back as new and the copies re-create it at each other.
    const had = new Set((ot.GetAllInstances() as SdkWorldInstance[]).map((i) => i.GetUID()));
    let inst: SdkWorldInstance | null = null;
    try {
      inst = ot.CreateWorldInstance(layer) as SdkWorldInstance | null;
    } catch (e) {
      inst = (ot.GetAllInstances() as SdkWorldInstance[]).find((i) => !had.has(i.GetUID())) ?? null;
      console.warn(`[CC] new ${op.objectType}: Construct reported an error creating it${inst ? " (it was created)" : ""}`, e);
    }
    if (!inst) return;
    // Map it to the sender's gid FIRST: if anything below throws, an unmapped instance is reported
    // back as a new local object and the copies re-create it at each other forever (live test with
    // Tilemaps: 4 → 13 instances in seconds).
    // The same UID as on the sender's copy when it's free here (gid = "<creator>:<uid>", sync audit).
    const senderUid = Number(op.gid.slice(op.gid.lastIndexOf(":") + 1));
    if (Number.isInteger(senderUid)) setInstanceUid(inst, senderUid);
    this.tracker.adopt(op.gid, { uid: inst.GetUID(), layout: op.layout, layer: layer.GetName(), objectType: op.objectType, t: readT(inst) });
    try {
      writeT(inst, op.t);
      if (op.props) writeProps(inst, op.props, makeColor);
    } catch (e) {
      console.warn(`[CC] new ${op.objectType} from ${who}: couldn't apply all its settings`, e);
    }
    this.tracker.noteApplied(inst.GetUID(), readT(inst)); // echo suppression for what did apply
  }

  private retryPendingCreates() {
    if (!this.pendingCreates.length) return;
    const sdk = getSdk();
    if (!sdk) return;
    const ready = this.pendingCreates.filter((p) => this.layouts.has(p.op.layout) && (typeReady(p.op.objectType) || Date.now() - (this.typeWait.get(p.op.gid) ?? 0) > 30_000));
    if (!ready.length) return;
    this.pendingCreates = this.pendingCreates.filter((p) => !ready.includes(p));
    for (const p of ready) this.applyCreate(sdk, p.op, p.who);
    this.ui.banner("inst-pending", this.pendingCreates.length ? `${this.pendingCreates.length} object(s) from collaborators will appear once you open their layout.` : null);
  }

  /** ✕ markers on instances a collaborator deleted (see applyRemote). */
  private drawPendingDeletes(layout: string, layer: HTMLElement, wr: DOMRect) {
    for (const [uid, d] of this.tracker.pendingDeletes) {
      if (d.layout !== layout) continue;
      const inst = this.raw.get(uid) ?? (getSdk()?.project.GetInstanceByUID(uid) as SdkWorldInstance | null);
      const q = inst ? quadArr(inst) : null;
      if (!q || !inst) continue;
      const z = zOf(inst);
      const lay = inst.GetLayer?.()?.GetName();
      const xs = [0, 2, 4, 6].map((k) => this.toScreen(layout, q[k], q[k + 1], z, lay));
      if (xs.some((p) => !p)) continue;
      const pts = xs as { x: number; y: number }[];
      const l = Math.min(...pts.map((p) => p.x)), t = Math.min(...pts.map((p) => p.y));
      const r = Math.max(...pts.map((p) => p.x)), b = Math.max(...pts.map((p) => p.y));
      const box = h("div", { className: "cc-delmark" }, h("span", { className: "cc-seltag" }, `✕ Deleted by ${d.by}`));
      box.style.cssText = `left:${l - wr.left}px;top:${t - wr.top}px;width:${r - l}px;height:${b - t}px`;
      layer.append(box);
    }
  }
}

/** One SDK read that some objects don't support (e.g. depth on a Sprite): undefined then. */
function opt<T>(f: () => T): T | undefined {
  try {
    const v = f();
    return typeof v === "number" && !Number.isFinite(v) ? undefined : v;
  } catch {
    return undefined;
  }
}

function readT(i: SdkWorldInstance): Transform {
  const t: Transform = { x: i.GetX(), y: i.GetY(), w: i.GetWidth(), h: i.GetHeight(), angle: i.GetAngle(), opacity: i.GetOpacity?.() };
  // Owner round 8: Z elevation, 3D depth and rotation, and origin sync too (verified r506.4 SDK).
  t.z = opt(() => i.GetZ?.());
  t.depth = opt(() => i.GetDepth?.());
  const q = opt(() => i.GetQuaternion?.());
  if (q && q.length === 4) [t.qx, t.qy, t.qz, t.qw] = [q[0], q[1], q[2], q[3]];
  t.ox = opt(() => i.GetOriginX?.());
  t.oy = opt(() => i.GetOriginY?.());
  return t;
}

/** Apply what's given; each setter on its own (some objects refuse some, e.g. Tilemaps throw
 *  "object not rotatable"). 3D rotation goes after the angle, which it includes. */
function writeT(i: SdkWorldInstance, t: Partial<Transform>) {
  const run = (f: () => void) => { try { f(); } catch { /* not supported by this object */ } };
  if (t.x !== undefined || t.y !== undefined) run(() => i.SetXY(t.x ?? i.GetX(), t.y ?? i.GetY()));
  if (t.w !== undefined || t.h !== undefined) run(() => i.SetSize(t.w ?? i.GetWidth(), t.h ?? i.GetHeight()));
  if (t.angle !== undefined && t.angle !== i.GetAngle()) run(() => i.SetAngle(t.angle!));
  if (t.opacity !== undefined) run(() => i.SetOpacity?.(t.opacity!));
  if (t.z !== undefined) run(() => i.SetZ?.(t.z!));
  if (t.depth !== undefined) run(() => i.SetDepth?.(t.depth!));
  if (t.qx !== undefined || t.qy !== undefined || t.qz !== undefined || t.qw !== undefined) {
    const q = opt(() => i.GetQuaternion?.());
    const cur = q && q.length === 4 ? q : [0, 0, 0, 1];
    const q4 = [t.qx ?? cur[0], t.qy ?? cur[1], t.qz ?? cur[2], t.qw ?? cur[3]];
    // r506.4's SDK passes the 4 numbers on to a function that wants one array ("t is not
    // iterable"): use the documented form, else the array.
    try {
      i.SetQuaternion?.(q4[0], q4[1], q4[2], q4[3]);
    } catch {
      run(() => (i.SetQuaternion as unknown as (q: number[]) => void)?.(q4));
    }
  }
  if (t.ox !== undefined || t.oy !== undefined) run(() => i.SetOrigin?.(t.ox ?? i.GetOriginX?.() ?? 0.5, t.oy ?? i.GetOriginY?.() ?? 0.5));
}

/** Total Z elevation (own + layer); 0 if unknown. */
function zOf(i: SdkWorldInstance): number {
  try {
    const z = i.GetTotalZElevation?.() ?? 0;
    return Number.isFinite(z) ? z : 0;
  } catch {
    return 0;
  }
}

function quadArr(i: SdkWorldInstance): number[] | null {
  try {
    const q = i.GetQuad();
    return [q.getTlx(), q.getTly(), q.getTrx(), q.getTry(), q.getBrx(), q.getBry(), q.getBlx(), q.getBly()];
  } catch {
    return null;
  }
}

