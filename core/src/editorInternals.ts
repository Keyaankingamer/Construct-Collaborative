// The few Construct editor internals we use (r506.4, minified names, read from the editor's own code;
// RESEARCH "Owner round 7"). Every use is feature-checked and the callers fall back to the DOM route
// when one is missing, so a Construct update that renames them degrades rather than breaks.
//  - `self.app.R_()`: the active layout view (internal). Its `Cnt()` is the layout's select tool:
//    `Knt()` = anything selected, `Xrt()` = clear the selection (what Ctrl+D "Unselect" calls).
//  - The public SDK class `SDK.UI.ILayoutView` wraps that internal view; its documented
//    `LayoutToClientDevice(x, y)` gives where a layout point is drawn on the canvas, in device px.
//  - `SDK.IObjectInstance.mji(sdkInstance)` / `SDK.ILayer.mji(sdkLayer)` return the internal objects
//    behind SDK wrappers, and `new SDK.IWorldInstance(internal)` wraps one (as Construct does).
//  - An internal layer keeps its instances bottom → top in an array (found by its contents, not its
//    name); `Flt(set)` / `Nlt(set)` move instances to the top / bottom of the layer (what "Z order >
//    Send to top / bottom of layer" calls), `app.Vlt(list, "topOfLayer")` tells the bars.
//  - An object type's plugin ID: `SDK.IObjectType.mji(type).Gh().p.Jbe` (its plugin's info; "Text",
//    "Sprite", "TiledBg"…), what `IProject.CreateObjectType(pluginId, name)` takes.
import { getSdk, type SdkLayer, type SdkLayout, type SdkObjectType, type SdkWorldInstance } from "./sdk.js";

interface SelectTool { Knt(): boolean; Xrt(): void }
interface InternalLayoutView { Cnt(): SelectTool }
/** The public SDK ILayoutView (documented). */
export interface SdkLayoutView {
  Refresh?(): void;
  GetLayout(): SdkLayout | null;
  GetZoomFactor(): number;
  GetViewMode(): string; // "2d" | "3d"
  LayoutToClientDevice(x: number, y: number): [number, number];
}

type Win = typeof globalThis & {
  app?: { R_?: () => unknown; Vlt?: (list: unknown[], where: string) => void; Wlt?: () => void };
  SDK?: {
    UI?: { ILayoutView?: new (v: unknown) => SdkLayoutView };
    IWorldInstance?: new (v: unknown) => SdkWorldInstance;
    IObjectInstance?: { mji?: (w: unknown) => unknown };
    IObjectType?: { mji?: (w: unknown) => unknown };
    ILayer?: { mji?: (w: unknown) => unknown };
  };
  Pv?: new (...a: unknown[]) => unknown;
};
const W = () => globalThis as Win;

function internalView(): InternalLayoutView | null {
  try {
    const v = (globalThis as Win).app?.R_?.() as InternalLayoutView | null | undefined;
    return v && typeof v.Cnt === "function" ? v : null;
  } catch {
    return null;
  }
}

interface SelectToolMore extends SelectTool { selection?(): Iterable<unknown> }

function selectTool(): SelectToolMore | null {
  try {
    const s = internalView()?.Cnt();
    return s && typeof s.Knt === "function" && typeof s.Xrt === "function" ? s : null;
  } catch {
    return null;
  }
}

/** Does the active layout view have instances selected? Null if unknown. (The Properties bar keeps
 *  showing the last object after the user deselects, so it can't tell.) */
export function layoutHasSelection(): boolean | null {
  try {
    return selectTool()?.Knt() ?? null;
  } catch {
    return null;
  }
}

/** Deselect everything in the active layout view, like Ctrl+D. False if that isn't available. */
export function clearLayoutSelection(): boolean {
  const s = selectTool();
  if (!s) return false;
  try {
    if (s.Knt()) s.Xrt();
    return true;
  } catch {
    return false;
  }
}

const wrappers = new WeakMap<object, SdkLayoutView>();
/** The active layout view through the public SDK interface, and its layout's name. */
export function activeLayoutView(): { layout: string; view: SdkLayoutView } | null {
  const v = internalView();
  const Ctor = (globalThis as Win).SDK?.UI?.ILayoutView;
  if (!v || !Ctor) return null;
  try {
    let w = wrappers.get(v);
    if (!w) wrappers.set(v, (w = new Ctor(v)));
    const layout = w.GetLayout()?.GetName();
    return layout ? { layout, view: w } : null;
  } catch {
    return null;
  }
}

