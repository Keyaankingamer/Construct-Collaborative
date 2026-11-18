// The "Construct Collab" bridge addon (addon/, D1) gives the core the editor SDK's IProject, which
// layout and image sync need. The app installs it for the user: dropping the .c3addon file on the
// editor opens Construct's own "Install Construct 3 addon" dialog, and the user clicks Install
// (verified r506.4). We never click that dialog ourselves: it's Construct's security prompt.
import { getSdk } from "./sdk.js";
import { SEL } from "./selectors.js";

declare const __ADDON_B64__: string; // injected at build time (tools/build.mjs)

export const ADDON_ID = "ConstructCollab_Bridge";

/** missing = not installed; installed = installed but not in the open project; in-project = working. */
export function addonState(): "missing" | "installed" | "in-project" {
  if (getSdk()) return "in-project";
  const plugins = (globalThis as { SDK?: { Plugins?: Record<string, unknown> } }).SDK?.Plugins;
  return plugins?.[ADDON_ID] ? "installed" : "missing";
}

/** Opens Construct's install dialog for our addon (the user confirms it there). */
export function promptAddonInstall(): boolean {
  if (typeof __ADDON_B64__ !== "string" || !__ADDON_B64__) return false;
  const bytes = Uint8Array.from(atob(__ADDON_B64__), (c) => c.charCodeAt(0));
  const file = new File([bytes], "construct-collab-bridge.c3addon", { type: "application/octet-stream" });
  const dt = new DataTransfer();
  dt.items.add(file);
  // Dispatched on <body>, never on the layout view (synthetic mouse-family events there crash Construct).
  for (const t of ["dragenter", "dragover", "drop"]) document.body.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
  return true;
}

/** True once Construct shows "Addon install finished. Restart Construct…". */
export function addonInstallFinished(): boolean {
  const d = document.querySelector(SEL.okDialog);
  return !!d && /addon install finished/i.test(d.textContent ?? "");
}
