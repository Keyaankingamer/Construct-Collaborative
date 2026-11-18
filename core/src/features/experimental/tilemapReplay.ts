/** UNVERIFIED_UI — IMPLEMENTED, NOT LIVE TESTED. See docs/UNVERIFIED-UI.md.
 * Assumes a layout ClipboardEvent copies/pastes one whole tilemap, Construct allocates a new
 * UID, and the Instances Bar Delete handler works. Unknown formats never delete the original.
 * Collaboration gids survive replacement; hard-coded Construct UID references cannot survive
 * the new UID automatically. This limitation needs a live test before calling it supported.
 */
import type { TilemapOp } from "@cc/shared";
import type { CollabClient } from "../../client.js";
import type { UI } from "../../ui/ui.js";
import type { LayoutSync } from "../layout.js";
import { getSdk, type SdkProject, type SdkWorldInstance } from "../../sdk.js";
import { SEL } from "../../selectors.js";
import { findLayoutPane, getActiveDoc, getObjectTypeNames } from "../../editor.js";
import { sleep, synthCopy, synthKey, synthPaste } from "../../dom.js";
import { propsSubject } from "../propsLock.js";
import { deleteThroughSelection } from "../instanceDelete.js";
import type { EditorAccess } from "./editorAccess.js";
import { inspectTilemapClipboard, mergeTilemapClipboard, replaceTilemap, type TilemapSwapStage } from "./tilemapModel.js";
import { until } from "./dialogTools.js";

function selectedPlugin(): string {
  const row = [...document.querySelectorAll(`${SEL.propertiesBar} ${SEL.propRow}`)]
    .find((r) => r.querySelector(SEL.propName)?.textContent?.trim() === "Plugin");
  const control = row?.querySelector(SEL.propControl) as HTMLInputElement | null;
  return (control?.value ?? row?.querySelector(SEL.propValue)?.textContent ?? "").trim();
}
function instances(project: SdkProject, layout: string): Map<number, SdkWorldInstance> {
  const result = new Map<number, SdkWorldInstance>();
  for (const name of getObjectTypeNames()) {
    let all: unknown[];
    try { all = project.GetObjectTypeByName(name)?.GetAllInstances() ?? []; }
    catch { continue; } // single-global plugins throw here (previously verified)
    for (const item of all) {
      const inst = item as SdkWorldInstance;
      if (inst.GetLayout?.()?.GetName() === layout) result.set(inst.GetUID(), inst);
    }
  }
  return result;
}

export class UnverifiedTilemapReplay {
  private dirty = true;
  private fingerprints = new Map<string, string>();
  private stages = new WeakMap<TilemapOp, TilemapSwapStage>();
  private lastFailure = "";

  constructor(private client: CollabClient, private ui: UI, private layout: LayoutSync, private access: EditorAccess) {
    // Observe real user edits only. NEVER synthesize pointer/mouse events on the layout view.
    for (const event of ["pointerup", "keyup"]) document.addEventListener(event, (e) => {
      if (e.isTrusted && getActiveDoc()?.kind === "layout") this.dirty = true;
    }, true);
  }

  capture() {
    if (!this.dirty || !this.client.live || !this.access.idle()) return;
    const doc = getActiveDoc();
    const subject = propsSubject();
    if (doc?.kind !== "layout" || subject?.uid === undefined || !/^tilemap$/i.test(selectedPlugin())) return;
    this.dirty = false;
    try {
      const sdk = getSdk();
      const inst = sdk?.project.GetInstanceByUID(subject.uid) as SdkWorldInstance | null;
      if (!inst || inst.GetObjectType().GetName() !== subject.objectType || inst.GetLayout()?.GetName() !== doc.name) return;
      const target = findLayoutPane(doc.name)?.querySelector(SEL.layoutScroll);
      if (!target) throw new Error("Layout clipboard target not found");
      const clipboard = synthCopy(target);
      const copy = inspectTilemapClipboard(clipboard);
      if (copy.uid !== subject.uid || copy.objectType !== subject.objectType) throw new Error("Clipboard is not the selected tilemap instance");
      const gid = this.layout.gidOf(subject.uid);
      if (this.fingerprints.get(gid) === copy.fingerprint) return;
      this.client.submit({ k: "inst.tilemap", objectType: subject.objectType, layout: doc.name, gid, clipboard });
      this.fingerprints.set(gid, copy.fingerprint);
      this.lastFailure = "";
      this.ui.banner("tilemap-capture", null);
    } catch (e) {
      const reason = String((e as Error).message);
      if (reason !== this.lastFailure) console.warn("[CC] UNVERIFIED_UI tilemap capture:", reason);
      this.lastFailure = reason;
      this.ui.banner("tilemap-capture", "Tilemap changes could not be shared in this editor version.", "#FFC53D");
    }
  }