const worldWrappers = new WeakMap<object, SdkWorldInstance>();
function wrap(internal: unknown): SdkWorldInstance | null {
  const C = W().SDK?.IWorldInstance;
  if (!C || !internal || typeof internal !== "object") return null;
  let w = worldWrappers.get(internal);
  if (!w) {
    try {
      w = new C(internal);
    } catch {
      return null;
    }
    worldWrappers.set(internal, w);
  }
  return w;
}

/** Every instance selected in the active layout view (the Properties bar edits them all at once).
 *  Null if unknown. */
export function selectedInstances(): SdkWorldInstance[] | null {
  try {
    const s = selectTool();
    if (!s?.selection) return null;
    const out: SdkWorldInstance[] = [];
    for (const i of s.selection()) {
      const w = wrap(i);
      if (w) out.push(w);
    }
    return out;
  } catch {
    return null;
  }
}

interface InternalLayer { Flt?(s: Set<unknown>): void; Nlt?(s: Set<unknown>): void; [k: string]: unknown }
const instArrayKey = new WeakMap<object, string>();
function internalLayer(layer: SdkLayer): InternalLayer | null {
  try {
    const L = W().SDK?.ILayer?.mji?.(layer) as InternalLayer | undefined;
    return L && typeof L === "object" ? L : null;
  } catch {
    return null;
  }
}
function instArray(L: InternalLayer): unknown[] | null {
  const Inst = W().Pv;
  const known = instArrayKey.get(L);
  if (known && Array.isArray(L[known])) return L[known] as unknown[];
  if (!Inst) return null;
  for (const k of Object.getOwnPropertyNames(L)) {
    const v = L[k];
    if (Array.isArray(v) && v.length && v.every((x) => x instanceof Inst)) {
      instArrayKey.set(L, k);
      return v;
    }
  }
  return null;
}

/** A layer's instances in Z order, bottom → top. [] for an empty layer; null if unknown. */
export function layerZOrder(layer: SdkLayer, hasInstances: boolean): SdkWorldInstance[] | null {
  const L = internalLayer(layer);
  if (!L) return null;
  const arr = instArray(L);
  if (!arr) return hasInstances ? null : [];
  const out: SdkWorldInstance[] = [];
  const project = getSdk()?.project;
  const seen = new Set<number>();
  for (const i of arr) {
    const w = wrap(i);
    if (!w) return null;
    // Construct keeps deleted instances (e.g. of a deleted object type) in the layer for undo, and
    // the same one can be listed twice: only live, distinct instances count.
    // A deleted instance's UID can be reused by a new one: compare the instance itself.
    const uid = w.GetUID();
    const live = project?.GetInstanceByUID(uid);
    if (seen.has(uid) || (project && (!live || W().SDK?.IObjectInstance?.mji?.(live) !== i))) continue;
    seen.add(uid);
    out.push(w);
  }
  return out;
}

/** Restack a layer so `target` (bottom → top, a subset of its instances) is in that order, with as
 *  few moves as possible. False if it can't be done here. */
export function setLayerZOrder(layer: SdkLayer, target: SdkWorldInstance[]): boolean {
  const L = internalLayer(layer);
  const mji = W().SDK?.IObjectInstance?.mji;
  if (!L || !mji || typeof L.Flt !== "function" || typeof L.Nlt !== "function") return false;
  const cur = layerZOrder(layer, true);
  if (!cur) return false;
  const want = new Set(target);
  const now = cur.filter((i) => want.has(i));
  if (now.length !== target.length) return false;
  let p = 0;
  while (p < now.length && now[p] === target[p]) p++;
  if (p === now.length) return true;
  let q = 0;
  while (q < now.length - p && now[now.length - 1 - q] === target[target.length - 1 - q]) q++;
  try {
    const moved: unknown[] = [];
    if (target.length - p <= target.length - q) {
      // everything from the first difference up goes to the top, in order
      for (const w of target.slice(p)) { const i = mji(w); moved.push(i); L.Flt(new Set([i])); }
      W().app?.Vlt?.(moved, "topOfLayer");
    } else {
      // everything below the last difference goes to the bottom, top-most first
      for (const w of target.slice(0, target.length - q).reverse()) { const i = mji(w); moved.push(i); L.Nlt(new Set([i])); }
      W().app?.Vlt?.(moved, "bottomOfLayer");
    }
    W().app?.Wlt?.();
    activeLayoutView()?.view.Refresh?.();
    return true;
  } catch (e) {
    console.warn("[CC] z order:", e);
    return false;
  }
}

