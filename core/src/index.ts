// Construct Collab in-editor core. The desktop app (app/) injects it into editor.construct.net at
// document start (with the crash guard in front). For development in a plain browser it can also be
// pasted into the console with window.__ccLoopback / __ccDevRelay set (see transport.ts).
import { CORE_VERSION, RoomCore } from "@cc/shared";
import { CollabClient } from "./client.js";
import { AppTransport, LoopbackTransport, WindowRelayTransport, startLoopbackHost, type Settings, type Transport } from "./transport.js";
import { app, inApp, type AppState, type RoomTarget } from "./app.js";
import { addonInstallFinished, addonState, promptAddonInstall } from "./addon.js";
import { getActiveDoc, getDocTabs, getEdition, getRelease, installFocusTracking, openDoc } from "./editor.js";
import { PreviewSync } from "./features/previewSync.js";
import { ProjectShare } from "./features/projectShare.js";
import { PropsLock } from "./features/propsLock.js";
import { PropsReplay } from "./features/propsReplay.js";
import { SEL, PROBES, VERIFIED_ON } from "./selectors.js";
import { UI } from "./ui/ui.js";
import { EventSheetSync } from "./features/eventsheet.js";
import { LayoutSync } from "./features/layout.js";
import { ImageLocks } from "./features/images.js";
import { StructureSync } from "./features/structureSync.js";
import { InstanceExtrasSync } from "./features/instanceExtras.js";
import { UndoGuard } from "./features/undoGuard.js";
import { StructureWatch, snapshotProject } from "./features/structure.js";
import { TypeSync } from "./features/typeSync.js";
import { ProjectFileSync } from "./features/projectFiles.js";
import { getSdk } from "./sdk.js";
import { health } from "./health.js";
import { installGuard } from "./guard.js";
import { every, log, quiet, sleep, uuid } from "./dom.js";

declare global {
  interface Window {
    __constructCollab?: { client: CollabClient; ui: UI; version: string; events: EventSheetSync; layout?: unknown; props?: unknown; types?: unknown };
  }
}

const LS_DEV = "constructCollab.devSettings";
const LS_ADDON_PROMPTED = "constructCollab.addonPrompted";

function devSettings(): Settings {
  let s: Partial<Settings> = {};
  try {
    s = JSON.parse(localStorage.getItem(LS_DEV) ?? "{}");
  } catch {
    /* ignore */
  }
  const out: Settings = { userId: s.userId ?? uuid(), name: s.name ?? "Collaborator", color: s.color, serverUrl: "dev", autoConnect: true };
  try {
    localStorage.setItem(LS_DEV, JSON.stringify(out));
  } catch {
    /* ignore */
  }
  return out;
}

async function waitForEditor() {
  for (let i = 0; i < 600; i++) {
    if (document.querySelector(SEL.mainTabbar) && document.querySelector(SEL.projectBar)) return true;
    await sleep(500);
  }
  return false;
}

