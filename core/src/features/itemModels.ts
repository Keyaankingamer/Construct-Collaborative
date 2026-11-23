// Timeline and flowchart contents, read and set in place through Construct's own project model
// (owner round 14, D76). Verified r506.4:
//  - every project item has a serializer and a loader; a timeline's loader replaces its tracks and
//    fires "timelinesetfromjson" (its editor refreshes), a flowchart's replaces its node list;
//  - loading into the existing item keeps it: events that refer to it are untouched (deleting and
//    pasting a new copy would remove those events, see projectItems.ts).
// Minified method names change with every Construct release, so nothing here is looked up by name:
// methods are found by strings in their code that come from the saved project format ("tracksRoot",
// "preset-nodes"…), and the model by walking from the SDK. If any of it isn't found, contents
// simply don't sync (the item itself still does, through the Project Bar).
import { getSdk } from "../sdk.js";

type Fn = (...a: unknown[]) => unknown;
type Model = Record<string, unknown>;
export type ContentKind = "timeline" | "flowchart" | "ease";

interface Methods { save: string; load: string }
const methodCache = new Map<string, Map<object, Methods | null>>([["timeline", new Map()], ["flowchart", new Map()], ["ease", new Map()]]);

/** The serializer and loader of a model's class, by the format strings in their code. */
function methodsOf(m: Model, kind: ContentKind): Methods | null {
  const proto = Object.getPrototypeOf(m) as Record<string, unknown> | null;
  if (!proto) return null;
  const cache = methodCache.get(kind)!;
  if (cache.has(proto)) return cache.get(proto)!;
  let save = "", load = "";
  for (const k of Object.getOwnPropertyNames(proto)) {
    if (k === "constructor") continue; // a class's source contains all its methods
    let src = "";
    try {
      const f = proto[k];
      if (typeof f !== "function") continue;
      src = String(f);
    } catch {
      continue;
    }
    if (kind === "timeline") {
      if (src.includes("timelinesetfromjson") && src.includes("tracksRoot")) load = k;
      else if (src.includes("tracksRoot:") && src.includes("childrenNestedData")) save = k;
    } else if (kind === "ease") {
      // a custom ease (Timelines → Eases): {name, linear, purpose, transitionKeyframes} (sync audit)
      if (src.includes(".transitionKeyframes)") && !src.includes("transitionKeyframes:")) load = k;
      else if (src.includes("transitionKeyframes:")) save = k;
    } else {
      if (src.includes('hasOwnProperty("preset-nodes")') && src.includes(".nodes")) load = k;
      else if (src.includes('"preset-nodes":') && src.includes("nodes:")) save = k;
    }
  }
  const r = save && load ? { save, load } : null;
  cache.set(proto, r);
  return r;
}

/** Construct's internal project (through an SDK object type's internal object). */
function internalProject(): Model | null {
  try {
    const sdk = getSdk() as unknown as { objectType?: unknown } | null;
    const W = globalThis as unknown as { SDK?: { IObjectType?: { mji?: (t: unknown) => unknown } } };
    if (!sdk?.objectType) return null;
    const it = W.SDK?.IObjectType?.mji?.(sdk.objectType) as { ks?: () => unknown } | undefined;
    // the internal object type's project (its only zero-argument accessor that returns one)
    const p = it && typeof it.ks === "function" ? it.ks() : null;
    return p && typeof p === "object" ? (p as Model) : null;
  } catch {
    return null;
  }
}

/** A project folder: anything with an items() iterator. Its subfolders are arrays of folders. */
function isFolder(v: unknown): v is Model & { items: () => Iterable<Model> } {
  return !!v && typeof v === "object" && typeof (v as { items?: unknown }).items === "function";
}

function* walkFolder(f: Model & { items: () => Iterable<Model> }, depth = 0): Generator<Model> {
  if (depth > 8) return;
  try {
    for (const it of f.items()) yield it;
  } catch {
    return;
  }
  for (const v of Object.values(f)) if (Array.isArray(v)) for (const s of v) if (isFolder(s) && s !== f) yield* walkFolder(s, depth + 1);
}

/** All models of a kind (timelines or flowcharts), with their names. */
export function models(kind: ContentKind): { name: string; model: Model }[] {
  const p = internalProject();
  if (!p) return [];
  // (a root folder can hold two kinds: Timelines has the eases in its Eases subfolder)
  const out: { name: string; model: Model }[] = [];
  const seen = new Set<Model>();
  for (const root of Object.values(p)) {
    if (!isFolder(root)) continue;
    for (const m of walkFolder(root)) {
      if (seen.has(m) || !methodsOf(m, kind)) continue;
      seen.add(m);
      const j = save(m, kind);
      if (j && typeof j.name === "string") out.push({ name: j.name, model: m });
    }
  }
  return out;
}

/** A model's contents as saved in the project (null if not readable). */
export function save(m: Model, kind: ContentKind): Record<string, unknown> | null {
  const mm = methodsOf(m, kind);
  if (!mm) return null;
  try {
    const j = (m[mm.save] as Fn).call(m);
    return j && typeof j === "object" && !(j instanceof Promise) ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Replace a model's contents in place. */
export async function load(m: Model, kind: ContentKind, json: Record<string, unknown>): Promise<boolean> {
  const mm = methodsOf(m, kind);
  if (!mm) return false;
  try {
    await (m[mm.load] as Fn).call(m, json);
    return true;
  } catch (e) {
    console.warn("[CC] couldn't load", kind, e);
    return false;
  }
}

/** Fields that are one person's view, not content (playhead, zoom, which columns show). */
export const VIEW_KEYS: Record<ContentKind, string[]> = {
  timeline: ["playheadTime", "scale", "showingInterpolationModes", "showingResultModes", "showingEases", "showingPathModes"],
  flowchart: [],
  ease: [],
};

/** Contents without view fields (for comparing and sending). */
export function contentOf(json: Record<string, unknown>, kind: ContentKind): Record<string, unknown> {
  const out = { ...json };
  for (const k of VIEW_KEYS[kind]) delete out[k];
  return out;
}