/** The plugin ID of an object type ("Sprite", "TiledBg"…), or null if it can't be read. */
export function pluginIdOf(type: SdkObjectType): string | null {
  try {
    const it = W().SDK?.IObjectType?.mji?.(type) as { Gh?: () => { p?: { Jbe?: unknown } } } | undefined;
    const id = it?.Gh?.()?.p?.Jbe;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

/** Give an instance a particular UID, so an object made from a collaborator's change has the same
 *  UID on every copy (sync audit: timeline tracks, "Pick by UID" and scripts refer to UIDs). Uses
 *  Construct's own UID setter, which keeps the project's UID registry right; it's found through the
 *  instance loader's code (`hasOwnProperty("uid")&&this.<setter>(…)`), not by its minified name.
 *  Only a free UID is taken. True if the instance now has it. */
export function setInstanceUid(inst: SdkWorldInstance, uid: number): boolean {
  try {
    if (!Number.isInteger(uid) || uid < 0 || inst.GetUID() === uid || getSdk()?.project.GetInstanceByUID(uid)) return inst.GetUID() === uid;
    const internal = W().SDK?.IObjectInstance?.mji?.(inst) as Record<string, unknown> | undefined;
    if (!internal) return false;
    let setter: string | null = null;
    for (let p = Object.getPrototypeOf(internal); p && p !== Object.prototype && !setter; p = Object.getPrototypeOf(p)) {
      for (const k of Object.getOwnPropertyNames(p)) {
        if (k === "constructor") continue;
        let src = "";
        try { src = String((p as Record<string, unknown>)[k]); } catch { continue; }
        const m = /hasOwnProperty\("uid"\)&&this\.([\w$]+)\(/.exec(src);
        if (m) { setter = m[1]; break; }
      }
    }
    if (!setter || typeof internal[setter] !== "function") return false;
    (internal[setter] as (u: number) => void).call(internal, uid);
    return inst.GetUID() === uid;
  } catch {
    return false;
  }
}

type SdkObjectInstanceLike = { GetUID(): number; GetObjectType(): { GetName(): string } };

/** The instance of an object type that has no layout instances (Array, Dictionary, JSON…: one
 *  instance holding its settings; also single-global plugins), or null. Read from the internal
 *  type's instance set, wrapped as Construct's SDK does (sync audit). */
export function typeInstance(ot: SdkObjectType): SdkObjectInstanceLike | null {
  try {
    const internal = W().SDK?.IObjectType?.mji?.(ot) as Record<string, unknown> | undefined;
    const Wrap = (globalThis as unknown as { SDK?: { IObjectInstance?: new (i: unknown) => SdkObjectInstanceLike } }).SDK?.IObjectInstance;
    if (!internal || !Wrap) return null;
    for (const v of Object.values(internal)) {
      if (!(v instanceof Set) || !v.size) continue;
      try {
        const w = new Wrap([...v][0]);
        if (w.GetObjectType().GetName() === ot.GetName()) return w;
      } catch {
        /* not instances */
      }
    }
  } catch {
    /* internals changed */
  }
  return null;
}

/** Give such a type its instance if it has none (a type created through the SDK has none: the
 *  editor's Insert dialog makes it), with the sender's UID when given. Uses the internal type's own
 *  creator for objects like Array, found by its check ("wrong plugin type", an ordinary error when
 *  the plugin is another kind), never by minified name. NOT the single-global creator: its check is
 *  an assertion, and Construct shows its crash dialog for any failed assertion, even a caught one
 *  (live test: "expected single global plugin type"). */
export function ensureTypeInstance(ot: SdkObjectType, uid?: number): SdkObjectInstanceLike | null {
  const have = typeInstance(ot);
  if (have) return have;
  try {
    const internal = W().SDK?.IObjectType?.mji?.(ot) as Record<string, unknown> | undefined;
    if (!internal) return null;
    const creators: string[] = [];
    for (let p = Object.getPrototypeOf(internal); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
      for (const k of Object.getOwnPropertyNames(p)) {
        if (k === "constructor") continue;
        let src = "";
        try { src = String((p as Record<string, unknown>)[k]); } catch { continue; }
        if (src.includes('"wrong plugin type"') && src.includes('"objectinstanceadd"')) creators.push(k);
      }
    }
    for (const c of creators) {
      try {
        (internal[c] as () => unknown).call(internal);
        break;
      } catch {
        /* not this plugin type */
      }
    }
    const made = typeInstance(ot);
    if (made && uid !== undefined) setInstanceUid(made as unknown as SdkWorldInstance, uid);
    return made;
  } catch {
    return null;
  }
}