  reset() { this.dirty = true; this.fingerprints.clear(); this.stages = new WeakMap(); this.lastFailure = ""; this.ui.banner("tilemap-capture", null); }

  async apply(op: TilemapOp, current: () => boolean): Promise<boolean> {
    const sdk = getSdk();
    const bar = this.access.instancesBar();
    if (!sdk || !bar || !current()) return false;
    const want = inspectTilemapClipboard(op.clipboard);
    if (want.objectType !== op.objectType) return false;
    const before = propsSubject();
    const focus = document.activeElement as HTMLElement | null;
    const stage = this.stages.get(op) ?? {};
    this.stages.set(op, stage);
    const lookup = (uid: number) => sdk.project.GetInstanceByUID(uid) as SdkWorldInstance | null;
    const copyInstance = (uid: number) => {
      const inst = lookup(uid);
      if (!inst) return null;
      if (!current() || inst.GetLayout()?.GetName() !== op.layout || inst.GetObjectType().GetName() !== op.objectType ||
        !this.access.selectInstance(uid) || propsSubject()?.uid !== uid || !/^tilemap$/i.test(selectedPlugin())) return null;
      const target = findLayoutPane(op.layout)?.querySelector(SEL.layoutScroll);
      if (!target) return null;
      const data = inspectTilemapClipboard(synthCopy(target));
      if (data.uid !== uid || data.objectType !== op.objectType) return null;
      return { uid, objectType: op.objectType, layout: op.layout, fingerprint: data.fingerprint };
    };
    try {
      const ok = await this.layout.withInstanceMutation(() => replaceTilemap(op, stage, {
        current,
        target: () => this.layout.uidOf(op.gid),
        read: async (uid) => copyInstance(uid),
        paste: async () => {
          const original = stage.oldUid === undefined ? null : lookup(stage.oldUid);
          const target = findLayoutPane(op.layout)?.querySelector(SEL.layoutScroll);
          if (!current() || !original || !target) return [];
          const prior = instances(sdk.project, op.layout);
          if (!this.access.selectInstance(original.GetUID()) || propsSubject()?.uid !== original.GetUID()) return [];
          const base = synthCopy(target);
          const baseInfo = inspectTilemapClipboard(base);
          if (baseInfo.uid !== original.GetUID() || baseInfo.objectType !== op.objectType) return [];
          const merged = mergeTilemapClipboard(base, op.clipboard);
          synthPaste(target, merged);
          await until(() => [...instances(sdk.project, op.layout).keys()].some((uid) => !prior.has(uid)), current, 3000);
          const fresh = [...instances(sdk.project, op.layout).keys()].filter((uid) => !prior.has(uid));
          for (const uid of fresh) this.layout.stageInstance(uid);
          return fresh;
        },
        prepare: (newUid, oldUid) => {
          const old = lookup(oldUid), replacement = lookup(newUid);
          const layer = old?.GetLayer?.()?.GetName();
          if (!current() || !old || !replacement || layer === undefined) return false;
          if (!this.access.setLayer(newUid, op.layout, layer)) return false;
          // Preserve the receiver's latest transform, including moves received during the paste.
          replacement.SetXY(old.GetX(), old.GetY());
          replacement.SetSize(old.GetWidth(), old.GetHeight());
          replacement.SetAngle(old.GetAngle());
          replacement.SetOpacity?.(old.GetOpacity?.() ?? 1);
          return true;
        },
        deleteOld: async (uid) => {
          if (!current()) return false;
          const gone = await deleteThroughSelection(uid, op.layout, {
            find: (id) => {
              if (!current()) throw new Error("Project changed");
              const i = lookup(id);
              return i ? { uid: i.GetUID(), layout: i.GetLayout()?.GetName() ?? "", objectType: i.GetObjectType().GetName() } : null;
            },
            select: (id) => this.access.selectInstance(id), selected: propsSubject,
            erase: () => synthKey(bar, "Delete", "Delete", 46), wait: () => sleep(50),
          });
          if (gone) this.layout.noteReplacementDelete(uid, op.layout);
          return gone;
        },
        commit: (oldUid, newUid) => {
          const replacement = lookup(newUid);
          if (!current() || !replacement) throw new Error("Replacement disappeared");
          this.layout.replaceInstance(op.gid, oldUid, replacement);
        },
      }));
      if (ok && current()) this.fingerprints.set(op.gid, want.fingerprint);
      return ok;
    } finally {
      if (current()) {
        if (before?.uid !== undefined && lookup(before.uid)) this.access.selectInstance(before.uid);
        else if (before?.uid === stage.oldUid && stage.committed && stage.newUid !== undefined) this.access.selectInstance(stage.newUid);
        else if (before) this.access.selectObjectType(before.objectType);
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      }
    }
  }
}
