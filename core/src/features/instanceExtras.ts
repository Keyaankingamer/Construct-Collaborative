// Instance settings only the layout view could change (owner round 14, D77): hierarchy (scene
// graph), mesh, "visible in editor", lock, and the instance's entry in the instance tree. They can't
// be replayed by clicking (synthetic input on the layout view crashes Construct), so they're read
// and set through Construct's own instance model (verified r506.4):
//  - the instance serializer writes them as "sceneGraphData", "mesh", "instanceFolderItem",
//    "showing" and "locked" (the saved project format);
//  - the instance loader applies each through its own method, and those are what's called here:
//    the scene graph loader re-links parent and children (checked: same internal links as the
//    sender), the mesh loader / remover, the folder-item loader / remover, and the showing / locked
//    setters (they fire Construct's "objectinstanceshowingchange" / "…lockedchange").
// Minified names change with each Construct release, so methods are found by those format strings
// in the loader's code; if they aren't found, these settings just don't sync.
import type { ExtrasOp, InstanceExtras } from "@cc/shared";
import type { CollabClient } from "../client.js";
import type { LayoutSync } from "./layout.js";
import { every, log } from "../dom.js";
import { getActiveDoc } from "../editor.js";
import { getSdk } from "../sdk.js";

type Model = Record<string, unknown>;
type Fn = (...a: unknown[]) => unknown;
interface Methods {
  save: string;
  sceneGraph: string; // (json, ctx) → loads json.sceneGraphData, or clears it
  folderSet: string;
  folderClear: string;
  meshSet: string;
  meshClear: string;
  showing: string;
  locked: string;
  removeChild: string; // parent.removeChild(child)
  parentOf: string; // child.parentOf() → parent model or null
}
const cache = new Map<object, Methods | null>();

function allMethods(m: Model): Map<string, string> {
  const out = new Map<string, string>();
  for (let p = Object.getPrototypeOf(m); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
    for (const k of Object.getOwnPropertyNames(p)) {
      if (k === "constructor" || out.has(k)) continue;
      try {
        const f = (p as Record<string, unknown>)[k];
        if (typeof f === "function") out.set(k, String(f));
      } catch {
        /* getter */
      }
    }
  }
  return out;
}

function methodsOf(m: Model): Methods | null {
  const proto = Object.getPrototypeOf(m);
  if (!proto) return null;
  if (cache.has(proto)) return cache.get(proto)!;
  const all = allMethods(m);
  const find = (needle: string) => [...all].find(([, s]) => s.includes(needle))?.[0] ?? "";
  const loader = [...all.values()].find((s) => s.includes('hasOwnProperty("instanceFolderItem")') && s.includes('hasOwnProperty("locked")')) ?? "";
  const re = (r: RegExp) => r.exec(loader)?.slice(1) ?? [];
  const [sceneGraph] = re(/this\.([\w$]+)\(\w+,\w+\),\w+\.hasOwnProperty\("instanceFolderItem"\)/);
  const [folderSet, folderClear] = re(/hasOwnProperty\("instanceFolderItem"\)\?this\.([\w$]+)\(\w+\.instanceFolderItem\):this\.([\w$]+)\(\)/);
  const [meshSet, meshClear] = re(/hasOwnProperty\("mesh"\)\?this\.([\w$]+)\(\w+\.mesh\):this\.([\w$]+)\(\)/);
  const [showing] = re(/hasOwnProperty\("showing"\)&&this\.([\w$]+)\(!!\w+\.showing\)/);
  const [locked] = re(/hasOwnProperty\("locked"\)&&this\.([\w$]+)\(!!\w+\.locked\)/);
  const removeChild = find('"objectinstanceremovechild"');
  const [parentOf] = /\w+\.([\w$]+)\(\)!==this\)return/.exec(all.get(removeChild) ?? "")?.slice(1) ?? [];
  const save = find(".instanceFolderItem=");
  const r: Methods = { save, sceneGraph, folderSet, folderClear, meshSet, meshClear, showing, locked, removeChild, parentOf };
  const ok = Object.values(r).every((v) => !!v);
  if (!ok) console.warn("[CC] instance extras unavailable (Construct changed?)", r);
  cache.set(proto, ok ? r : null);
  return ok ? r : null;
}

function internal(uid: number): Model | null {
  try {
    const inst = getSdk()?.project.GetInstanceByUID(uid);
    const W = globalThis as unknown as { SDK?: { IObjectInstance?: { mji?: (i: unknown) => unknown } } };
    const m = inst && W.SDK?.IObjectInstance?.mji?.(inst);
    return m && typeof m === "object" ? (m as Model) : null;
  } catch {
    return null;
  }
}

const call = (m: Model, name: string, ...a: unknown[]) => (m[name] as Fn).call(m, ...a);

/** UIDs inside scene graph data, translated (uid → gid to send, gid → uid to apply). */
function mapUids(sg: unknown, f: (v: unknown) => unknown): unknown {
  if (Array.isArray(sg)) return sg.map((x) => mapUids(x, f));
  if (!sg || typeof sg !== "object") return sg;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(sg)) out[k] = k === "uid" || k === "parent-uid" ? (v === null ? null : f(v)) : mapUids(v, f);
  return out;
}