async function main() {
  if (window.__constructCollab) return;
  // Only the editor itself (not sign-in pages, previews or other construct.net pages).
  if (location.hostname !== "editor.construct.net") return;
  // Not a popup either (on macOS, windows the editor opens share its injected scripts).
  if (window.opener) return;
  if (!(await waitForEditor())) return console.warn("[CC] Construct editor UI not found; Construct Collab disabled.");

  const failed = Object.entries(PROBES).flatMap(([f, ps]) => ps.filter((p) => !p.check()).map((p) => `${f}: ${p.name}`));
  if (failed.length) {
    console.warn(`[CC] Self-test failures (selectors verified on ${VERIFIED_ON}, editor is ${getRelease()}):`, failed);
    for (const f of failed) health.fail(f.split(":")[0] as Parameters<typeof health.fail>[0], f, 1);
  }

  // ---- where we get settings and the connection from ----
  const appMode = inApp();
  const devRelay = (window as { __ccDevRelay?: { win: Window; origin: string } }).__ccDevRelay;
  const loopback = (window as { __ccLoopback?: "host" | "client" }).__ccLoopback;
  if (!appMode && !devRelay && !loopback) return console.info("[CC] Not running inside the Construct Collab app.");
  let state: AppState | null = null;
  if (appMode) {
    try {
      state = await app().state();
    } catch (e) {
      return console.warn("[CC] Couldn't talk to the Construct Collab app:", e);
    }
  }
  if (loopback === "host") startLoopbackHost(new RoomCore({ name: "Loopback room", allowGuests: true }));
  const transport: Transport = appMode ? new AppTransport() : loopback ? new LoopbackTransport() : new WindowRelayTransport(devRelay!.win, devRelay!.origin);

  const settings: Settings = state
    ? { userId: state.profile?.userId ?? uuid(), name: state.profile?.name ?? "Collaborator", color: state.profile?.color, serverUrl: "", autoConnect: false }
    : devSettings();

  // "presync": answers sync-before-preview requests (others only wait for members who do)
  const caps = () => [...health.caps(["presence", "events", ...(getSdk() ? (["layout", "images"] as const) : [])]), "presync", ...(getSdk() ? ["structure", "extras"] : [])];
  const client = new CollabClient(transport, settings, { edition: getEdition, release: getRelease, caps });
  let room: RoomTarget | null = null;
  let joinGen = 0;
  let joinedEdition = getEdition();
  const joinRoom = (r: RoomTarget | null) => {
    room = r;
    const gen = ++joinGen;
    client.disconnect();
    if (!r) return;
    client.settings.serverUrl = r.url;
    client.settings.password = r.password || undefined;
    client.settings.autoConnect = true;
    // Construct fills in the account name/tier a moment after its UI appears. Joining before that
    // would send edition "unknown" and skip the sign-in/tier checks, so wait for it (max 20 s).
    quiet(
      (async () => {
        for (let i = 0; i < 40 && getEdition() === "unknown"; i++) await sleep(500);
        if (gen !== joinGen) return;
        joinedEdition = getEdition();
        client.connect();
      })(),
    );
  };
  // The room checks sign-in and tier only at hello. If the account changes afterwards (Construct
  // finished loading it, or the user signed in/out), rejoin so the room checks again. This also
  // lets someone turned away as a guest in automatically once they sign in.
  let tierRetryAt = 0;
  every(2000, () => {
    const ed = getEdition();
    if (room && ed !== "unknown" && ed !== joinedEdition) {
      log(`account changed (${joinedEdition} → ${ed}); rejoining`);
      joinRoom(room);
    } else if (room && client.status === "rejected" && client.lastReject === "edition-mismatch" && Date.now() > tierRetryAt) {
      // The room's tier is whoever is in it: it changes as people leave or rejoin (e.g. someone
      // whose account was misread while Construct loaded). Try again every 10 s.
      if (tierRetryAt) joinRoom(room);
      tierRetryAt = Date.now() + 10_000;
    } else if (client.status !== "rejected") tierRetryAt = 0;
  });

  let following: string | null = null;
  let projectShare: ProjectShare | null = null;
  const ui = new UI(client, {
    onLeave: () => (appMode ? quiet(app().leaveRoom()) : client.disconnect()),
    onOpenHome: appMode ? () => quiet(app().showHome()) : undefined,
    onFollow: (sid) => {
      following = sid;
      const m = sid ? client.members.get(sid) : null;
      ui.followFrame(m?.user.color ?? null, m?.user.name);
      if (m?.presence.doc) openDoc(m.presence.doc);
    },
    following: () => following,
    room: () => room,
    activeSheet: () => {
      const d = getActiveDoc();
      return d?.kind === "eventsheet" ? d.name : null;
    },
    onResyncSheet: (sheet) => quiet(events.sendSheetReplace(sheet)),
    onSyncProject: transport instanceof AppTransport ? () => projectShare?.requestFullSync() : undefined,
    addon: () => addonState(),
    onInstallAddon: () => quiet(installAddon()),
  });

  const showHealth = (f: string, msg: string) =>
    ui.banner(`health:${f}`, msg, "#E5484D", { label: "Dismiss", run: () => ui.banner(`health:${f}`, null) });
  for (const [f, msg] of health.disabled) showHealth(f, msg);
  health.onDisable = showHealth;

  installFocusTracking();
  const events = new EventSheetSync(client, ui);
  const layout = new LayoutSync(client, ui);
  const images = new ImageLocks(client, ui);
  const types = new TypeSync(client, ui, images);
  const structure = new StructureSync(client, ui);
  every(2000, () => client.refreshCaps()); // e.g. the Collab object was just added: tell the room (D75)
  new InstanceExtrasSync(client, layout);
  new UndoGuard(client, ui);
  new StructureWatch(client, ui, structure);
  new ProjectFileSync(client, ui, layout);

  // ---- the bridge addon (layout + image sync) ----
  const projectOpen = () => snapshotProject().size > 0;
  let watchingInstall = false;
  /** Opens Construct's install dialog; resolves true if it appeared. */
  async function installAddon(): Promise<boolean> {
    if (!promptAddonInstall()) {
      ui.toast("This build doesn't include the addon file.", "#E5484D");
      return false;
    }
    let shown = false;
    for (let i = 0; i < 10 && !shown; i++) {
      await sleep(200);
      shown = !!document.querySelector(SEL.addonInstallDialog);
    }
    if (!shown) return false;
    ui.toast("Construct is asking to install the Construct Collab addon (for layout and image sync): click Install.", undefined, 9000);
    if (watchingInstall) return true;
    watchingInstall = true;
    // When Construct says it's done, offer the restart it needs.
    let tries = 0;
    const timer = setInterval(() => {
      if (++tries > 1200) return clearInterval(timer), (watchingInstall = false);
      if (!addonInstallFinished()) return;
      clearInterval(timer);
      watchingInstall = false;
      ui.banner(
        "addon",
        projectOpen()
          ? "Addon installed. Save your project, then restart Construct to finish (reload this window: Ctrl+R / Cmd+R)."
          : "Addon installed. Restart Construct to finish.",
        "#46A758",
        { label: projectOpen() ? "Later" : "Restart now", run: () => (projectOpen() ? ui.banner("addon", null) : location.reload()) },
      );
    }, 500);
    return true;
  }
  // First run: the app sets the addon up for you. Wait until Construct is idle (no welcome tour or
  // other dialog open), and only count it as done once Construct's install dialog actually showed.
  if (appMode) {
    let attempts = 0;
    let busy = false;
    const prompted = () => {
      try {
        return localStorage.getItem(LS_ADDON_PROMPTED) === "1";
      } catch {
        return true;
      }
    };
    every(2500, () => {
      if (busy || attempts >= 6 || prompted() || addonState() !== "missing" || document.querySelector(SEL.openDialog)) return;
      attempts++;
      busy = true;
      quiet(
        installAddon().then((shown) => {
          busy = false;
          if (shown)
            try {
              localStorage.setItem(LS_ADDON_PROMPTED, "1");
            } catch {
              /* ignore */
            }
        }),
      );
    });
  }
  // Tell users in a room when layouts/images can't sync because the project lacks the addon object.
  let addonHintShown = "";
  every(3000, () => {
    const st = addonState();
    const key = client.live && projectOpen() ? `${st}` : "";
    if (key === addonHintShown) return;
    addonHintShown = key;
    if (key === "missing")
      ui.banner("addonHint", "Layout and image sync need the Construct Collab addon.", "#FFC53D", { label: "Install addon", run: () => (ui.banner("addonHint", null), quiet(installAddon())) });
    else if (key === "installed")
      ui.banner(
        "addonHint",
        "For layout and image sync, add the Construct Collab object to this project once: right-click a layout → Insert new object → Construct Collab, then save. Everyone else gets it with the project.",
        "#FFC53D",
        { label: "Dismiss", run: () => ui.banner("addonHint", null) },
      );
    else ui.banner("addonHint", null);
  });

  // ---- report to the app's home window ----
  if (appMode) {
    let lastReport = "";
    every(1500, () => {
      const status = {
        signedIn: !/^guest$/i.test(document.querySelector(SEL.accountName)?.textContent?.trim() ?? "Guest"),
        edition: getEdition(),
        addon: addonState(),
        project: document.querySelector(`${SEL.treeProject} > ${SEL.treeItemWrap} ${SEL.treeItemName}`)?.textContent?.trim() ?? null,
        connection: client.status === "live" ? `live:${client.members.size + 1}` : client.status,
        color: client.live ? client.color : null,
        taken: client.live ? [...client.members.values()].map((m) => ({ color: m.user.color, name: m.user.name })) : [],
      };
      const k = JSON.stringify(status);
      if (k === lastReport) return;
      lastReport = k;
      quiet(app().reportStatus(status));
    });
  }

  // ---- Preview: sync everything with everyone first (previewSync.ts) ----
  new PropsLock(client, ui);
  const propsReplay = new PropsReplay(client, ui, layout);
  new PreviewSync(client, ui, events, layout, propsReplay);
  if (transport instanceof AppTransport) projectShare = new ProjectShare(client, ui, transport, () => !!room?.hosting, events, layout, () => quiet(installAddon()), propsReplay);

  // ---- document presence (active doc + open tabs) ----
  let lastDocKey = "";
  const docPresence = () => {
    const doc = getActiveDoc();
    const open = getDocTabs().map(({ kind, name }) => ({ kind, name }));
    const key = JSON.stringify([doc, open]);
    if (key !== lastDocKey) {
      lastDocKey = key;
      client.setPresence({ doc: doc ?? null, openDocs: open });
    }
  };
  every(400, docPresence);
  // D62: switching tabs shows up for others on the next frame, not at the next 400 ms check
  let docSoon = false;
  for (const t of ["pointerup", "keyup"])
    document.addEventListener(t, (e) => {
      if (!e.isTrusted || docSoon) return;
      docSoon = true;
      requestAnimationFrame(() => {
        docSoon = false;
        docPresence();
      });
    }, { capture: true, passive: true });

  // ---- idle ----
  let lastInput = Date.now();
  let idle = false;
  for (const ev of ["pointermove", "keydown", "wheel"]) document.addEventListener(ev, () => (lastInput = Date.now()), { passive: true, capture: true });
  every(2000, () => {
    const nowIdle = Date.now() - lastInput > 60_000;
    if (nowIdle !== idle) {
      idle = nowIdle;
      client.setPresence({ idle: nowIdle || null });
    }
  });

  // ---- follow mode ----
  client.on("presence", (sid, patch) => {
    if (sid === following && patch.doc) openDoc(patch.doc);
  });
  client.on("members", () => {
    if (following && !client.members.has(following)) {
      following = null;
      ui.followFrame(null);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && following) {
      following = null;
      ui.followFrame(null);
    }
    if (e.altKey && e.shiftKey && e.code === "KeyD") (globalThis as { __ccDebug?: boolean }).__ccDebug = !(globalThis as { __ccDebug?: boolean }).__ccDebug;
  });

  // ---- connection lifecycle ----
  let lastClash = "";
  client.on("status", (s, text) => {
    if (s === "rejected") ui.banner("reject", `Construct Collab: ${text}`, "#E5484D", { label: "OK", run: () => ui.banner("reject", null) });
    if (s === "live") {
      ui.banner("reject", null);
      // Colours are unique per room: if ours was taken we got another one. Say so.
      const want = client.settings.color?.toUpperCase();
      const clash = want && client.color.toUpperCase() !== want ? `${want}>${client.color}` : "";
      if (clash && clash !== lastClash) {
        const owner = [...client.members.values()].find((m) => m.user.color.toUpperCase() === want);
        ui.toast(
          `${owner ? `${owner.user.name} is already using that colour` : "Your colour is taken"}, so you're this colour in this room. Pick a free one in the Collab window.`,
          client.color,
          8000,
        );
      }
      lastClash = clash;
    }
  });
  client.on("resync", (reason) =>
    ui.banner("resync", `${reason}. Open event sheets repair themselves from the host's copy; if layouts or images look different, reload the project from the latest shared save.`, "#FFC53D", { label: "Dismiss", run: () => ui.banner("resync", null) }),
  );
  // Say goodbye when the window closes/reloads so others don't see a ghost.
  window.addEventListener("pagehide", () => transport.close());

  if (appMode) {
    quiet(
      app().onProfile((p) => {
        const changed = p.name !== client.settings.name || p.color !== client.settings.color;
        client.settings.userId = p.userId;
        if (changed) client.updateProfile(p.name, p.color); // in place: no leave/rejoin
        ui.renderStrip();
      }),
    );
    quiet(app().onRoom((r) => joinRoom(r)));
    if (state?.room) joinRoom(state.room);
  } else client.connect();

  window.__constructCollab = { client, ui, version: CORE_VERSION, events, layout, props: propsReplay, types }; // layout/props: debugging handles
  console.info(`[CC] Construct Collab ${CORE_VERSION} ready (${transport.kind} transport, editor ${getRelease()}, ${getEdition()} account).`);
}

installGuard();
quiet(main());
