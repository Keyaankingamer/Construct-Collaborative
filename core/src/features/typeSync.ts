// Object types, families and containers live (owner round 8, D56). Before, adding or deleting an
// object type needed the host to share the whole project again (D23) and everyone to reload it.
// Sender (every 1.5 s, once the Project Bar has been the same for two checks): object types and
// families added / deleted / renamed in the Project Bar, family members and containers through the SDK.
// Receiver, through the editor SDK (verified r506.4): IProject.CreateObjectType(pluginId, name),
// CreateFamily(name, members), IFamily.SetMembers, IObjectType.CreateContainer([all members]),
// IContainer.SetSelectMode / RemoveObjectType, IObjectClass.Delete(). A rename has no SDK call: the
// Project Bar item's inline name box is used (clicking a selected tree item opens it, verified).
// A new type's plugin ID comes from Construct's own object type (editorInternals.pluginIdOf); its
// images follow as an img.replace, its behaviors / effects / instance variables through their dialogs.
import type { CollabClient } from "../client.js";
import type { UI } from "../ui/ui.js";
import type { ContainersOp, TypeOp } from "@cc/shared";
import { SEL } from "../selectors.js";
import { every, isShown, log, quiet, sleep } from "../dom.js";
import { clickTreeItem } from "./settingsScope.js";
import { controlValue, rowLabel, setControl } from "./propsRows.js";
import { getSdk, typeCreating, type SdkObjectType } from "../sdk.js";
import { pluginIdOf, ensureTypeInstance, typeInstance } from "../editorInternals.js";
import { projectKey } from "../editor.js";
import type { ImageLocks } from "./images.js";

type Snap = { types: Set<string>; families: Set<string> };

/** "A,B|normal;C,D|wrap": every container's members and select mode. */
function containersOf(types: Iterable<string>): { key: string; list: ContainersOp["containers"] } {
  const sdk = getSdk();
  const seen = new Set<string>();
  const list: ContainersOp["containers"] = [];
  for (const name of types) {
    const ot = sdk?.project.GetObjectTypeByName(name);
    try {
      if (!ot?.IsInContainer?.()) continue;
      const c = ot.GetContainer?.();
      if (!c) continue;
      const members = c.GetMembers().map((m) => m.GetName()).sort();
      const id = members.join(",");
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({ members, selectMode: c.GetSelectMode() });
    } catch { /* not a world type */ }
  }
  list.sort((a, b) => a.members.join(",").localeCompare(b.members.join(",")));
  return { key: list.map((c) => `${c.members.join(",")}|${c.selectMode}`).join(";"), list };
}

function familyMembers(name: string): string[] | null {
  try {
    return getSdk()?.project.GetFamilyByName?.(name)?.GetMembers().map((m) => m.GetName()).sort() ?? null;
  } catch {
    return null;
  }
}

export class TypeSync {
  private base: Snap | null = null;
  private candidate: string | null = null;
  private families = new Map<string, string>(); // family → members key as last shared
  private containersKey: string | null = null;
  /** new types whose plugin we couldn't read yet: name → tries */
  private unsent = new Map<string, number>();
  private renames: { from: string; to: string; kind: string }[] = [];
  /** object type → plugin ID, as last seen (a rename keeps the plugin; delete + add of another doesn't) */
  private plugins = new Map<string, string>();

  constructor(private client: CollabClient, private ui: UI, private images: ImageLocks) {
    client.on("op", (op, sid) => {
      if (sid === client.sessionId || !op.k.startsWith("type.") || op.k === "type.ivars" || op.k === "type.components") return;
      quiet(this.apply(op as TypeOp | ContainersOp, client.memberName(sid)));
    });
    every(400, () => this.tick()); // D60: was 1.5 s (a change is sent after two equal checks)
    every(200, () => quiet(this.runRenames()));
  }

  /** A different project: start over. */
  reset() {
    this.base = null;
    this.candidate = null;
    this.families.clear();
    this.containersKey = null;
    this.unsent.clear();
  }

  /** Is this structure synced live here (so no project re-share is needed for it)? */
  static live(): boolean {
    return !!getSdk();
  }

