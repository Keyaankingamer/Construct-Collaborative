// How Construct's editor draws objects, for exact overlay boxes (HANDOFF D43). The SDK has none of
// this: the project's field of view and viewport size, each layout's projection and vanishing point,
// each layer's parallax and "Parallax in editor". They are read from the project file (.c3p) the
// host shares and guests download, and then kept up to date from settings edits (local or synced).
// Pure parsing + state, no DOM: unit tested in core/test/viewGeometry.test.ts.
import { readZipEntries } from "./tilemapTmx.js";

export interface LayoutGeo { projection: string; vpX: number; vpY: number }
export interface LayerGeo { px: number; py: number; inEditor: boolean }
import type { SettingScope } from "@cc/shared";

const DEFAULT_LAYOUT: LayoutGeo = { projection: "perspective", vpX: 0.5, vpY: 0.5 };
const DEFAULT_LAYER: LayerGeo = { px: 1, py: 1, inEditor: false };
const key = (layout: string, layer: string) => `${layout}\u0000${layer}`;
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

type Json = Record<string, unknown>;

/** Layers, including sub-layers ("subLayers"), depth first. */
function allLayers(list: unknown): Json[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((l) => (l && typeof l === "object" ? [l as Json, ...allLayers((l as Json).subLayers)] : []));
}

export class ViewGeometry {
  fov = Math.PI / 4; // project "Field of view" (radians), 45° by default
  viewport = { w: 854, h: 480 };
  private layouts = new Map<string, LayoutGeo>();
  private layers = new Map<string, LayerGeo>();

  layout(name: string): LayoutGeo {
    return this.layouts.get(name) ?? DEFAULT_LAYOUT;
  }
  layer(layout: string, layer: string): LayerGeo {
    return this.layers.get(key(layout, layer)) ?? DEFAULT_LAYER;
  }

  /** Read everything from a project's files (name → JSON text), e.g. a .c3p's entries. */
  load(files: Map<string, string>) {
    const json = (text: string): Json | null => {
      try {
        const v = JSON.parse(text);
        return v && typeof v === "object" ? (v as Json) : null;
      } catch {
        return null;
      }
    };
    const layouts = new Map<string, LayoutGeo>();
    const layers = new Map<string, LayerGeo>();
    const editorFlags = new Map<string, boolean>();
    for (const [rawName, text] of files) {
      const name = rawName.replace(/\\/g, "/");
      const j = json(text);
      if (!j) continue;
      if (/(^|\/)project\.c3proj$/.test(name)) {
        const p = (j.properties ?? {}) as Json;
        this.fov = num(p.fov, this.fov);
        this.viewport = { w: num(j.viewportWidth, this.viewport.w), h: num(j.viewportHeight, this.viewport.h) };
      } else if (/^layouts\/.*\.uistate\.json$/.test(name)) {
        const layout = name.slice("layouts/".length, -".uistate.json".length);
        for (const l of allLayers(j.layers)) if (typeof l.name === "string") editorFlags.set(key(layout, l.name), l.parallaxInEditor === true);
      } else if (/^layouts\/.*\.json$/.test(name) && typeof j.name === "string") {
        layouts.set(j.name, { projection: String(j.projection ?? "perspective"), vpX: num(j.vpX, 0.5), vpY: num(j.vpY, 0.5) });
        for (const l of allLayers(j.layers))
          if (typeof l.name === "string") layers.set(key(j.name, l.name), { px: num(l.parallaxX, 1), py: num(l.parallaxY, 1), inEditor: false });
      }
    }
    for (const [k, g] of layers) g.inEditor = editorFlags.get(k) ?? false;
    this.layouts = layouts;
    this.layers = layers;
  }

  async loadC3p(blob: Blob) {
    const want = (n: string) => {
      const p = n.replace(/\\/g, "/");
      return p === "project.c3proj" || /^layouts\/[^/]+\.json$/.test(p);
    };
    const entries = await readZipEntries(await blob.arrayBuffer(), want);
    const dec = new TextDecoder();
    this.load(new Map([...entries].map(([n, b]) => [n, dec.decode(b)])));
  }

  /** A settings edit (properties bar row) on the project, a layout or a layer. */
  noteSetting(scope: SettingScope, layout: string | null, layer: string | null, section: string, label: string, value: string | boolean) {
    const sec = section.toLowerCase();
    const pct = (v: string | boolean) => parseFloat(String(v)) / 100;
    const n = parseFloat(String(value));
    // Combined rows ("Parallax" = "50% x 50%", "Vanishing point" = "50%, 50%", "Viewport size" =
    // "854 x 480"): the X / Y child rows are collapsed by default, so users edit these.
    const pair = String(value).match(/-?[\d.]+/g)?.map(Number);
    if (pair?.length === 2 && pair.every(Number.isFinite)) {
      const [a, b] = pair;
      if (scope === "project" && sec === "display" && label === "Viewport size" && a > 0 && b > 0) return void (this.viewport = { w: a, h: b });
      if (scope === "layout" && layout && sec === "layout" && label === "Vanishing point")
        return void this.layouts.set(layout, { ...this.layout(layout), vpX: a / 100, vpY: b / 100 });
      if (scope === "layer" && layout && layer && sec === "scroll & zoom" && label === "Parallax")
        return void this.layers.set(key(layout, layer), { ...this.layer(layout, layer), px: a / 100, py: b / 100 });
    }
    if (scope === "project" && sec === "display") {
      if (label === "Field of view" && Number.isFinite(n) && n > 0 && n < 180) this.fov = (n * Math.PI) / 180;
      if (label === "Width" && n > 0) this.viewport = { ...this.viewport, w: n };
      if (label === "Height" && n > 0) this.viewport = { ...this.viewport, h: n };
    } else if (scope === "layout" && layout && sec === "layout") {
      const g = { ...this.layout(layout) };
      if (label === "Projection") g.projection = String(value).toLowerCase();
      else if (label === "X" && Number.isFinite(pct(value))) g.vpX = pct(value);
      else if (label === "Y" && Number.isFinite(pct(value))) g.vpY = pct(value);
      else return;
      this.layouts.set(layout, g);
    } else if (scope === "layer" && layout && layer) {
      const g = { ...this.layer(layout, layer) };
      if (sec === "scroll & zoom" && label === "X" && Number.isFinite(pct(value))) g.px = pct(value);
      else if (sec === "scroll & zoom" && label === "Y" && Number.isFinite(pct(value))) g.py = pct(value);
      else if (sec === "editor" && label === "Parallax in editor") g.inEditor = value === true;
      else return;
      this.layers.set(key(layout, layer), g);
    }
  }
}