export class InstanceExtrasSync {
  private known = new Map<number, string>(); // uid → extras as last shared or applied
  private candidates = new Map<number, string>();
  private lastInput = 0;
  private layoutName: string | null = null;

  constructor(private client: CollabClient, private layout: LayoutSync) {
    for (const t of ["pointerup", "keyup"]) document.addEventListener(t, (e) => {
      if (e.isTrusted) this.lastInput = performance.now();
    }, { capture: true, passive: true });
    client.on("op", (op, sid) => {
      if (op.k !== "extras.set" || sid === client.sessionId) return;
      this.apply(op as ExtrasOp);
    });
    every(600, () => this.poll());
  }

  live(): boolean {
    return !!getSdk() && [...this.client.members.values()].every((m) => m.client.caps.includes("extras"));
  }

  /** The extras of an instance as Construct saves them (scene graph with gids). */
  private read(uid: number): InstanceExtras | null {
    const m = internal(uid);
    const mm = m && methodsOf(m);
    if (!m || !mm) return null;
    let j: Record<string, unknown>;
    try {
      j = call(m, mm.save) as Record<string, unknown>;
    } catch {
      return null;
    }
    const e: InstanceExtras = { showing: !!j.showing, locked: !!j.locked };
    if (j.sceneGraphData) e.sceneGraph = mapUids(j.sceneGraphData, (u) => this.layout.gidOf(Number(u)));
    if (j.mesh) e.mesh = j.mesh;
    if (j.instanceFolderItem) e.folder = j.instanceFolderItem;
    return e;
  }

  private poll() {
    const doc = getActiveDoc();
    if (!this.client.live || doc?.kind !== "layout" || !this.live()) return;
    if (doc.name !== this.layoutName) {
      this.layoutName = doc.name;
      this.known.clear();
      this.candidates.clear();
    }
    // Only changes the user just made (these need a click or key in the layout view or a bar).
    const recent = performance.now() - this.lastInput < 4000;
    for (const uid of this.layout.activeUids()) {
      const e = this.read(uid);
      if (!e) continue;
      const s = JSON.stringify(e);
      const had = this.known.get(uid);
      if (had === undefined || !recent) {
        this.known.set(uid, s);
        continue;
      }
      if (had === s) {
        this.candidates.delete(uid);
        continue;
      }
      if (this.candidates.get(uid) !== s) {
        this.candidates.set(uid, s);
        continue;
      }
      this.candidates.delete(uid);
      this.known.set(uid, s);
      log("extras.set", uid, s.slice(0, 120));
      this.client.submit({ k: "extras.set", layout: doc.name, gid: this.layout.gidOf(uid), extras: e });
    }
  }

  private apply(op: ExtrasOp) {
    const uid = this.layout.uidOf(op.gid);
    const m = uid !== null ? internal(uid) : null;
    const mm = m && methodsOf(m);
    if (!m || !mm || uid === null) return; // not here (another layout's instance not created yet): drift repair
    const e = op.extras;
    const cur = this.read(uid);
    const differs = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
    try {
      if (differs(cur?.sceneGraph, e.sceneGraph)) {
        // hierarchy: leave a parent we shouldn't have, then load the sender's data (gids → local uids)
        const want = e.sceneGraph ? (mapUids(e.sceneGraph, (g) => this.layout.uidOf(String(g))) as Record<string, unknown>) : null;
        const wantParent = want ? (want["parent-uid"] as number | null) : null;
        const parent = call(m, mm.parentOf) as Model | null;
        if (parent) {
          let parentUid: number | null = null;
          try { parentUid = (call(parent, mm.save) as { uid?: number }).uid ?? null; } catch { /* keep null */ }
          if (parentUid !== wantParent) call(parent, mm.removeChild, m);
        }
        call(m, mm.sceneGraph, want ? { sceneGraphData: want } : {}, undefined);
      }
      if (differs(cur?.mesh, e.mesh)) {
        if (e.mesh) call(m, mm.meshSet, e.mesh);
        else call(m, mm.meshClear);
      }
      if (differs(cur?.folder, e.folder)) {
        if (e.folder) call(m, mm.folderSet, e.folder);
        else call(m, mm.folderClear);
      }
      if (cur?.showing !== e.showing) call(m, mm.showing, e.showing);
      if (cur?.locked !== e.locked) call(m, mm.locked, e.locked);
    } catch (err) {
      console.warn("[CC] couldn't apply instance settings", op, err);
    }
    const now = this.read(uid);
    if (now) this.known.set(uid, JSON.stringify(now));
    // redraw the layout view (the SDK's documented refresh)
    try {
      (getSdk() as unknown as { layoutView?: { Refresh?: () => void } } | null)?.layoutView?.Refresh?.();
    } catch {
      /* not available */
    }
  }
}