  /** Object types and families in the Project Bar, confirmed through the SDK. (A family's item has
   *  "parentItem" like a folder, its members being listed under it: snapshotProject skips it.) */
  private snap(): Snap {
    const p = getSdk()?.project;
    const types = new Set<string>(), families = new Set<string>();
    for (const it of document.querySelectorAll(`${SEL.projectBar} ${SEL.treeItem}`)) {
      const name = it.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim();
      if (!name || it.parentElement?.parentElement?.matches(SEL.tree)) continue; // root folders
      if (it.classList.contains("objectType") && p?.GetObjectTypeByName(name)) types.add(name);
      else if (it.classList.contains("family") && p?.GetFamilyByName?.(name)) families.add(name);
    }
    return { types, families };
  }

  private project: string | null = null;

  private tick() {
    const sdk = getSdk();
    if (!this.client.live || !sdk) return;
    // Another project opened (e.g. the host's copy): its types aren't changes to send.
    const pk = projectKey();
    if (pk !== this.project) {
      this.project = pk;
      this.reset();
    }
    // Names are in flux while an inline name box is open or a dialog (e.g. Insert New Object) is up.
    if (document.querySelector(SEL.treeEditInput) || [...document.querySelectorAll(SEL.openDialogs)].some(isShown)) return;
    const now = this.snap();
    if (!this.base || (this.base.types.size === 0 && now.types.size > 0)) {
      // a project was just opened: that's the baseline
      this.base = now;
      for (const t of now.types) this.notePlugin(t);
      for (const f of now.families) this.families.set(f, (familyMembers(f) ?? []).join(","));
      this.containersKey = containersOf(now.types).key;
      return;
    }
    if (now.types.size === 0) return; // closing / reloading
    const key = [...now.types].sort().join("\u0001") + "\u0002" + [...now.families].sort().join("\u0001");
    const baseKey = [...this.base.types].sort().join("\u0001") + "\u0002" + [...this.base.families].sort().join("\u0001");
    if (key !== baseKey) {
      if (this.candidate !== key) return void (this.candidate = key); // stable for two checks first
      this.candidate = null;
      const before = this.base;
      this.base = now;
      this.sendStructure(before, now);
    }
    for (const name of [...this.unsent.keys()]) this.sendCreate(name);
    // family members
    for (const f of now.families) {
      const m = familyMembers(f);
      if (!m) continue;
      const k = m.join(",");
      if (this.families.get(f) !== k) {
        const had = this.families.has(f);
        this.families.set(f, k);
        if (had && m.length) this.client.submit({ k: "type.family", name: f, members: m });
      }
    }
    // containers
    const c = containersOf(now.types);
    if (this.containersKey !== null && c.key !== this.containersKey) this.client.submit({ k: "type.containers", containers: c.list });
    this.containersKey = c.key;
  }

  private sendStructure(before: Snap, now: Snap) {
    for (const kind of ["types", "families"] as const) {
      const added = [...now[kind]].filter((n) => !before[kind].has(n));
      const removed = [...before[kind]].filter((n) => !now[kind].has(n));
      // one gone and one new in the same step, of the same plugin: a rename (as the Project Bar does it)
      const samePlugin = kind === "families" || (this.plugins.get(removed[0]) ?? "") === (this.notePlugin(added[0] ?? "") ?? "?");
      if (added.length === 1 && removed.length === 1 && samePlugin) {
        log("type.rename", removed[0], "→", added[0]);
        this.client.submit({ k: "type.rename", from: removed[0], to: added[0] });
        if (kind === "families") this.families.set(added[0], this.families.get(removed[0]) ?? "");
        continue;
      }
      for (const n of removed) {
        this.client.submit({ k: "type.delete", name: n });
        this.plugins.delete(n);
        this.families.delete(n);
      }
      for (const n of added) {
        if (kind === "types") this.sendCreate(n);
        else {
          const m = familyMembers(n);
          if (m?.length) this.client.submit({ k: "type.family", name: n, members: m });
          this.families.set(n, (m ?? []).join(","));
        }
      }
    }
  }

