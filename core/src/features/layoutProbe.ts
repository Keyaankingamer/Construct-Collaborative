// Reach the ILayout of the open layout even when it has no objects (D39).
// The editor SDK only hands out ILayout objects through instances on them, so a collaborator's new
// object for an empty layout had nowhere to go. SDK.UI.Util.AddDragDropFileImportHandler gives a
// handler registered with `toLayoutView: true` the active ILayoutView (verified r506.4): we drop a
// tiny marker file on document.body (no mouse event on the layout view) and read GetLayout().
// Handlers can't be removed, so one is registered for the session; it claims only our marker file.

import type { SdkLayout } from "../sdk.js";
import { sleep } from "../dom.js";

export const PROBE_FILE = "construct-collab-layout.probe";

type DropHandler = (name: string, file: File, opts?: { layoutView?: { GetLayout?(): SdkLayout | null } }) => Promise<boolean> | boolean;
interface SdkUtil { AddDragDropFileImportHandler(h: DropHandler, opts: { isZipFormat?: boolean; toLayoutView?: boolean }): void }

let registeredOn: SdkUtil | null = null;
let waiting: ((l: SdkLayout | null) => void) | null = null;

function util(): SdkUtil | null {
  const u = (globalThis as { SDK?: { UI?: { Util?: SdkUtil } } }).SDK?.UI?.Util;
  return u?.AddDragDropFileImportHandler ? u : null;
}

function defaultDrop() {
  const dt = new DataTransfer();
  dt.items.add(new File([""], PROBE_FILE, { type: "application/octet-stream" }));
  for (const t of ["dragenter", "dragover", "drop"]) document.body.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
}

/** The active layout view's ILayout, or null (no SDK, no layout view, or no answer within `ms`). */
export async function probeActiveLayout(drop: () => void = defaultDrop, ms = 2000): Promise<SdkLayout | null> {
  const u = util();
  if (!u || waiting) return null;
  if (registeredOn !== u) {
    registeredOn = u;
    u.AddDragDropFileImportHandler(
      (name, _file, opts) => {
        if (name !== PROBE_FILE) return false; // anything else is the user's own drop
        const done = waiting;
        waiting = null;
        done?.(opts?.layoutView?.GetLayout?.() ?? null);
        return true;
      },
      { isZipFormat: false, toLayoutView: true },
    );
  }
  const answer = new Promise<SdkLayout | null>((resolve) => (waiting = resolve));
  try {
    drop();
  } catch (e) {
    waiting = null;
    console.warn("[CC] layout probe drop failed", e);
    return null;
  }
  const result = await Promise.race([answer, sleep(ms).then(() => null)]);
  waiting = null;
  return result;
}
