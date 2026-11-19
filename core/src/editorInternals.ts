// The few Construct editor internals we use (r506.4, minified names, read from the editor's own code;
// RESEARCH "Owner round 7"). Every use is feature-checked and the callers fall back to the DOM route
// when one is missing, so a Construct update that renames them degrades rather than breaks.
//  - `self.app.R_()`: the active layout view (internal). Its `Cnt()` is the layout's select tool:
//    `Knt()` = anything selected, `Xrt()` = clear the selection (what Ctrl+D "Unselect" calls).
//  - The public SDK class `SDK.UI.ILayoutView` wraps that internal view; its documented
//    `LayoutToClientDevice(x, y)` gives where a layout point is drawn on the canvas, in device px.
import type { SdkLayout } from "./sdk.js";

interface SelectTool { Knt(): boolean; Xrt(): void }
interface InternalLayoutView { Cnt(): SelectTool }
/** The public SDK ILayoutView (documented). */
export interface SdkLayoutView {
  GetLayout(): SdkLayout | null;
  GetZoomFactor(): number;
  GetViewMode(): string; // "2d" | "3d"
  LayoutToClientDevice(x: number, y: number): [number, number];
}

type Win = typeof globalThis & {
  app?: { R_?: () => unknown };
  SDK?: { UI?: { ILayoutView?: new (v: unknown) => SdkLayoutView } };
};

function internalView(): InternalLayoutView | null {
  try {
    const v = (globalThis as Win).app?.R_?.() as InternalLayoutView | null | undefined;
    return v && typeof v.Cnt === "function" ? v : null;
  } catch {
    return null;
  }
}

function selectTool(): SelectTool | null {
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