  private notePlugin(name: string): string | null {
    const ot = name ? getSdk()?.project.GetObjectTypeByName(name) : null;
    const id = ot ? pluginIdOf(ot) : null;
    if (id) this.plugins.set(name, id);
    return id;
  }

  private sendCreate(name: string) {
    const ot = getSdk()?.project.GetObjectTypeByName(name);
    const pluginId = ot ? pluginIdOf(ot) : null;
    if (!ot || !pluginId) {
      const tries = (this.unsent.get(name) ?? 0) + 1;
      if (tries > 5) {
        this.unsent.delete(name);
        console.warn("[CC] couldn't read the plugin of new object type", name);
        this.client.submit({ k: "struct.notice", what: `added object type "${name}"` });
      } else this.unsent.set(name, tries);
      return;
    }
    this.unsent.delete(name);
    this.plugins.set(name, pluginId);
    // An object with no layout instances (Array, Dictionary…) keeps its settings on its one
    // instance: send its UID so everyone's copy gets the same instance (sync audit).
    let instanceUid: number | undefined;
    try { ot.GetAllInstances(); } catch { instanceUid = typeInstance(ot)?.GetUID(); }
    log("type.create", name, pluginId, instanceUid);
    this.client.submit({ k: "type.create", name, pluginId, ...(instanceUid !== undefined ? { instanceUid } : {}) });
    // Its images (a Sprite's drawing, a Tiled Background's texture…) go along.
    let hasImages = false;
    try { hasImages = !!(ot.GetAnimations?.()?.length || ot.GetImage?.()); } catch { /* Text etc. have no images: it throws */ }
    if (hasImages) quiet(this.images.share(name));
  }

  // ------------------------------------------------------------------ receiver
  private async apply(op: TypeOp | ContainersOp, who: string) {
    const sdk = getSdk();
    if (!sdk) return;
    const p = sdk.project;
    try {
      if (op.k === "type.create") {
        if (p.GetObjectClassByName?.(op.name)) return;
        typeCreating(op.name, true);
        try {
          await p.CreateObjectType?.(op.pluginId, op.name);
        } finally {
          typeCreating(op.name, false);
        }
        const made = p.GetObjectTypeByName(op.name);
        if (!made) throw new Error(`created under another name`);
        // its one instance, if it's that kind of object (a type made through the SDK has none)
        if (op.instanceUid !== undefined) ensureTypeInstance(made, op.instanceUid);
        this.base?.types.add(op.name); // ours now: not a local change to send back
        this.plugins.set(op.name, op.pluginId);
        log("type created", op.name);
      } else if (op.k === "type.delete") {
        const c = p.GetObjectClassByName?.(op.name);
        if (!c) return;
        c.Delete();
        this.base?.types.delete(op.name);
        this.base?.families.delete(op.name);
        this.families.delete(op.name);
      } else if (op.k === "type.family") {
        const members = op.members.map((n) => p.GetObjectTypeByName(n)).filter((t): t is SdkObjectType => !!t);
        if (!members.length) return;
        const fam = p.GetFamilyByName?.(op.name);
        if (fam) fam.SetMembers(members);
        else {
          p.CreateFamily?.(op.name, members);
          this.base?.families.add(op.name);
        }
        this.families.set(op.name, (familyMembers(op.name) ?? []).join(","));
      } else if (op.k === "type.rename") {
        this.renames.push({ from: op.from, to: op.to, kind: p.GetFamilyByName?.(op.from) ? "family" : "objectType" });
      } else if (op.k === "type.containers") {
        this.applyContainers(op);
      }
    } catch (e) {
      console.warn("[CC] couldn't apply", op, e);
      // A third-party addon this copy doesn't have (sync audit): say which, and how to get it.
      if (op.k === "type.create" && /plugin|addon/i.test(String((e as Error)?.message ?? e)))
        return void this.ui.toast(`${who} added "${op.name}", which uses the addon "${op.pluginId}" that isn't installed here. Install it, or use "Sync entire project": the host's copy brings its addons.`, "#FFC53D", 10000);
      this.ui.toast(`Couldn't apply ${who}'s change to "${"name" in op ? op.name : "from" in op ? op.from : "containers"}". Ask the host to share the project again.`, "#E5484D", 7000);
    }
  }

  private applyContainers(op: ContainersOp) {
    const p = getSdk()!.project;
    const want = new Map(op.containers.map((c) => [c.members.join(","), c]));
    const names = this.base ? [...this.base.types] : [];
    // dissolve containers that aren't wanted (as they are)
    for (const c of containersOf(names).list) {
      if (want.has(c.members.join(","))) continue;
      const first = p.GetObjectTypeByName(c.members[0]);
      const box = first?.GetContainer?.();
      if (!box) continue;
      for (const m of c.members.slice(1)) {
        const t = p.GetObjectTypeByName(m);
        if (t && box.GetMembers().length > 1) box.RemoveObjectType(t);
      }
    }
    for (const c of op.containers) {
      const types = c.members.map((n) => p.GetObjectTypeByName(n)).filter((t): t is SdkObjectType => !!t);
      if (types.length < 2) continue;
      let box = types[0].IsInContainer?.() ? types[0].GetContainer?.() : null;
      const same = box && box.GetMembers().map((m) => m.GetName()).sort().join(",") === c.members.join(",");
      if (!same) {
        for (const t of types) if (t.IsInContainer?.()) t.GetContainer?.()?.RemoveObjectType(t);
        box = types[0].CreateContainer?.(types) ?? null;
      }
      if (box && box.GetSelectMode() !== c.selectMode) box.SetSelectMode(c.selectMode);
    }
    this.containersKey = containersOf(names).key;
  }

  /** Renames: select the item in the Project Bar and set its Properties bar "Name" row (the inline
   *  name box, set from code, named the type "." in a live test). */
  private renaming = false;
  private async runRenames() {
    if (this.renaming || !this.renames.length) return;
    // not while the user is typing somewhere or a dialog is open
    const a = document.activeElement;
    if ((a && a !== document.body && a.matches("input, textarea, select, [contenteditable]")) || [...document.querySelectorAll(SEL.openDialogs)].some(isShown)) return;
    this.renaming = true;
    const r = this.renames.shift()!;
    try {
      const p = getSdk()?.project;
      if (!p?.GetObjectClassByName?.(r.from) || p.GetObjectClassByName(r.to)) return;
      const item = [...document.querySelectorAll(`${SEL.projectBar} ${SEL.treeItem}.${r.kind}`)]
        .find((i) => i.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim() === r.from);
      const name = item?.querySelector(`:scope > ${SEL.treeItemWrap} ${SEL.treeItemName}`);
      if (!item || !name) throw new Error("not in the Project Bar");
      clickTreeItem(name);
      let control: Element | null | undefined = null;
      for (let i = 0; i < 40; i++) {
        // the first "Name" row: Object type properties / Family properties
        const row = [...document.querySelectorAll(`${SEL.propertiesBar} ${SEL.propRow}`)].find((x) => !x.classList.contains("propertyGroup") && rowLabel(x) === "Name");
        const v = row?.querySelector(SEL.propControl);
        if (v && controlValue(v) === r.from) { control = v; break; }
        await sleep(25);
      }
      if (!control) throw new Error("its Name row didn't show");
      if (!setControl(control, r.to)) throw new Error("Name row not settable");
      for (let i = 0; i < 40 && !p.GetObjectClassByName(r.to); i++) await sleep(25);
      if (!p.GetObjectClassByName(r.to)) throw new Error("name not taken");
      const set = r.kind === "family" ? this.base?.families : this.base?.types;
      set?.delete(r.from);
      set?.add(r.to);
      if (r.kind === "family") this.families.set(r.to, this.families.get(r.from) ?? "");
    } catch (e) {
      console.warn("[CC] couldn't rename", r, e);
      this.ui.toast(`Couldn't rename "${r.from}" to "${r.to}" here. Ask the host to share the project again.`, "#E5484D", 7000);
    } finally {
      this.renaming = false;
    }
  }
}

