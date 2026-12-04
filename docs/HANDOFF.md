# HANDOFF — Construct Collab (read this first)

> **For any AI or human picking this project up:** this file is the single source of truth for *what the project is, what's done, what's next, and how to continue*. Update the **Status board**, **Checklists** and **Handoff log** before you end a work session.

---

## 1. Project in one paragraph
**Construct Collab** adds **Roblox Studio Team Create-style live collaboration** to the **Construct 3** game editor (`editor.construct.net`):
- **Presence:** each collaborator has a colour, visible mouse cursors, coloured dots on the layouts and event sheets people have open, and remote selections.
- **Live layout sync:** moves, resizes, property edits.
- **Live event sheet sync:** added, changed and deleted events, selection highlights, and WhatsApp-style "…is adding a condition" bubbles with a live preview of the event being built.
- **Image locks:** only one person edits a sprite's images at a time, and everyone receives the updated animations and frames afterwards.

It's built from (see **D20**, which supersedes the extension/exe setup of D2, D8, D9, D15 and D18):
1. A **desktop app** (`app/`, Tauri v2, Windows + macOS, ~10 MB). It opens `editor.construct.net` in its own window (WebView2 on Windows, WKWebView on macOS) and injects the in-editor **collab core** (`core/`: DOM adapters, UI, sync) before any page script. Its native side owns the network connection (the editor's CSP blocks page WebSockets) and a WebSocket server for **hosting**. Its **home window** holds the profile, host/join, a status card, and runs the room authority (`RoomCore`) while hosting.
2. A thin **Construct addon** (single-global plugin) that only **bridges the editor SDK** (`IProject`) to the core. Layout and image sync need it; presence and event sync work without it. The app installs it (drop → Construct's own Install dialog).
3. Optional: the **headless host** (`server/`, `npx construct-collab host`) for an always-on machine; same protocol. Its `bridge` mode is now dev/testing only.

### Owner decisions (2026-11-18)
- **Collab identity ≠ Construct account.** Each collaborator has their own collab profile (id, name, colour) stored by the app (`config.json` in its data folder), so **two people sharing one Construct login can still collaborate**.
- **Construct sign-in required, and tiers must match.** Guests are rejected. Everyone in a room must have the **same Construct tier** (free vs paid), detected from the editor UI. (A dev-only `--allow-guests` server flag exists for testing.)
- **Hosting:** P2P preferred; requiring Tailscale/Radmin VPN to reach a host-run server is acceptable.
- **Team size:** max **5** concurrent collaborators (server-enforced, configurable).
- **Distribution:** aim for public release (Chrome Web Store + Construct Addon Exchange).
- **Footprint:** ~~the extension should be the most "outside Construct" reach possible~~ (superseded 2026-11-18 by D20): **one desktop app instead of extension + exe + manual addon install**, as fast and light as possible, Windows and macOS.

## 2. Status board
| Area | Status |
|---|---|
| Research | ✅ **Done** (2026-11-17, C3 r506.4) → [RESEARCH.md](RESEARCH.md) |
| Architecture / protocol design | ✅ Draft done → [ARCHITECTURE.md](ARCHITECTURE.md) (implementation notes at its top) |
| UI design | ✅ Draft done → [UI-SPEC.md](UI-SPEC.md) |
| Phase 0 spikes | 🟨 S5 (paste placement) ✅ and S6 (option A) ✅ verified live. S1/S2/S7/S9/S10/S13 need a **licensed account and/or the addon in a project**; still open |
| Shared + server | 98 tests pass across shared/core/app; 3 server integration tests are blocked in this sandbox by localhost EACCES. Full lint/typecheck pass. Re-run server integration outside this sandbox. |
| **Desktop app (D20)** | ✅ **Built and live-verified on Windows** (+ D21 sync-before-preview via F5 and the toolbar button, D22 live box selections, both verified with two copies) (two copies side by side, 2026-11-18): home window, hosting (Rust socket server + `RoomCore` in the home window), joining, presence, **live event sync and drift repair**, room persistence, addon auto-install + restart + auto-rejoin, crash guard (D19), Construct Preview popups, downloads. Release installer: `npm run app:build` (NSIS, **1.5 MB**; app exe 4.7 MB). **macOS (D68, 0.4.1):** code ready, type-checked for Apple Silicon and Intel; ⬜ CI build and first run on a Mac. **Not yet verified:** signed-in accounts, two different PCs |
| In-editor core | ✅ Feature-complete for v1. Everything the extension did, minus browser-to-browser codes (D18, superseded) |
| Addon bridge | Install/restart and SDK access with the object in a project were verified during previous two-copy layout testing. Built-in property sync is verified. Image APIs, macOS and clean-machine bundling remain unverified. |
| Image locks | ✅ Verified live (S9, owner round 10): every image editor kind locks, instant detection, input held until the lock is confirmed, image round trip on close |
| Layout sync | ✅ Two-way moves/selections, plugin property edits, **layer moves (D33) and real remote deletes (D35)** verified live with two copies (2026-11-19). New Tilemaps no longer echo back and forth (D38). New objects reach a layout with **no objects yet** once it's open (D39, verified live 2026-11-19, 0.3.5). **0.3.7:** layers add/delete/rename/reorder (D46) and exact selection boxes for perspective, field of view and parallax (D43), verified live |
| Object settings (round 3) | ✅ **Verified live 2026-11-19 (0.3.3):** instance variable add / rename / delete and per-instance values; behaviors add/remove; effects add (incl. duplicates). ✅ **Tilemap painting (0.3.4, D37):** draw, erase, undo and simultaneous painting on different cells, both directions, verified live 2026-11-19. **0.3.7:** tilemap strokes sent ~0.5 s after they end. Project / layout / layer settings (D44), project files (D45), and behavior/effect renames and order (D47) sync live, all verified with two copies |
| Hosting | ✅ In the app (one click, saved rooms); optional headless `npx construct-collab host` |
| Connecting (owner round 11) | ✅ Four ways, no accounts: **invite code** (direct WebRTC, found through public Nostr relays, D65), **manual codes** (same, swapped by hand), **address** (LAN/VPN, plus **UPnP** router opening, D66), **Rooms on your network** (D67). Verified live on one PC: invite and manual codes, project download, sync speed equal to addresses, LAN list. ⬜ across two networks; ⬜ UPnP mapping (this network's router has no UPnP) |
| Owner test round 1 (2026-11-18) | Fixed: **layout sync never sent anything** when the project contained a single-global object, e.g. our own Construct Collab object (`GetAllInstances` throws; now skipped, and layout-loop errors are no longer silent); selection boxes now use the zoom readout exactly; preview robustness (only waits for members that answer, says so if no preview opened); chosen colour clashes explained; presence dots only for the doc people are in. Added D23 project sharing, D24, D25. All verified with two app copies |
| Owner test round 2 (2026-11-18) | Fixed and previously verified: colour changes, exact selection boxes, settings lock, plugin properties, in-place event variable/group edits, resync freezes and big-sheet lag. Its open settings question is superseded by D30-D33; behavior/effect add/remove and tilemaps remain open. |
| Current phase | **First public release (0.4.7, Windows only)** prepared 2026-12-04 (D82). Then the owner's two-PC test (§7 "Next session" is the test checklist) |

Legend: ⬜ not started · 🟨 in progress · ✅ done · ❌ blocked/abandoned (say why)

**Release regression (2026-11-23, 0.4.7).** Owner: "Test first". Every two-copy suite was rerun on the release build (`npm run app:build`, installed exe):
- ✅ structure (add, rename, delete), folders (7 steps), instance extras (lock, hide, hierarchy, mesh), custom ease and its curve, script Purpose, a 30 MB file, a 3D model, Array (instance, UID, Width), UID alignment, families (behavior, variables, inherited values, set-aside change), events (paste, selection kept), download re-sync (~3 s, unchanged copy ~3 s), host close (the guest's copy closed, with the message). No crash dialogs.
- **Two bugs found and fixed:**
  1. A **family was taken for a Project Bar folder** (its members are its children), so the watcher sent folder adds and moves for it.
  2. **Some addon objects were taken for folders.** An Array's icon sits in another sprite sheet at the same place as the folder icon, so inserting an Array sent "add folder Array" and guests got a yellow banner. Icons now compare the sheet and the place.
- Test artifacts, not bugs: an ease counts as a timeline, so a Free Edition copy with an ease and a timeline hits the free limit and can't be changed. Clicking an already-selected Project Bar item opens its rename box, which correctly holds incoming changes while it's open.

**Audit gaps fixed (2026-11-23, 0.4.6).** Owner: "Fix the gaps". Verified with two copies unless noted:
1. **Custom eases** sync: added (pasted straight into Eases) and their curves (D76's loader, ease kind). ✅
2. **3D models** sync as Project Bar items (Copy gives type "models3d" with the whole model; the SDK can't read or add them). ✅
3. **Folders of file kinds** (Scripts, Sounds, Music, Videos, Fonts, Icons, Files, 3D models) join D80. Root folders are found by order and class, not their names. Not tested: subfolders there need a paid plan.
4. **A project file's own settings** (e.g. a script's Purpose): a new "file" settings scope. ✅
5. **Files up to 200 MB** live (was 25 MB); the room keeps up to 768 MB of blobs. ✅ (30 MB tested)
6. **Animation folders:** still not synced (they'd need more minified internals with no stable anchor).
7. **Plugin properties when no layout tab is in front** are sent. **Objects with no layout instances** (Array, Dictionary, JSON…) now get their instance on every copy, with the sender's UID (before, the receiver had the type but no instance, so their settings went nowhere). ✅ Array Width.
8. **Same UIDs on every copy:** a created object takes its sender's UID when free (Construct's own UID setter). ✅
9. **Third-party addons:** a host on a paid plan turns on "Bundle addons" (paid-only), so downloaded copies carry them. A guest missing an addon gets a message naming it. Not tested (needs a paid account and an addon).
- **Language:** the Project Bar menus now use Construct's own strings (`self.lang`: common.copy, common.paste, common.rename, common.delete, …add-subfolder), and file folders are found by order. Other replays still match English labels.
- **Found and fixed while testing:** a crash. Calling an internal creator whose check is an assertion shows Construct's crash dialog even when the error is caught. Only the non-asserting creator is used now (RESEARCH).

**Sync audit (2026-11-23, after 0.4.5).** Owner: "do a final check to see everything that isn't synced". Checked every part of a project against the code, with live probes where unsure.

Not synced yet:
1. **Custom eases** (Timelines → Eases): adding one is sent as a timeline and lost on the other side; ease curves don't sync (live probe).
2. **3D model files**: the 3D models folder isn't in the live file list (`FOLDER_KIND`); they only come with a project update.
3. **Folders of file kinds** (Scripts, Sounds, Music, Videos, Fonts, Icons, Files, 3D models): D80 covers the six item kinds only.
4. **A project file's own settings** when selected (e.g. a script's Purpose): nothing sends them (props replay sends object types and project / layout / layer settings only).
5. **Files over 25 MB**: only with a project update (`MAX_LIVE_FILE`).
6. **Animation folders** in the Animations editor: not part of the image data.
7. **Plugin properties of objects not on the open layout** (Array, Dictionary, Audio…), and any plugin property edited while no layout tab is active: the SDK route only reads the open layout's instances (code; the live probe was cut short).
8. **Instance UIDs can differ between copies** for objects made live. Timeline tracks refer to instances by UID (`source: {type, uid}`), as do "Pick by UID" events and scripts. Construct's instance loader can set a UID (`aZs`: `t.uid`), so creates could keep the sender's.
9. **Third-party addons** aren't distributed: each person installs them.

On purpose (per person): view, grid and snap, Editor sections, bookmarks and breakpoints, collapsed groups, the timeline playhead and zoom, open tabs, selections, undo history (guard only, D79), Construct settings.

Caveats:
- **Construct in another language:** menu labels ("Copy", "Rename"…), folder names ("Sounds"…) and section names ("Inherited from …") are matched in English, so a non-English editor breaks many replays.
- Internals-based parts (D76, D77) switch off after a Construct update that changes their format strings.
- Same-character script conflicts keep the receiver's version.
- Flowchart edits wait until the tab is closed.

Fixed during the audit: reconnecting took the structure baseline unfiltered, so object types looked deleted ("Alice deleted object type ConstructCollab"); it now uses the same filter as every scan.

**Owner round 15 (2026-11-23, 0.4.5): Project Bar folders sync.** Folders added, renamed and deleted, and items moved between folders, for layouts, event sheets, timelines, flowcharts, object types and families (D80). A new item made inside a folder lands in the same folder for everyone. Verified with two copies, both directions: folder add, drag into a folder, folder rename (contents follow), a layout added inside a folder by the guest, drag back to the root, a Timelines subfolder, folder delete.

**Owner round 14 (2026-11-23, 0.4.4): everything that wasn't synced, synced.** Owner: "everything that's not synced we can sync!" Verified with two copies, both directions:
- **Project structure, by anyone (D75):** layouts, event sheets, timelines and flowcharts added (with their contents), renamed and deleted reach everyone. This goes through the Project Bar's own Copy / Paste / Rename / Delete, answered in memory (the clipboard is never touched). The host no longer re-shares the whole project for these.
- **Timeline and flowchart contents (D76):** edits are loaded into the existing item through Construct's own loader, so events that refer to it are kept. Each person keeps their own playhead and zoom. A flowchart that's open here updates when its tab is closed.
- **Hierarchy, mesh, lock, editor visibility, instance-tree entry (D77):** through Construct's instance model; parent/child links use each copy's own UIDs.
- **Smaller limits:**
  - The room's 256 MB blob store drops versions nothing needs any more instead of filling up (D78).
  - Two people editing the same script line in different places both keep their edits (character-level merge).
  - Ctrl+Z right after a collaborator's change warns first, and goes ahead on a second press (D79).
- **Also fixed:**
  - Capabilities are re-announced when they change mid-session (a copy that added the Collab object counted as unable to sync).
  - A false "deleted object type ConstructCollab" notice when the bridge appeared.
  - Old notices replayed from the room log.

**Owner round 13 (2026-11-22, 0.4.3): closing together, faster downloads, big images.** Verified with two copies:
- **The host closes the project, everyone's closes (D72).** Guests' copies close about a second after the host's. A downloaded copy closes without asking (its changes are already shared).
- **Project downloads (D73).** On a 58 MB project (four 2048×2048 noise images), full sync, this PC:

| | 0.4.2 | 0.4.3 |
|---|---|---|
| Host: Construct writes the file | 2.5 s | 1.9–2.5 s |
| Host: file to the app | 7.9 s | 0.4 s |
| Guest: file from the app, checked | 13.0 s | 0.2 s |
| Whole full sync | 25.9 s | 10.2–10.9 s (no cache) |
| Again, nothing changed | 25.9 s | 5.7 s, **15 KB** sent |

  - The editor ↔ app hop now uses a loopback HTTP endpoint (Construct's CSP allows fetch to http://localhost) instead of base64 over the IPC fallback.
  - Guests cache the last 3 versions and get only the changes (rsync-style delta, checked by SHA-256, full download as fallback), or nothing if they have that version.
- **Big images no longer drop the connection (D74).** One 14 MB image is a ~19 MB WebSocket message; the 16 MB default frame limit closed the host's own connection, and edits sent meanwhile were lost (seen as a missing object type). Limits raised to 512 MB.

**Owner round 12 (2026-11-22, 0.4.2): families, stuck settings, a fast-edit crash.** Owner: object properties and behavior values stopped syncing (objects in families), and fast event edits crashed the editor ("cannot select detached view"). Fixed and verified with two copies:
- **Families (D70):** a family's behaviors, effects and instance variables now sync (before, nothing was sent). Edits made with the family selected in the Project Bar are sent as that instance's edits.
- **One stuck change no longer holds up the rest (D69):** before, a change that couldn't apply, such as a value of a family behavior the other copy didn't have, paused every later settings change. Now it is set aside with Retry, and the rest carry on.
- **Fast event edits (D71):** the receiver now waits for Construct to finish each paste before its next change touches the sheet. Without the wait, 2 of 3 quick edits to one event were turned away. That is the same race as the crash.
- **Also:** the hidden Instances Bar reopens if it was closed (instance replays had waited for it forever), and plugin-property discovery retries after an empty result (a Sprite's properties had never synced).

**macOS support (2026-11-22, 0.4.1):** to Construct, the Mac app now looks like Safari, so Construct turns on its Mac and Safari handling. It also keeps its windows at full speed when hidden, uses Cmd for multi-select, keeps the core out of preview popups, asks for local network access properly, and is ad-hoc signed. Built by CI (universal dmg). D68. Not yet run on a Mac.

**Owner round 11 (2026-11-22, 0.4.0): more ways to connect.** Invite codes (direct P2P over the internet, no setup), manual codes, UPnP router opening, rooms on your network. Same machine, two copies: invite code connects in a few seconds; event row 37–41 ms, nudge 15 ms, drag on every mouse move, 2 MB image 1.47 s (address: 1.37 s), project download 1.8 s; works with the Collab window closed. D65–D67.

**Owner round 10 (2026-11-21, 0.3.13): event sheets and the rest as fast as layouts, one person per object's images, "Sync entire project".** Measured with two copies, from Alice's change to the row appearing in Bob's sheet:

| Change | 0.3.12 | 0.3.13 |
|---|---|---|
| New event row | 57 ms | 38–48 ms |
| Three changes 120 ms apart | 2nd and 3rd waited ~0.5 s behind the first | 32–37 ms each |
| An edit right after a collaborator's change | not shared (drift repair ~5 s later) | 32–43 ms |
| Event selection | 60 ms + | 32–39 ms |

Image locks (S9) are now verified: Sprite ("Animations Editor"), 9-patch ("Image Editor") and Tiled Background ("Tiled Background Editor") all lock; a second person's editor closes before it draws a frame; both opening at once: one wins, the other's closes in ~45 ms with input held back meanwhile. **Sync entire project…** (small link at the bottom of the Collab panel): the host sends a fresh copy everyone reopens; anyone else asks the host for one that only they reopen (2.5 s on a small project). Layout numbers unchanged (nudge 16 ms, selection 25 ms, opacity 28 ms, 59 drag updates for 60 moves). D62–D64.

**Owner round 9 (2026-11-21, 0.3.12): speed.** Layout changes now go out when the user acts, not at the next poll (D60). Measured with two copies, from Alice's input to Bob receiving it:

| Change | Before | After |
|---|---|---|
| Keyboard nudge | ~0.7 s (1 s poll) | 11 ms |
| Selection box | up to 250 ms | 22 ms |
| Properties bar edit | up to 250 ms | 27 ms |
| Drag | an update every 60 ms | one per mouse move (59 for 60 moves, median 32 ms) |
| Event sheet row | — | 57 ms |
| First settings replay after opening a layout | 1.1 s | 32 ms |

Also fixed:
- an editor crash when a new Sprite type's instance arrived before the type had finished being created (D61);
- deleted instances in Z order (D61).

143 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.12_x64-setup.exe`.

**Owner round 8 (2026-11-19, 0.3.11):** object and layout sync now covers everything the editor SDK or Construct's own code can reach. Verified with two copies:
- object types, families and containers sync live without re-downloading the project (D56);
- Z elevation, 3D depth, 3D rotation and origin (D57);
- Z order (D58);
- edits with several objects selected (D59).

Not covered (no route without clicking the layout view): hierarchy (scene graph), meshes, per-instance lock / hidden / instance folders. 142 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.11_x64-setup.exe`.

**Owner round 7 (2026-11-19, 0.3.10):** fixed with two copies:
- **Exact selection boxes:** they now use Construct's own layout-to-screen mapping (D53). The old one was off at the zooms Construct actually uses (93.69% shows as "94%").
- **Replays keep the receiver's selection (D54):** a changed event block or tilemap no longer comes out selected.
- **Tilemaps sync while you paint (D51):** each change is sent during the stroke, at the pace of Construct's export (about 0.2 to 1.2 s), and applied in about 0.35 s.

Two older bugs were found on the way:
- an event change couldn't be pasted when the receiver had last clicked outside the sheet;
- a copy could be turned away from its own room as the "wrong tier" (D55).

141 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.10_x64-setup.exe`.

**Owner crash report (2026-11-19, 0.3.9):** opening a project with a collaborator connected crashed the editor with "expected HTML element". Cause: our project capture made Construct's modal save/progress dialogs click-through. With a modal open nothing but `<html>` was left under the mouse, and Construct's window-focus handler throws on that. Fixed in `hideUi`: dialogs now only go invisible. Reproduced and fixed with two copies.

**Owner round 6 (2026-11-19, 0.3.8):** the rest of the list syncs live too, verified with two copies:
- **script files:** merged line by line, so two people can edit different parts of a script; the receiver's cursor stays put;
- **sub-layer nesting;**
- **effects on layers and layouts.**

Also measured or tested live:
- non-default vanishing points and Orthographic projection;
- deleting a layer that still has objects.

Decisions D48–D50. 137 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.8_x64-setup.exe`.

**Owner round 5 (2026-11-19, 0.3.7):** everything the owner listed now syncs live and is verified with two copies:
- project, layout and layer settings;
- project files (sounds, music, videos, fonts, icons, files);
- layers (add, delete, rename, reorder);
- behavior/effect renames and order.

Also:
- tilemap strokes reach others about 0.5 s after they end;
- selection boxes match Construct's drawing to within 0.5 px with the project's field of view, Z elevation and "Parallax in editor" layers;
- the host's project capture no longer shows the menus;
- the preview sync waits for unsent tilemap painting.

Decisions D43–D47. 131 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.7_x64-setup.exe`.

**Owner round 4 (2026-11-19, 0.3.6):** four fixes, all verified live with two copies:
- settings changes no longer get stuck on objects outside the Instances Bar's visible rows;
- selection boxes are drawn where Construct draws objects with a Z elevation, and the zoom is measured instead of read from the rounded readout;
- a guest who opens another project has it closed;
- the "preview didn't start" warning no longer fires while a preview window is open.

Decisions D40–D42. 123 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.6_x64-setup.exe`.

**Empty layouts (2026-11-19, 0.3.5):** a collaborator's new object now reaches a layout with no objects yet, as soon as that layout is open (D39). "Get update" no longer hangs on "opening…" after Construct's "unsaved changes" prompt. 118 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.5_x64-setup.exe`.

**Tilemaps (2026-11-19, 0.3.4):** tilemap painting syncs live through the Tilemap bar's own ZIP export and TMX import (D37). Fixed on the way: a create echo loop for Tilemaps and duplicates when a project was replaced (D38). 115 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.4_x64-setup.exe`.

**Round 3 live verification (2026-11-19, 0.3.3):** see the handoff log. Everything in round 3 except tilemaps now works between two copies; 119 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.3_x64-setup.exe`.

**Round 3 continuation (2026-11-18):** implementation/checks complete for ordered settings replay/retry, recorded variable renames, settings-aware preview/project replacement, named layer tracking and layer-drift repair, and a guarded remote-delete attempt with marker fallback. **98 tests pass; 3 server integration tests are blocked by sandbox localhost `EACCES`; lint/typecheck pass.** No new live UI verification (CDP blocked; desktop control failed to attach). Previous session's verified Tags / variable add remain the only live evidence. Final Windows 0.3.2 release executable compiled successfully with the rename-swap review fix (1m 35s), and is available at dist/Construct-Collab-0.3.2.exe. NSIS installer packaging is blocked: the build needs nsis-3.13.zip from GitHub, and DNS/network access fails. The existing 0.3.1 installer is unchanged. **Still open:** behavior/effect add/remove, tilemap painting, and two-copy UI verification of the expanded paths.

## 3. Document map
**Latest continuation (owner-authorized untested implementations):** behavior/effect add/remove is now implemented and wired into the settings queue; **not live verified**. All assumed selectors are in `UNVERIFIED_SEL`, and new adapters live under `core/src/features/experimental/` with `UNVERIFIED_UI` markers. Read [UNVERIFIED-UI.md](UNVERIFIED-UI.md) for exact assumptions and the next session's UI test procedure. Tilemap implementation is in progress. This supersedes the previous note that no speculative dialog automation was added.

| File | Purpose |
|---|---|
| `docs/HANDOFF.md` | You are here: overview, decisions, checklists, log |
| `docs/RESEARCH.md` | Evidence: what Construct allows, verified live vs assumed, DOM selectors, CSP, clipboard format |
| `docs/ARCHITECTURE.md` | Components, sync tiers, ops, protocol, algorithms, robustness |
| `docs/UI-SPEC.md` | What every piece of UI looks like and how it behaves |
| `docs/USER-GUIDE.md` | End-user guide: install, host, join, limits, troubleshooting |
| `CLAUDE.md` / `AGENTS.md` | Short pointers for AI agents → this file |

## 4. Key facts you must know (from research)
1. **Addon editor scripts run in the editor's main window** (`globalThis.SDK`). An addon can touch the DOM and call the SDK.
2. **The editor CSP blocks WebSockets** to anything (including `ws://localhost`). Only `fetch`/SSE to `http://localhost:*` and WebRTC get through. → Use the **extension** (v1) or a **companion app** (later).
3. **The SDK can:** set instance transforms and properties, create instances and object types, read and write animations and frames, and add events. **It can't:** notify on changes, read selection, delete instances, list object types, create layouts or sheets, or edit or delete events.
4. **Event sheets are DOM**, and Construct's event **clipboard is scriptable**: synthetic `copy`, `paste` and `Delete` plus synthetic row selection all work with **no user gesture** (verified). That's how events are read and written with full fidelity. Clipboard format: `{"is-c3-clipboard-data":true,"type":"events","items":[…]}`.
5. **Events have no stable IDs** in the DOM or clipboard → address them by **tree path** with server-side path transform.
6. **The layout view is one WebGL canvas.** Overlays are DOM on top. `ILayoutView.LayoutToClientDevice` exists; the status bar shows layout mouse coordinates.
7. **The guest licence caps projects at 25 events.** Testing large sheets, and real use, needs licensed accounts.
8. **Construct's minified internals change every release.** All DOM selectors live in the **SelectorRegistry** with startup self-tests (ARCHITECTURE §10).

## 5. Decisions log (ADR-lite)
| # | Decision | Why | Alternatives considered |
|---|---|---|---|
| D1 | The collab core lives in a **C3 plugin addon** (single-global, `SetCanBeBundled(true)`), bundled into the project | Only addons get `IProject`; bundling gives everyone the same core version; it carries room config | Core injected by the extension (version skew, no IProject) |
| D2 | v1 transport = **Chrome MV3 extension** (content script ↔ SW ↔ offscreen doc WebSocket) | CSP blocks page WebSockets; extensions are proven on C3 (Refined C3) | Companion app (LNA prompt, install friction) → later; WebRTC (signalling problem) → experimental |
| D3 | **Server-sequenced op log** + tree-path OT for events, LWW per field for instances, leases for locks | Construct is the real model and we can only drive it via the SDK or the clipboard; a central order is simplest and debuggable | Full CRDT (Yjs) of the project model: we'd have to mirror the entire C3 model; maybe later for presence only |
| D4 | Event reads and writes go through Construct's **own clipboard pipeline** | Full fidelity, validation and undo come free; verified live | Rebuilding events via `IEventBlock` (add-only, lossy); parsing the DOM (lossy) |
| D5 | Structural changes (add/rename layouts, sheets, types) = **checkpoint resync** in v1 | No SDK support; automation unverified | Context-menu automation (spike S8) |
| D6 | TypeScript strict monorepo (pnpm, esbuild, vitest, Playwright, zod) | Shared protocol types across addon, extension and server | — |
| D7 | Instances identified by `globalId = creatorUserId:localUid` + per-client UidMap; checkpoints re-align | SDK can't choose UIDs on create | Forcing identical UIDs (impossible via SDK) |

| D8 | **Supersedes D1.** The collab core (DOM, UI, sync) lives in the **Chrome extension** (MAIN-world content script). The addon is a thin **SDK bridge** only | The SDK docs ("Editor scripts") explicitly say *do not access the editor DOM from addons* and that editor addons "are likely to be sandboxed" in future. Keeping DOM work out of the addon protects us. It also matches the owner's "extension = max reach" goal. Version skew is handled by exchanging versions in `hello` and refusing mismatches | Core in the addon (D1) |
| D9 | Hosting = the **host runs `construct-collab host`** (Node). Peers connect via LAN/Tailscale/Radmin IP. The same binary has `bridge` mode (localhost HTTP+SSE ↔ upstream WS) = the companion app and test harness | Owner accepts VPN; zero cloud cost; one codebase | Managed cloud relay; WebRTC P2P (later phase, signalling unsolved) |
| D10 | npm workspaces (not pnpm); TypeScript bundled by esbuild; vitest; no runtime deps except `ws` on the server | pnpm wasn't on PATH; fewer moving parts | pnpm |
| D11 | Room authority (`RoomCore`) is a **pure TS module in `/shared`** with no I/O, so the Node server and a future in-extension P2P host can share it | Testable; enables P2P later | Logic inside the server only |
| D12 | **Drift detection via digests in presence; the host's copy is canonical.** Each client publishes `presence.sheetDigest = {sheet, seq, rows}` for its open sheet when it has nothing in flight. Digests at the same seq must match; after 4 s of mismatch the host sends `ev.sheetReplace` (max once per 30 s per sheet). Non-hosts get a banner with "Send my copy to everyone" | Cheap (no extra protocol messages), doubles as the event-sheet part of the join flow (S12): a late joiner with an older sheet is repaired automatically | Server-side checkpoints (needs the server to understand events); asking the user every time |
| D13 | **Remote instance deletes are marked, not performed.** The receiver draws a red dashed "✕ Deleted by Alice" box on the instance and toasts; when the user deletes it, nothing is re-broadcast | The SDK has no instance delete, and synthetic input on the layout view crashes Construct | Moving/hiding the instance (silently diverges the project); checkpoint resync only |
| D14 | **Rows someone is editing are blocked for everyone else** (owner: minimal conflicts). Presence (`typing.anchor`) blocks trusted pointer/key input on that row and Delete/cut/paste on selections that include it or an ancestor; a server lock `ev:<sheet>:<path>` arbitrates simultaneous starts (loser's dialog is closed) | Owner decision | Visual hatch only |
| D15 | Host ships as a **double-clickable Windows exe** (Node single executable application) that prompts for room name/password, plus the npm package | Easiest for non-developers | npm only |
| D16 | Licence: **MIT** | Owner left it to us; standard for public dev tools | Apache-2.0, GPL |
| D17 | **Late join / drift for layouts and images.** Layouts: each client publishes `presence.layoutDigest` (order-independent hash of gid, type, layer, rounded transform) for its open layout when idle; the host, after 4 s of mismatch at the same seq, sends `inst.snapshot` (max once per 20 s per layout) and receivers reconcile (move / create / ✕-mark). Images: `RoomCore` sends a **fresh** joiner the latest `img.replace` per object type from the log | Same pattern as D12, no new transport; fresh joiners usually opened an older project file | Full checkpoints of the project (no SDK for most of it) |
| D18 | **Experimental in-browser P2P hosting**: the host's editor tab runs `RoomCore` (`p2p.ts` `P2PHub`); teammates connect over WebRTC data channels; signalling is a manual swap of two compressed codes (join code = SDP offer, reply code = SDP answer, all ICE candidates included). Default ICE server: one public STUN server (Chrome hides LAN IPs behind mDNS names). Messages >16 KB are chunked (`Framer`). The exe/Node host stays the recommended path | Owner prefers P2P; no install for anyone | Signalling server (cloud cost, privacy); TURN (cost) |
| D19 | **Crash guard**: Construct shows its crash dialog for any page error or unhandled rejection, ours included. `guard.js` (MAIN world, document_start) stops errors whose stack points at our scripts before Construct's listener; plus `quiet()`/`every()` helpers so our timers and promises never throw into the page | A Construct Collab bug must never look like (or become) a Construct crash | Hoping for no bugs |
| D20 | **Supersedes D2, D9 (hosting UI), D15 and D18, and moves D8's "core in the extension" to the app.** One **Tauri v2 desktop app** replaces the Chrome extension, the host exe and the manual addon install. The app loads `editor.construct.net` in its own webview and injects `core.js` (core + crash guard) as an initialization script; the core talks to the app over Tauri IPC (commands granted to the remote origin in `capabilities/editor.json`). Native side (Rust) = dumb pipes: one WebSocket client per editor window, a WebSocket server for hosting whose frames go to `RoomCore` running in the home window (TS, same code as the tests), and room files (`room.json` + content-addressed blobs) in the app's data folder. The addon is installed by dropping the `.c3addon` (embedded in `core.js`) on the editor, which opens Construct's own Install dialog; **we never click that security prompt for the user**. Browser-to-browser codes (D18) and the extension transport are removed; the Node host stays as an optional headless host | Owner: "streamline" three moving parts into one app with an installer that does the work, "as fast as possible, light, Windows and macOS". Tauri uses the system webview (~10 MB installer vs ~90 MB Electron) | Electron (heavy, but Chromium on macOS too); keeping the extension + a companion app; core inside the addon (Scirra says no DOM in editor scripts) |
| D21 | **Sync before preview** (owner request). F5, the toolbar Preview/Debug buttons and Menu → Project → Preview / Remote preview / Debug are held (trusted events blocked in window capture) while: our unsent changes are pushed; everyone else is asked via `presence.syncReq` and answers `presence.syncAck` once the host has their changes (same ordered connection, so their ops arrive first); every queued event-sheet op and pending layout create is applied by opening that sheet/layout; the original tab is restored; then the preview is replayed (synthetic F5 / click; for menu items, Construct removes closed menus, so the replay reopens Menu → Project and clicks the item ~300 ms after it appears). Time-limited (≈4 s for answers, ≈6 s to apply); a toast says if anything didn't make it. Skipped when alone with nothing queued | "When previewing, everything is synced between all clients" | Warning only (previous behaviour); a server-side barrier op (needs protocol changes, same effect) |
| D22 | **Live box selections**: a trusted left-button drag that starts on empty layout space (SDK hit test incl. ~10 px resize handles; without the addon: the press didn't select anything) is shared as `presence.marquee` (two corners, layout coords, throttled 50 ms) and drawn by others as a dashed box in the selector's colour; cleared on release/blur | Owner request; Construct draws its marquee in the canvas, so it can't be read | Reading the canvas (impossible) |
| D23 | **Project sharing: the room works on the host's project.** The hosting app captures the open project in memory (Menu → Project → Save as → Download a copy, catching Construct's `.c3p` blob instead of saving it), hands it to the app in base64 chunks (`project_put`) and announces it (`project.share`, accepted by the hub only from a loopback connection; the hub adds `seq` = room head and tells late joiners). Clients get an offer card (size, big-project time warning, **Download & open** / **Open project manually**); the download streams from the host app's socket server as binary frames (`project.get` → `project.begin` / binary / `project.end`, progress events, `project_take`), then the client closes its open project(s) via Menu → Project → Close project, drops the file on the editor, resets event/layout state and **rejoins from `seq`** so changes since the capture are replayed. The host re-shares automatically when the project's structure changes (structure is part of the identity), which clients see as an **update** offer. Clients can't open other projects while in a room (Menu New/Open, start-page links, dropped `.c3p` blocked; a different project shows a red banner) | Owner request; also gives everyone identical UIDs, which layout sync depends on | Asking everyone to open the same file by hand (what broke layout sync in the owner's test) |
| D24 | **Object ids are re-baselined at every share**: the host resets its instance tracker when it captures, so everyone identifies the shared file's objects as `uid:<n>` (otherwise objects made earlier in the session keep `<creator>:<uid>` on the host and get re-created as duplicates elsewhere) | Found in testing | — |
| D25 | **Event edits apply within one task** (paste the new version, delete the old, no awaits in between: Construct applies both synchronously), so receivers never see a half-applied change; capture debounce 120 ms; lighter 0.8 s flash. **Row locks cover any row edit**: Add condition/action dialogs, group/variable/function/comment edit dialogs (by id or caption) and inline text editing in the sheet; others see "X is editing this group". **Event drags are shared** (`presence.evDrag`) and drawn as dashed outlines | Owner feedback ("not smooth, deletes then re-adds", locks for groups/comments/variables) | — |
| D26 | **Object settings lock**: interacting with an object's properties bar (or its Instance variables / Behaviors / Effects dialogs) publishes `presence.editingProps` and takes room lock `props:<type>`; anyone whose properties bar shows the same object type gets it hatched in that person's colour and their input to it blocked (layout moves stay free); released 1.5 s after the last interaction. Values the SDK can write (plugin properties: "Properties" section labels → kebab-case IDs) sync live. **Not syncable through the SDK** (verified: "invalid property id"): layer, instance variables, behaviors, effects; and there's no tilemap API → open question for the owner (project-update based sync) | Owner request | — |
| D27 | **Header-only edits in place**: when only a group's title/description or a variable changed, the sender marks `ev.replace` `headerOnly` (group items sent without children) and receivers edit the row through its own dialog (select row + Enter, invisible), avoiding the name clash of paste-then-delete ("Score2") and re-pasting whole groups | Owner bug report ("changing variables desynced") | — |
| D28 | **Big-sheet performance**: element→path index (no tree scans on mousemove), selection read with one `[selected]` query, a dirty flag instead of re-parsing every second, overlay highlights rebuilt only when inputs change (cursors every frame), consecutive selected rows drawn as one box, resync copies the sheet with one range selection, layout polling 1 s when idle. Measured on 1,500 rows: ~55 ms long task per frame → none; resync 20 s freeze → 1.1 s | Owner report ("lags my editor a ton") | — |
| D29 | **Colour/name changes in place** (`profile` → `member` messages) instead of leave + rejoin; a reconnecting user isn't blocked by their own old session's colour | Owner report | — |
| D30 | Properties edits replay through the Instances Bar, addressed by section/label/nth/control value | Owner chose live settings; previous session verified Tags | SDK setters unavailable |
| D31 | Variable definitions replay through their dialogs; renames require captured, committed name-edit metadata | Preserve instance values for real renames without guessing delete/add identity; verify final table | Infer rename from a list diff |
| D32 | **Extends D13:** attempt delete through the Instances Bar after validating UID/layout/type and single selection; confirm SDK removal, else retain the marker | Adapter tests pass; **real Construct Delete handler unverified** | Assume success |
| D33 | Layer moves use named `inst.layer` operations from SDK polling and snapshot reconciliation; receiver resolves the local properties-bar option and confirms the SDK layer | Covers moves made outside the properties panel and avoids sharing local option indexes; model tests pass, dropdown unverified live | Rely only on trusted properties-panel change events |

| D34 | **Tilemap capture off.** Live test: a selected Tilemap puts nothing on the layout clipboard (r506.4), so the copy/paste swap in `experimental/tilemap*` can never work; it only showed a false "could not be shared" banner and ran a synthetic copy on every click. Code kept, capture timer disabled. Next route: Tilemap bar "Save tilemap to ZIP file" (capture the download) → "Load tilemap from TMX file" on the receiver | Live evidence | Keep the clipboard route on |
| D35 | **Supersedes D32's delete mechanism:** remote deletes use the Instances Bar *item's context menu* Delete, never a Delete key; an unexpected confirmation dialog is cancelled and counts as failure (D13 marker stays). Same eraser for any future instance swap | Live test: a synthetic Delete key went to the last active pane and Construct asked to delete a whole layer | Delete key at the bar (D32) |
| D36 | **Settings replay retries before pausing:** `ReplayQueue(4, 1000)` retries a failed head with back-off (~10 s) before showing Retry; it waits (≤3 s) for the Instances Bar to list the target. "Busy" means typing/choosing in a control, not a focused link; the settings lock likewise | Live: first replay ran before the bar was populated; a focused "Effects" link stalled the queue and held the lock forever | Pause on first failure |
| D37 | **Supersedes D34: tilemap painting syncs through the Tilemap bar.** Sender: after a trusted paint/erase/undo on the tilemap the bar shows (pointerup on the layout view, a key, the Undo/Redo buttons), once idle for 0.5 s, "Save tilemap to ZIP file" is clicked and the download caught in memory (`catchDownload`, never saved); the TMX CSV is diffed against the last shared state and `inst.tilemap` carries only changed cells (`[index, tile…]`, or the whole map when there's no baseline). Receiver (settings queue): select the instance, switch to the Tilemap tab if needed, export its own TMX, put the cells in (by x,y), load it with "Load tilemap from TMX file" (dialog invisible, the TMX and the object's own image handed to its hidden file inputs), export again to confirm, restore tab/selection. Same UID and settings; concurrent painting on different cells merges. Old clipboard swap code deleted | Live: clipboard route impossible (D34); this route verified | Project re-share for tiles |
| D38 | **New instances are mapped before anything else is applied, and layout sync pauses while a project is replaced.** `applyCreate` adopts the sender's gid right after `CreateWorldInstance`; transform/properties are applied after, guarded (Tilemap `SetAngle` throws "object not rotatable", which used to skip the mapping so each copy re-sent the instance: 1 → 13 tilemaps in seconds). `LayoutSync.suspended` is set during `projectShare.openFile` (no scans, remote ops dropped: the room replays them after `rejoinFrom`); creates still queued for the old project are discarded | Live evidence | — |
| D39 | **Empty layouts are reached through Construct's file-drop handler.** `features/layoutProbe.ts` registers one `SDK.UI.Util.AddDragDropFileImportHandler` (`toLayoutView: true`, non-ZIP) per session; it claims only `construct-collab-layout.probe`. When creates are waiting for the open layout and no instance on it has shown us its `ILayout`, `LayoutSync.probeEmptyLayout` drops that file on `document.body` and caches `opts.layoutView.GetLayout()` if the name matches. It probes at most every 3 s, and not while a dialog is open or the mouse is down | The SDK has no other layout handle; a synthetic layout paste needs a real click first; synthetic mouse input on the layout view crashes Construct | Pasting `world-instances` (needs trusted input); a world plugin instance on each layout (adds objects to the user's project) |
| D40 | **Instances Bar replays scroll to the instance.** The bar only renders the rows in view, so `PropsReplay.selectInstance` (now async) scrolls `#instanceBar ui-tree` page by page until the "Type - UID" row exists. Every replay that selects (settings, layer, delete, tilemaps, ivars/components restore) awaits it, and the list's scroll is put back after each flush | Owner report: settings changes stayed "could not be applied" in a real project (11 of 151 rows rendered) | A different selection route (none in the SDK) |
| D41 | **Layout overlay geometry follows Construct's drawing.** Selection boxes carry each object's total Z elevation (`presence.selLayout.zs`) and are projected with the editor's perspective (model: RESEARCH "Owner round 4 findings"); ✕ markers and the box-selection hit test use the same projection. The zoom is fitted from mouse samples within the readout's rounding (`fitView`), and samples are dropped when the shown zoom changes | Owner report: boxes offset and too small; live: 75 % was really 0.7463 | Reading layer properties from the UI (selection side effects); a world plugin `Draw` hook (adds objects to the project) |
| D42 | **Guests can't keep a project the room didn't give them.** Besides the click guards, every 2 s a guest's open projects (keyed by name + "Project file") are checked. The room's project and projects open when they joined are allowed; any other is closed (Menu → Project → Close project, after activating one of its tabs) with a toast. When nothing is open the allowed list is cleared | Owner report: a guest opened a project the host didn't have open, through routes the click guards missed | More click guards only (Open submenus, recent projects, examples, shortcuts, drops: whack-a-mole) |
| D43 | **Overlay geometry comes from the project file and settings edits.** `features/viewGeometry.ts` reads the project's field of view and viewport (`project.c3proj`), each layout's projection and vanishing point, and each layer's parallax and "Parallax in editor" (`layouts\<name>.json` / `.uistate.json`) from the .c3p the host shares and guests download. Settings edits (local or synced) update it. Boxes apply the parallax shift (1 − p) × (view centre − viewport / 2), then perspective with the project's FOV about the vanishing point. Presence `selLayout` carries each object's layer. Scale rate has no effect in the editor (measured) | Owner: boxes "slightly off size-wise", should be as perfect as possible; the SDK exposes none of these | Reading layer/project properties by selecting them in the UI (visible side effects) |
| D44 | **Project, layout and layer settings sync live.** `PropsSetOp` gains `scope` (project / layout / layer) and `layer`. The receiver shows that subject (Project Bar root or layout item, Layers bar item via `showLayersBar`), sets the row and puts the user's selection back. Not synced: names (structure / layer sync) and the per-user Editor sections (grid, snap, margins, visible / locked / parallax in editor). Layer edits wait for their layout to be open. Tree clicks go through `clickTreeItem`, which deselects an already selected item first and cancels any rename box our click opens | Owner: "make sure that project settings are also synced live" | Shipping them only with "Get update" |
| D45 | **Project files sync live through the SDK.** `features/projectFiles.ts` lists the Project Bar file folders (each folder item is followed by its `ui-treeitem-children`), reads files with `GetProjectFileByName` / `GetBlob` / `GetPath`, and sends changed ones (size/path, then sha-256) via the room's blob store as `file.put`. Receivers use `AddOrReplaceProjectFile(blob, path, kind)`; `file.delete` uses the file's Project Bar menu (Delete + confirm). New files are checked every 2.5 s, known ones 40 per poll. Not synced: Scripts (live-edited text) and files over 25 MB. Baselines reset when the open project changes | Owner: icons, audio, music and other uploaded files live | Re-sharing the whole project for each file |
| D46 | **Layers sync live.** `features/layers.ts` compares the open layout's `ILayout.GetAllLayers()` names before each instance scan and sends `layout.layers` (full order + added / deleted / renamed, so concurrent additions survive, `layerModel.ts`). Renames update instance tracking on both sides (no fake `inst.layer` moves). Receivers rename via the layer's Name row, add with "Insert layer above / below" + the inline name box, delete via the menu (confirming the instances prompt), and reorder by dragging Layers bar items. Sub-layer nesting isn't reproduced | Owner request; a rename used to make every instance on the layer look moved and block the queue | Re-share on layer changes |
| D47 | **Behavior / effect renames are replayed in place, order by dragging.** The capture watches the inline name editor (`input.table-edit-text`, the Rename menu edits the cell in place; Enter commits) and sends `renames`; receivers rename first, keeping the behavior's settings, then add / remove, then drag rows into order (`dragRowAbove`: synthetic pointer sequence on the dialog table; there is no "Move up" item). Layer and layout Effects dialogs are not captured as object types | Owner: order and custom names live; delete + add lost settings (Speed 123 → 400 in a test) | Delete + add (loses settings) |
| D48 | **Script files sync live with a line merge.** Scripts (`scripts/project/<name>`, kind `script`) go through `file.put` like other files. The open script is checked every 600 ms and sent once typing pauses for 0.8 s (each version is a room blob). Receivers merge line by line (`textMerge.ts`; base = the text last shared). An overlap keeps the receiver's text with a toast, and it's sent on. An incoming change waits while the receiver types in that script, then a synthetic click puts the Monaco cursor back where it was. The editor refreshes on `AddOrReplaceProjectFile` (verified) | Owner: scripts should sync too; replacing the whole file would overwrite a collaborator's typing | Whole-file last-writer-wins; per-keystroke OT (Monaco isn't reachable) |
| D49 | **Sub-layer nesting syncs.** `layout.layers` carries `parents` (layer → parent, from the Layers bar: a parent item is followed by a `ui-treeitem-children` with its sub-layers). A nesting-only change is sent too. Receivers add sub-layers with "Insert sub-layer", re-nest by dragging onto the parent's middle (or above a top-level layer to un-nest), and reorder only among siblings | Owner request | Flat layer lists only |
| D50 | **Layer and layout effects sync.** The effects capture starts a session for a layer's or layout's Effects dialog (caption "<name> effects") with `type.components` `scope` / `layout` / `layer` (`objectType` ""). Receivers show that subject (`selectScope`, layer edits wait for their layout) and use the same dialog replay | Owner request; they used to be ignored after D47's guard | — |
| D51 | **Tilemaps sync during the stroke.** A trusted press on the layout marks the selected tilemap dirty. While the button is held it's exported again as soon as the last export finishes (at most every 200 ms; an export takes ~0.2-1.2 s, Construct zips the map and its tileset image). Exporting mid-stroke doesn't disturb painting (verified). After the stroke ends it's sent within 40 ms. Receivers keep the map's last exported or loaded state, and skip exporting first unless the map was painted or undone here since. Changes for the same map that are waiting load together (`mergeTileChanges`). The export afterwards to confirm is dropped: each load writes the whole map, so a later one repairs it | Owner: tilemaps "as live as possible" | Reading tiles from Construct's internals (minified, no API) |
| D52 | **A few Construct internals, feature-checked** (`core/src/editorInternals.ts`, r506.4 names read from the editor's code): `self.app.R_()` is the active layout view. Its `Cnt()` select tool has `Knt()` (anything selected?) and `Xrt()` (clear the selection, what Ctrl+D "Unselect" calls). The documented SDK class `SDK.UI.ILayoutView` wraps that view. Every use falls back to the DOM route if a name is missing | The Properties bar can't tell selected from deselected (it keeps the last object); the measured mapping wasn't exact | Synthetic clicks on the layout view (forbidden: crashes) |
| D53 | **Selection boxes use Construct's mapping.** Partly supersedes D41/D43: for the active layout view, layout → screen is `ILayoutView.LayoutToClientDevice(x, y)` / devicePixelRatio + the canvas position. It's exact at any zoom (Construct zooms to e.g. 93.69 % and shows "94%"), scroll or layout setting, with no mouse samples. D43's parallax and perspective adjustments are still applied on top (2D view; the 3D view uses Construct's camera and Z isn't modelled). The measured margins remain the fallback | Owner: boxes still offset "by quite a bit" | Better zoom fitting from mouse samples |
| D54 | **Replays keep the receiver's selection.** Layout: if nothing was selected before the settings queue ran (`Knt()`), it's cleared again afterwards (unless the user clicked meanwhile). Presence boxes use the real selection too. Event sheet: Escape doesn't deselect, so a press on the sheet's own background does. The user's rows are reselected by element (so rows that moved stay selected) after a frame and again 200 ms later: Construct selects pasted rows a few ms after the paste. Each replay first presses the sheet background, because Construct only takes a paste in its active window | Owner: changed events and tilemaps came out selected | — |
| D55 | **A room's account tier is the tier of the people in it now**, not of whoever joined first. A copy turned away for the tier tries again every 10 s | Live test: a copy that misread its account while Construct loaded, then rejoined correctly, kept the host out of its own room | — |
| D56 | **Object types, families and containers sync live** (`typeSync.ts`). Partly supersedes D23 for these: the host's project copy no longer changes for them while everyone in the room has SDK access ("layout" cap); otherwise copies are shared as before. Sender, every 1.5 s, once the Project Bar is stable for two checks: types and families added / deleted / renamed, family members and containers through the SDK. One gone plus one new of the same plugin in one step is a rename. Receiver through the SDK: `CreateObjectType(pluginId, name)` (the plugin ID is read from Construct's object type, D52), `CreateFamily` / `SetMembers`, `CreateContainer([all members])` / `SetSelectMode` / `RemoveObjectType`, `Delete()`. A rename sets the type's Properties bar "Name" row: the inline name box, set from code, made a type called ".". A new type's images follow as an `img.replace` (it waits up to 30 s for its type), and its instances wait up to 30 s for it. Behaviors, effects and variables follow through their dialogs as before | Owner: "everything that can be synced live should" | Pasting Construct's layout clipboard: needs the layout view to be the active window |
| D57 | **Full transform.** Besides x, y, size, angle and opacity: own Z elevation (`GetZ`/`SetZ`), 3D depth, 3D rotation (quaternion) and origin; each setter is tried on its own (2D objects refuse depth). r506.4's `SetQuaternion(x, y, z, w)` throws "t is not iterable" (it hands the numbers to a function that wants one array), so the array form is the fallback. Z elevation edits were dropped before: the Position row is skipped by the Properties bar replay, and Z wasn't in the transform. A remote create whose `CreateWorldInstance` throws after making the instance (3D Shape) now finds and maps the new instance. Before, that looped: 18 boxes in seconds | Owner request; live test | — |
| D58 | **Z order syncs** (`inst.zorder`: a layer's instances bottom → top). It's read from the internal layer's instance array, found by its contents. Sent when the relative order of known instances changes, or a new one isn't on top. Applied with Construct's own "send to top / bottom of layer" (`Flt` / `Nlt`), moving as few instances as possible. Construct re-sorts a layer by Z elevation, so instances at different Z keep that order | Owner request; no SDK for it | The Z Order bar (paid plans only) |
| D59 | **Edits with several objects selected sync to all of them.** The Properties bar edits every selected instance at once. A row change is now sent for each one (the layout view's selection, D52), and plugin-property changes are compared per selected instance. Before, only the one the Properties bar named was changed for others | Live test | — |
| D60 | **Instant, input-driven sync.** Layout: a trusted press, release, key, wheel or value change asks for a full scan on the next frame. While a press or held key lasts, only the selected instances are read every frame and their changes sent at once (`fastScan`, `InstanceTracker.scanSome`). Background full scans every 250 ms while busy, 500 ms otherwise (were 60 / 250 / 1000 ms for everything). Typing in text boxes doesn't trigger scans (its "change" does). Selection presence covers every selected instance. The room's log merges an object's successive moves into one entry (`RoomCore.coalesce`), so frame-rate drags don't push older history out. Cursors and box selections use Construct's own mapping synchronously (no frame wait for its status bar), throttled to 25 ms; presence is sent at once if none went in the last 25 ms (was always 50 ms late). Cursor smoothing time constant 30 ms. Other timers: event sheet edits 40 ms after the rows settle (was 120), and a changes batch arriving during an apply is applied right after (was the next 700 ms sheet scan); settings queue 150 ms; object types checked every 400 ms; host project check 1 s; scripts after 0.4 s idle, checked every 200 ms; project file list every 0.8 s with contents in turns. The invisible Instances Bar opens ahead of time once the user pauses, so the first settings replay doesn't wait for it. Project files no longer reset on "live" re-announcements | Owner: "as instant and fast as possible… if this requires reworks so be it" | Construct's internal change events (they fire at the end of gestures, no faster than this) |
| D61 | **Safety for live types and Z order.** `CreateObjectType` makes a type findable by name before its default image has loaded. An instance made in that window crashes the editor ("object type has no animations" / "animation frame has no content"; this happened when a new Sprite's first instance arrived before its type). Types being created are now tracked (`typeCreating` / `typeReady` in sdk.ts), and instance creates and images wait for them. Z order skips instances Construct keeps in a layer after they're deleted (for undo): sometimes listed twice, and their UID can be reused by a new instance, so the instance itself is compared | Live test (crash reproduced and fixed) | — |
| D62 | **Event sheets and the rest, instant.** After applying collaborators' rows the sheet no longer pauses 250 ms + a 600 ms quiet window: the sheet as our pastes left it is read before any wait, and becomes the baseline; Construct's late re-render is adopted for 500 ms unless the user worked in the sheet since the batch began, in which case it's diffed and shared (before, an edit in that window was silently absorbed until drift repair). The next batch starts at once (the 200 ms selection re-check runs in the background and keeps the user's saved selection). Capture debounce 20 ms (was 40). Selection presence on the next frame after press / release / key; typing presence throttle 40 ms (was 150); sheets tracked on the frame after input. Elsewhere: open-tab presence on the frame after input, the Properties lock taken on the frame after the user touches the bar, structure check 1 s (was 2), host project check 0.5 s (was 1) | Owner: "now do the same for event sheets and everything else" | Shorter fixed pauses (Construct's paste re-render needs a baseline rule anyway) |
| D63 | **One person per object's images, enforced at once.** The image editor is detected the moment a dialog opens (observers on `open` and body children, not a 300 ms poll). Its caption is any "… Editor: <type>" ("Animations Editor", "Image Editor", "Tiled Background Editor"); before, only Sprites matched, so 9-patch / Tiled Background had no lock. Until the server confirms our `img:` lock, trusted input in the editor's work areas is blocked (Escape and the title bar still work). Bumped after opening at the same moment: presence cleared | Owner: "make sure 2 people can't be editing the sprites of the same object at once" | — |
| D64 | **Sync entire project.** A small link at the bottom of the Collab panel, with a confirm. Host: shares a fresh capture marked `sync: "all"`, which every guest opens right away. Guest: sends `project.sync`; the hub relays `project.syncRequest`; the host's editor shares a copy marked with the asker's session, which only they open (others get the usual update card). The hub strips `sync` from the stored info (late joiners). During a sync, Construct's "unsaved changes" prompt on closing the old copy is answered Don't save (everything in it is already the room's); a sync arriving mid-open runs after it | Owner: "add a button to sync the entire project, out of the way but existant" | Re-sending every sheet / layout as ops (only covers what's open; a reopen is exact) |
| D65 | **Supersedes D20's removal of browser-to-browser codes: direct connections are back, in the app.** WebRTC (system webview) in the home window; one ordered data channel per guest carries the unchanged room protocol. **Invite code** ("CC-XXXX-XXXX-XXXX-XXXX", 80 random bits, kept per room name so it survives restarts): host and guest meet through public Nostr relays (6, probed with `tools/relayprobe.mjs`) using ephemeral events (kind 25719, not stored), tagged with a hash of the code and AES-GCM-encrypted with a key from the code (only code holders can read or forge them); guest says hello every 2.5 s, host answers with an offer, guest with an answer, both with every ICE candidate (non-trickle, ≤2.5 s gathering); STUN (Google, Cloudflare) for hole punching, no TURN. **Manual codes** ("CCO1.…"/"CCA1.…", deflated SDP) do the same swap by hand. The editor joins `p2p:<code>`: the app bridges it to the home window (`cc://p2p` out, `p2p_event` in); the channel outlives the editor's connection ("\u0002open"/"\u0002close" start and end its room session). Long messages are split into 16 KB parts; the project file is served by the host's hub (`project_chunk`) as 64 KB binary parts. Room password still applies | Owner: "the dream setup is direct P2P… keeping many options for how to connect" | **Steam invites**: needs a paid Steamworks app ID (using the Spacewar test ID breaks Steam's terms); a signalling server of ours (cost, accounts); TURN relays (no free reliable ones); MQTT brokers/BitTorrent trackers (test-grade, unencrypted) |
| D66 | **UPnP: "Open my router to the internet"** while hosting (opt-in button): finds the router (igd-next), maps the hosting TCP port to this PC for 2 h, renewed hourly, removed when hosting stops or the app quits; shows the internet address, and warns when the router's own address isn't public (provider NAT: it won't work from outside) | Clean, direct, no third party when the router allows it | NAT-PMP/PCP (fewer routers; maybe later) |
| D67 | **Rooms on your network**: the host answers "CCDISCOVER1" UDP broadcasts on port 47801 with its room name, port and whether it has a password; the Join tab broadcasts every 5 s while open and lists rooms with a Join button (LAN address preferred over VPN/loopback) | Zero typing on the same network | mDNS (more moving parts) |
| D68 | **macOS support.** From Construct's own code (r506.4): it decides "Mac" from "Mac OS X" in the user agent (then Cmd replaces Ctrl, incl. add-to-selection), and "Safari" only from "Safari/" in it, which an app's WKWebView leaves out. So the editor and its popups get **Safari's user agent** (this Mac's Safari version, read with `defaults`; else 17.0). Core: `primaryMod()` (Cmd on a Mac) for selection restores; core exits in popups (`window.opener`: on macOS popups share the editor's injected scripts); crash guard also recognises WebKit's `user-script:<n>` frames. App: `webview_setup()` for every window: **background throttling off** (macOS 14+; WebKit throttles or suspends hidden webviews, and the hidden home window runs the room) and per-profile **data store ids** in place of data folders (macOS 14+). `Info.plist` adds `NSLocalNetworkUsageDescription` (macOS 15 local network prompt); bundle ad-hoc signed (`signingIdentity: "-"`) so Gatekeeper offers Open/Open Anyway instead of "damaged". If the webview lacks WebRTC, invite/manual codes switch off with a message (addresses still work). Still macOS 12+ | Owner: "Add macOS support now" | A Mac-only UI; a Chromium-based Mac build (CEF/Electron: heavy, D20); raising the minimum to macOS 14 (keeps 12/13 users; they only lose the no-throttling setting) |
| D69 | **A settings change that keeps failing is set aside, not a stop for everything (supersedes D36's pause).** After `ReplayQueue`'s attempts (4, back-off) the head moves to `failed` and the queue carries on; the banner names it ("Alice's change to Hero: Sine [Actors] › Period couldn't be applied here") with Retry, which puts the set-aside changes back in front in order. Still in order before that, so a value waits behind the definition it needs while that is retried. Preview sync reports set-aside changes | Owner round 12: a value of a family behavior the receiver didn't have failed, paused the queue, and every later settings change (plain behavior values too) waited behind it | Keep pausing (one bad change blocks all); drop failures silently |
| D70 | **Families are a settings subject.** Selecting a family in the Project Bar shows "Family properties" (Name, Plugin), Common for one of its instances (UID), "Family instance variables", "Family behaviors" (each behavior's own group), "Family effects" (verified r506.4). Dialog captions are "Actors family instance variables / behaviors / effects". `propsSubject()` reports a family (`family`, `shownUid`; no `uid`, so restores select the family again), `captionSubject()` maps captions; replays select the family's own Project Bar item. Family-view value edits are sent as the shown instance's edit under its instance-view names: family variables → "Inherited from 'Actors'", a family behavior → "Sine [Actors]", "Family effects" → "Effects" | Owner round 12: family settings never synced | Replay in the family view (another copy's family view can show a different instance) |
| D71 | **Event replays wait for Construct to finish each paste (amends D62).** Construct builds pasted rows asynchronously and then selects them (`.then(() => select(pasted))`, ~1 ms on a small sheet, verified r506.4 source and timing); if a later replay removes or replaces those rows first, its select asserts "cannot select detached view" (crash). `paste()` remembers the rows before the first paste of a step; `settlePaste()` waits (≤1.5 s) until a row that wasn't there is selected, plus a frame, before the next step and before the selection restore. Steps within one change still run in one task (no flicker) | Owner crash report on fast event edits; with the wait off, 2 of 3 quick edits to one event were turned away | A fixed pause per change (D62 removed one: slow) |
| D72 | **The host closing the project closes it for everyone.** The host's editor sends `project.close` once the project it shared from this page has been gone for two checks (500 ms apart, no dialog up); the hub clears the room's project and sends `project: null`. Guests close the room's project: a downloaded copy without saving (its changes are the room's), a copy they opened themselves through Construct's own unsaved-changes question. After a reload (addon install, Ctrl+R) the host's page shared nothing yet, so nothing is closed | Owner round 13: "when the host closes a project the collaborators should also have their project closed" | Leave guests on a project the room no longer has |
| D73 | **Faster project transfers.** (1) **Loopback endpoint:** the app serves `http://localhost:<port>/<token>/put|take/<hash>` on 127.0.0.1 and ::1 (random per-run token, CORS only for https://editor.construct.net, `app_state.bulk`); the editor hands the host's file over and takes the guest's file as raw bytes; base64 IPC stays as the fallback (now with native base64). (2) **Cache:** guests keep the last 3 project files (`<data>/project-cache/<sha256>.c3p`); a version they have opens without downloading. (3) **Delta:** `project.get` carries `have` (cached hashes); the host keeps its last 3 earlier versions and sends an rsync-style delta (2 KB blocks, rolling checksum, copies + literals) when it is under 90% of the file and the base is at least half its size; `project.begin` then has `base` and `full`. The guest's app rebuilds the file; the editor checks its SHA-256 and downloads in full if it doesn't match. Direct connections pass parts to the app 1 MB at a time, in order | Owner round 13: "try to improve download speeds for projects"; measured: 21 of 26 s were base64 over the editor's IPC fallback | A Tauri custom protocol for the editor (blocked by Construct's CSP); compressing the .c3p (already a zip of PNGs) |
| D74 | **Room WebSocket limits 512 MB (were the library's 16 MB frames).** Images travel as one `blob.put` message; a 14 MB image (~19 MB base64) closed the connection, and ops sent during the reconnect were lost. App host and client (`ws_config()`), and the headless server's `maxPayload` | Live test: a new object type sent right after a big image never reached the room | Splitting blobs into parts (bigger change; the limit was the actual fault) |
| D75 | **Project items live, by anyone.** `item.add` carries the item as the Project Bar's Copy writes it (clipboard JSON, full contents); `item.rename`; `item.delete`. Copy: a copy event on the selected item (layouts, event sheets, flowcharts answer synchronously), else the menu's Copy with `navigator.clipboard.writeText` answered in memory (timelines). Paste into the kind's root folder: a paste event, else the menu's Paste with `readText` answered in memory; a renamed copy ("Timeline 2") is renamed to the sender's name. Rename: menu Rename, inline box, Enter. Delete: menu Delete, confirm. Menus, name box and confirm dialogs invisible. Never delete + paste for a change: deleting removes events that refer to the item (verified: "Go to Layout 2" vanished). StructureWatch sends ops when everyone has the `structure` capability (else the old notice + host copy); replays rebase it (no echo). The host's identity check ignores these kinds then (late joiners get them by replay). Capabilities are re-announced mid-session with a `caps` message | Owner round 14: sync everything | Host project copy only (D23) |
| D76 | **Timeline and flowchart contents through Construct's own loader.** Every project item has a serializer and loader; a timeline's loader replaces its tracks and fires `timelinesetfromjson` (its editor refreshes), a flowchart's replaces its node list. Found by format strings in their code (`tracksRoot:`, `"preset-nodes":`), never by minified name; models found by walking the internal project's folders (`items()`). Sender polls each second after recent input, two equal reads, without view fields (playhead, scale, showing*); receiver keeps its own view fields. A flowchart open here is parked until its tab closes (its editor doesn't refresh) | Owner round 14 | Delete + paste (loses references); driving the timeline/flowchart editors (disruptive) |
| D77 | **Instance hierarchy, mesh, lock, visibility, instance-tree entry through the instance model.** The instance serializer writes `sceneGraphData` (UIDs), `mesh`, `instanceFolderItem`, `showing`, `locked`; the loader's own sub-methods apply each. They are found by regexes over the loader's source anchored on those keys, plus the setters' event names (`objectinstanceremovechild` etc.). `extras.set` ops; UIDs in scene graph data travel as gids. Polled every 600 ms after recent input on the open layout. Verified: lock, hide, link, 3x4 mesh, unlink and unlock both ways, same internal links | Owner round 14 | Clicking the layout view (crashes Construct) |
| D78 | **Room blob eviction.** When a blob doesn't fit, unreferenced blobs older than 10 minutes go, oldest first; kept: each object type's latest images and each project file's latest version | Script versions filled the room's 256 MB | Refusing new blobs |
| D79 | **Undo guard.** If the newest change here came from someone else, the first Ctrl/Cmd+Z only explains (it would revert their change for everyone); a second press within 4 s undoes. The key hook is registered when the core loads, before Construct's | Owner round 14 ("undo after a collaborator's change") | Reordering Construct's undo history (not reachable) |
| D80 | **Project Bar folders.** Sender: StructureSync snapshots each kind's folder paths and every item's folder (DOM: a folder's contents follow it as a sibling container; a folder, even an empty one, has the Layouts root's icon, while each item kind has its own; verified r506.4). After two equal polls and recent input it sends `item.folderRename` (one gone and one new beside it, with descendants rewritten), `item.folderAdd` (shallow first), `item.move` (a new item inside a folder counts as a move, since others paste it into the root), and `item.folderDelete` (deep first). Receiver: folder add via the folder's "Add subfolder" menu and the name box; if Construct shows the Free Edition notice (subfolders need a paid plan), a folder paste (layouts, event sheets, timelines, flowcharts; object types and families don't paste folders). Rename and delete via the menus (an empty folder deletes without asking). Moves are a synthetic pointer drag in the Project Bar, never outside it. A move whose item hasn't arrived waits up to 20 s outside the queue. Empty folders are no longer mistaken for items | Owner: "Sync folders too" | Construct's folder model internals (the UI routes work and survive updates better) |
| D81 | **Audit gaps (0.4.6).** Eases as a content kind ("transitionKeyframes" anchors); `item.add` carries the sender's folder and pastes straight into it. 3D models are an item kind (Project Bar Copy/Paste, "models3d"). File-kind folders in D80, with roots found by order. A "file" settings scope (`layout` = file name, `layer` = kind). Files up to 200 MB, room blobs to 768 MB. Plugin properties are sent with any tab in front. `type.create.instanceUid` for objects with no layout instances: the receiver makes the instance with the type's internal creator (found by "wrong plugin type" + "objectinstanceadd") and sets the UID. Created objects take the sender's UID (internal setter found by the loader's `hasOwnProperty("uid")`). Paid hosts turn on Bundle addons before sharing. Project Bar menu labels come from Construct's language strings. **Never call an internal method whose checks are assertions** (they raise the crash dialog even when caught) | Owner: "Fix the gaps" (sync audit) | Animation folders (left: no stable anchors) |
| D82 | **Supersedes the CI release job (tag → draft Release with Windows + macOS installers).** Releases are made by hand on GitHub with the Windows installer that passed the two-copy regression; CI still builds both installers as artifacts for tags and manual runs. The first public release, 0.4.7, is **Windows only**: macOS waits until it has been run on a Mac. README rewritten for the public (download, getting started, what syncs, privacy, building); version history moved to CHANGELOG.md | Owner: "Mac we'll hold off on for now, just get everything ready to upload and publish" | Keep the CI release job, Windows only (its tag would collide with the hand-made release, and its installer wasn't the one tested) |

Add new decisions with the next unused number. Never silently reverse one; add a new row that supersedes it.

## 6. Setup

### Build and run (works now)
Needs Node 20+ (`C:\Program Files\nodejs`), Rust stable (`~/.cargo/bin`) and, on Windows, the VS 2022 C++ build tools (installed 2026-11-18).
```
npm install
npm run build            # dist/*.c3addon, app/dist/core.js (core + guard + embedded addon), app/dist/web/ (home), server/dist/cli.js, dist/npm/
npm run app:dev          # build + `tauri dev`
npm run app:build        # build + `tauri build` → app/src-tauri/target/release/bundle/nsis/*.exe (Windows) or dmg (macOS)
npx vitest run           # unit + integration tests
npx tsc -p tsconfig.json --noEmit
npm run lint
```
- After changing `core/` or `app/web/`, run `npm run build` before `cargo build`: `core.js` is compiled into the binary (`include_str!`).
- **Two collaborators on one PC:** run two copies with separate profiles (config, rooms and Construct sign-in): `CC_PROFILE=testA CC_ALLOW_GUESTS=1 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 app/src-tauri/target/debug/construct-collab.exe`, and the same with `testB` / `9224`. `CC_ALLOW_GUESTS=1` lets signed-out editors into rooms you host (testing only).
- **Driving the app from scripts:** `node tools/cdp.mjs <port> list | eval <urlPart> "<js>" | shot <urlPart> out.png | console <urlPart> [secs]` (Chrome DevTools Protocol into the WebView2 windows). The editor page matches `editor.construct`, the home window `tauri.localhost`.
- **Headless host:** `node server/dist/cli.js host --name "My game" [--password pw] [--allow-guests]`.
- **GitHub:** repo `Keyaankingamer/Construct-Collaborative` (published 2026-11-18 with GitHub Desktop; made public by the owner for the 0.4.7 release). The command-line git on the owner's PC has **no GitHub credentials** (Desktop keeps its own), so `git push` fails with "repository not found": commit with git, then push from GitHub Desktop (or install the GitHub CLI: `winget install GitHub.cli`, `gh auth login`, `gh auth setup-git`). **Installers:** a `v*` tag or Actions → CI → **Run workflow** builds Windows + macOS installers as artifacts on the run page. **Releases are made by hand** on the GitHub Releases page with the tested Windows installer (D82). The `check` job runs on every push.

### Dev loop in a plain browser (no app, e.g. Claude's browser pane)
The pane blocks `editor.construct.net` → `localhost` entirely (`ERR_BLOCKED_BY_CLIENT`). Inject `app/dist/core.js` via a `blob:` `<script>` with `window.__ccLoopback='host'|'client'` set first: the first tab runs `RoomCore` in-page, other tabs join over `BroadcastChannel`. `window.__constructCollab` exposes `{client, ui, events}`; `Alt+Shift+D` toggles debug logs. Without `__ccLoopback`/`__ccDevRelay` the core does nothing outside the app.

### Original setup checklist
- [ ] Node 20+, pnpm 9+, Chrome/Edge stable.
- [ ] Construct 3: a licensed account recommended (25-event guest cap). Settings → enable **Developer Mode** (see the Addon SDK guide "Enabling Developer Mode").
- [ ] `pnpm dev` should: build the addon in watch mode and serve it on `http://localhost:<port>` for C3 Developer Mode; build the extension into `extension/dist` (load unpacked); run the server on `ws://localhost:8787`.
- [ ] Two browser profiles (or two Chrome windows with different profiles) to act as two collaborators.

## 7. Checklists

### Phase 0: Spikes (verify assumptions before building on them)
Each spike: write a tiny script or addon, record the result in RESEARCH.md §9 (✅/❌ + notes), and update the Status board.
- [ ] **S1** Single-global plugin: `ITypeBase` ctor runs on project open → can obtain `IProject`; find a project-closed signal (e.g. `Release()`).
- [ ] **S2** A bundled addon auto-loads for a collaborator without it installed.
- [ ] **S3** Extension bridge: page ↔ content script ↔ SW ↔ offscreen WebSocket; measure the round trip; survives SW suspension.
- [ ] **S4** Is the event sheet DOM virtualised for long sheets? How to scroll to and select off-screen rows (licensed account).
- [~] **S5** (placement ✅ verified: paste goes after the selected row as a sibling; undo/flicker still open) Paste placement rules (after / sub-event / inside group), select-all, move; copy round-trip latency; flicker-free selection save/restore; **undo stack behaviour with remote pastes**; intercepting Ctrl+Z.
- [x] **S6** (option A ✅ verified live) Layout↔screen transform: option A (status bar + mouse) vs option B (CollabAnchor world plugin `Draw` → `ILayoutView`).
- [ ] **S7** Programmatic instance select and delete in the layout view; layout clipboard JSON; synthetic paste into the layout.
- [ ] **S8** Programmatic add/rename/delete of layout, event sheet and object type via the project-bar context menus.
- [x] **S9** Detect the animations/image editor opening and closing + object type name; programmatically close it. Verified r506.4 (owner round 10): `dialog#animationsEditorDialog`, caption "… Editor: <type>"; Escape closes it.
- [ ] **S10** Do SDK setters (`SetXY` …) redraw immediately and/or create undo entries? `CreateWorldInstance` signature.
- [ ] **S11** Intercept saves via a File System Access API wrapper to capture `.c3p` / folder JSON.
- [ ] **S12** Open a `.c3p` programmatically (synthetic drop) for one-click join.
- [ ] **S13** Property IDs for instance variables, behaviours and common plugin properties via `Get/SetPropertyValue`.
- [ ] **S14** NW.js desktop build compatibility (extension? companion?).

### Next session (start here): owner test checklist

- [x] Implement behavior/effect add/remove despite unavailable live UI, as explicitly requested; isolate and mark untested code. Four model/protocol tests and typecheck pass.
- [x] Test the new paths live using `docs/UNVERIFIED-UI.md` (2026-11-19): behaviors/effects work after selector fixes; tilemap clipboard replacement **cannot work** (D34).
- [x] Tilemap sync via the Tilemap bar's ZIP export / TMX import (D37), verified live 2026-11-19.
- [ ] Owner retest of 0.3.4 (tilemaps, then the round 3 list).
- [x] New objects on a layout that has no objects yet (D39), verified live 2026-11-19 (0.3.5), with the layout already open and when opened later.
- [x] Owner round 4 (0.3.6): stuck settings changes in big layouts (D40); offset selection boxes (D41); guests opening other projects (D42); false "preview didn't start". Verified live 2026-11-19.
- [x] Owner round 5 (0.3.7): live project/layout/layer settings (D44), project files (D45), layers (D46), behavior/effect renames and order (D47), exact boxes from project geometry (D43), hidden capture menus, tilemap strokes ~0.5 s, preview waits for tilemap painting. Verified live 2026-11-19.
- [ ] Owner retest of 0.3.7 (round 5 list, then the round 4 list).
- [x] Owner round 6 (0.3.8): script files (D48), sub-layer nesting (D49), layer/layout effects (D50); vanishing point 25%, 75% and Orthographic measured; deleting a layer with instances tested. Verified live 2026-11-19.
- [x] Owner crash report: "expected HTML element" when a project opens with someone connected (0.3.9). Reproduced and fixed live 2026-11-19.
- [x] Owner round 7 (0.3.10): exact selection boxes (D53), selections kept after replays (D54), tilemaps sent during the stroke (D51), event paste needing the sheet active, room tier (D55). Verified live 2026-11-19.
- [x] Owner round 8 (0.3.11): object types / families / containers live (D56), full transform (D57), Z order (D58), multi-selection edits (D59). Verified live 2026-11-19.
- [x] Owner round 9 (0.3.12): instant input-driven layout sync, per-frame drags, room log merging, faster timers (D60); type-creation crash and Z order fixes (D61). Verified live 2026-11-21.
- [x] Owner round 10 (0.3.13): event sheets without the post-apply pause, edits during an apply shared (D62); image locks verified and instant (D63); "Sync entire project" (D64). Verified live 2026-11-21.
- [x] Owner round 11 (0.4.0): invite codes (D65), manual codes, UPnP (D66), rooms on your network (D67). Verified live on one PC 2026-11-22.
- [ ] **Two networks:** join by invite code from a different network (e.g. a phone hotspot); note the route shown in the Collab window ("direct over the internet"). Try UPnP on a router that has it.
- [x] macOS support (0.4.1, D68): code ready; Rust type-checked for aarch64- and x86_64-apple-darwin on Windows. Windows unchanged (two copies: event sync; single and two-row selections kept after a remote insert).
- [ ] **First Mac run** (CI build: Actions → CI → Run workflow, or push tag v0.4.1): see §7 item 9.
- [x] Owner round 12 (0.4.2): family behaviors / effects / instance variables and their values, set-aside failed changes (D69, D70), paste wait for fast event edits (D71), Instances Bar reopen, property discovery retry. Verified with two copies.
- [x] Owner round 13 (0.4.3): close for everyone (D72), faster downloads with cache and delta (D73), big-image connection drops (D74). Verified with two copies (address and invite code).
- [x] Owner round 14 (0.4.4): structure by anyone (D75), timeline/flowchart contents (D76), instance hierarchy/mesh/lock/visibility (D77), room storage (D78), same-line script merges, undo guard (D79). Verified with two copies.
- [x] Owner round 15 (0.4.5): Project Bar folders (D80), verified with two copies.
- [x] Audit gaps (0.4.6, D81): eases, 3D models, file folders, file settings, 200 MB files, plugin properties off-layout and objects with no layout instances, same UIDs, addon bundling, localized Project Bar menus. Verified with two copies except file folders and addon bundling (paid-only).
- [x] Release regression of 0.4.7 (all two-copy suites on the release build; family-as-folder and Array-as-folder fixed).
- [x] Public release prep (D82): source checked for private content (none in files or history), README for the public, CHANGELOG.md, user guide brought up to date (invite codes, anyone can add layouts, macOS not released), CI release job removed.
- [x] Release v0.4.7 published 2026-12-04 (tag v0.4.7 at ef3ecd1, marked Latest; asset Construct.Collab_0.4.7_x64-setup.exe, sha256 9c45a83e…8fedcf, matches the tested build).
- [ ] Owner makes the repo public (Settings → General → Change visibility).
- [ ] Owner retest of 0.4.7 (audit gaps, round 15, round 14, round 13, round 12, round 11, round 10, round 9, round 8, round 7, the 0.3.9 crash, then rounds 6, 5 and 4).
- [x] ~~Not synced live: hierarchy, meshes, per-instance lock / visibility / instance folders; layouts, event sheets, timelines and flowcharts added or removed by guests~~: all live since 0.4.4 (D75-D77). Folders too since 0.4.5 (D80).
- [ ] Known limits:
  - two people changing the same characters of a script: the receiver keeps theirs, with a message (different places on one line merge since 0.4.4);
  - each sent script version is a room blob; since 0.4.4 old ones are dropped when the 256 MB room limit is reached (D78);
  - in Orthographic, objects above Z 0 aren't drawn by the editor at all, so boxes show their flat position;
  - the free edition allows 2 layers (Construct shows `#freeEditionLimitDialog`).

**Round 3 continuation checklist (update after each completed task):**
- [x] Fix settings replay ordering/failure retention; distinguish observed variable renames from delete + add. Eight regression tests pass; live verification pending.
- [x] Include settings replay in sync-before-preview and clear stale settings on project replacement. Typecheck/lint pass; live verification pending.
- [x] Implement guarded remote deletion through the Instances Bar with target validation and marker fallback. Seven adapter tests pass; **live deletion remains unverified**.
- [x] Track layer changes as named `inst.layer` operations, suppress echoes, and repair layer-only snapshot drift. Three regression tests pass; **properties-bar application unverified live**.
- [x] Verify layer edits, variable values/edit/delete/rename, behavior/effect add/remove in two copies (2026-11-19). Tilemaps: see D34.
- [x] Update user/developer docs and version to 0.3.2; compile optimized Windows executable. TS build, lint/typecheck and 98 non-network tests pass; final executable rebuild succeeded.
- [x] Package an NSIS installer: 0.3.3 built 2026-11-19 (supersedes the 0.3.2 attempt below).
- [ ] ~~Package 0.3.2 NSIS installer~~: was **blocked** downloading nsis-3.13.zip from GitHub (DNS/network error 11001). Existing `dist/Construct Collab_0.3.1_x64-setup.exe` is unchanged and lacks round 3.

The app is built and verified on one Windows PC with two copies. These need real accounts, a second PC, a project with the addon object, and a Mac. Fix whatever fails, then update RESEARCH/HANDOFF.
0. **Round 2 fixes**: change colour while in a room (no leave/join; taken colours greyed); selection boxes on a zoomed/scrolled layout; lock: one person types in an object's properties, the other's properties bar is hatched; plugin property values (e.g. Text size) sync; edit a variable's value and rename a group (no "Score2"); Resync this sheet on a big sheet (should take ~1 s); big-sheet responsiveness.
0. **Round 1 fixes** (see the Status board): host opens a project → others get the download offer; layout moves and selections; preview with a teammate on the same version; colours; event edits look instant; drag outlines; group/variable/comment locks.
1. **Install**: `npm run app:build`, run the NSIS installer from `app/src-tauri/target/release/bundle/nsis/`. First launch: name + colour, then Construct's addon Install prompt (click Install → Restart now).
2. **Two PCs**: host on one ("Host a room"), join from the other with the Tailscale/Radmin/LAN address shown. Checks: Windows firewall prompt appears and allowing it works; reconnect after the host stops and re-hosts the same room name (room resumes); closing/reopening the Construct window rejoins; tier check with real free/paid accounts (`#userLicenseType` text for paid accounts is **unverified**: fix `editor.ts:getEdition`).
3. **Sign-in and saving inside the app**: Construct account sign-in; save to a local folder / file / download; cloud saves (Google Drive etc. may refuse embedded sign-in: document what works).
4. **Crash guard (D19)**: Construct's "Oops! Something went wrong" must never appear because of us (verified once in the app; keep an eye out).
5. **Events**: add/edit/delete on both sides; row locks (open "Add action" on an event, try to click/delete it from the other side); Resync this sheet; long sheets with a licensed account (S4); undo after remote changes (S5).
6. **Layouts (addon object in the project)**: S1 (`__constructCollabSDK` appears), move/resize/rotate sync, selection boxes (S13), create/delete (✕ markers), property edits (`discoverIds`: log `propIds`), late join (snapshot toast), drag conflict toast. **Never synthesise mouse events on the layout canvas.**
7. **Images (S9)**: open a Sprite's animations editor, record the dialog id and caption, fix `SEL.imageEditorDialog` / `SEL.imageEditorCaption`; then lock, kick-out, "Notify me when free", and the image sync round trip.
8. **Preview sync (D21)** with real accounts and a real network: preview while a teammate is mid-edit; Remote preview and Debug (menu and toolbar; only Preview was tested). **Box selections (D22)** with the addon (hit test) and without (Ctrl/Shift additive boxes aren't detected without it).
9. **macOS** (code ready, D68): build via CI (`.github/workflows/ci.yml` job `app`, universal dmg; the job also checks Info.plist, the signature and both architectures) or `npm run app:build` on a Mac. Check, in order:
   - the app opens (Open Anyway);
   - the editor loads and Construct doesn't warn about the browser;
   - the Collab panel appears (core injected, IPC works);
   - host on one Mac and join from Windows, and the reverse;
   - remote event rows apply (synthetic clipboard paste);
   - Cmd-select two rows: a remote insert keeps both selected;
   - layout moves;
   - preview (F5) opens and runs, with no Collab panel in it;
   - the home window hidden while hosting still syncs at full speed (macOS 14+);
   - invite code (WebRTC in WKWebView) and Rooms on your network (local network prompt);
   - downloading a project from the host;
   - the crash guard (`window.__ccGuard` is set in the editor console).

   `tools/cdp.mjs` is Windows-only (WebView2); on a Mac use Safari → Develop menu (debug builds are inspectable).
10. Theme sampling with a custom Construct theme.
11. Later: code-sign (Windows) and notarise (macOS); auto-update (Tauri updater); publish (GitHub releases, Addon Exchange, npm); `blob.put` size limits for big images.

### Phase 1: Skeleton and connectivity
- [x] Monorepo scaffold (`/shared`, `/addon`, `/extension`, `/server`, `tools/`); npm workspaces; esbuild; vitest. CI: `.github/workflows/ci.yml` (typecheck, test, build, upload packages; ⬜ not run yet: no git repo). Lint: ESLint 9 + typescript-eslint (`npm run lint`, `eslint.config.mjs`), clean.
- [x] `/shared`: protocol types + validator (`parseClientMsg`; zod dropped to keep the bundle small) + palette + RoomCore.
- [x] Addon: single-global `ConstructCollab_Bridge`, SDK v2, no-op runtime; publishes the `IProject` (D8: no DOM). ⬜ live-verified.
- [x] Core: `SelectorRegistry` + probes + **per-feature disable** (`health.ts` `FeatureHealth`, unit-tested): boot probes and runtime checks (sheet pane structure, clipboard copy output, layout status bar) turn a feature off after N consecutive failures, with a red banner naming the Construct release; disabled features are left out of `caps` in hello.
- [x] Core: `Transport` interface + `ExtensionTransport` + `HttpTransport` + `LoopbackTransport` (dev/demo) + `WindowRelayTransport` (dev).
- [x] Extension: MV3 manifest, content bridge, SW WebSocket (no offscreen doc), popup. ⬜ verified in real Chrome.
- [x] Server: rooms, hello/welcome, presence fan-out, client heartbeat, colours, reconnect `lastSeq`, host + bridge modes.
- [x] Milestone: two editors see each other in the collaborator strip with the right colours (loopback, verified live).

### Phase 2: Presence
- [x] Active document + open tabs (`ui-tab[title]`) → presence. ✅ live
- [x] Project-bar dots (filled/hollow, max 3 + N), re-render resilient. ✅ live
- [x] Tab dots (written; ⬜ visually checked).
- [x] Layout remote cursors (S6 option A: status-bar mapping; target `.layoutScrollContainer`). ✅ live. Limitation: the viewer needs to have moved their own mouse over the layout once (and after scrolling) for the mapping.
- [x] Layout remote selections (quads in presence; needs the SDK bridge). ⬜ verify.
- [x] Event-sheet row path mapper (real DOM tree). ✅ live
- [x] Event-sheet remote selections and cursors. ✅ live
- [x] Typing indicator via dialog observers + ghost bubble with animated dots. ✅ live
- [x] Live preview of the event being built (object ▸ ACE (params)). ✅ live
- [x] Follow mode ✅ **live**: clicking Alice's avatar → "Following Alice" banner; Alice switched to Layout 1 → Bob's editor switched too; Esc stops. Opening a non-open doc by synthetic `dblclick` on its project-bar name ✅ live (2026-11-18).
- [x] Theme sampler (`--cc-*`). ⬜ test with custom themes; ⬜ OKLCH contrast adjust not implemented.
- [x] Idle detection (60 s).

### Phase 3: Layout sync (needs the addon)
- [x] UidMap + globalId scheme (D7): `features/instances.ts` `InstanceTracker` (unit-tested). Original instances = `uid:<n>`; session-created = `<userId12>.<tabNonce>:<uid>`; gid ↔ local UID maps on every client.
- [x] Poll diff of the active layout's instances (60 ms while the pointer is down, else 250 ms) → `inst.transform` (written, ⬜ verified).
- [x] Apply transforms via SDK with echo suppression (written, ⬜ verified; S10).
- [x] Properties / instance variables (🧪 best effort, `features/props.ts`, unit-tested): property IDs aren't exposed for built-in plugins (`SDK.Plugins` is empty, properties-bar rows carry no IDs; verified r506.4), so IDs are **discovered** from the selected instance's properties-bar labels (kebab-case, or the raw label for instance variables) via `GetPropertyValue`. Edits on the selected instance → `inst.props`; new instances and snapshots carry `props`; colours are encoded as `{__color:[r,g,b,a]}`. ⬜ verify which built-in IDs this actually finds.
- [x] Local create/delete detection (poll diff) → `inst.create` / `inst.delete`. Remote create via `IObjectType.CreateWorldInstance(layer)` + transform, adopted into the map (no echo); queued with a banner until we have that layout's `ILayout`: from an instance on it or, for an empty layout, from the drop probe (D39, ✅ verified 2026-11-19). Remote delete → ✕ marker (D13). ⬜ all unverified live (needs the addon; S1/S7). ⬜ new instances don't carry properties/instance variables/animation yet.
- [x] Remote cursor interpolation: `dom.ts` `Smoother` (exponential easing, snaps on jumps/pauses; unit-tested); event-sheet and layout overlays now redraw every animation frame.
- [x] Simultaneous-drag conflict hint: toast when a remote transform hits the instance you are dragging (last change wins). ⬜ verify (needs the addon).

### Phase 4: Event sheet sync
- [x] LCS tree diff + capture via synthetic select → copy → restore selection. ✅ live
- [x] Server sequencing + tree-path OT (unit-tested) + client ot.js outstanding/buffer. ✅
- [x] Apply recipes: after-row paste, index-0 swap, empty sheet, empty container (parent rewrite, ⬜ verify), delete, replace. ✅ live (except the empty-container case)
- [x] Queue for sheets not visible + banner; flush when visible.
- [x] Before Preview (F5 or a `SEL.previewControl` click): capture unshared local edits now, and toast if collaborator changes are still queued for unopened sheets. ✅ F5 path **live** (toast listed the queued sheet). ⬜ the toolbar Preview button selector is still a guess.
- [x] Row locks (D14): hatch on any row whose dialog someone has open; **trusted** pointer input on that row and Delete/Backspace/Ctrl+X on selections containing it (or an ancestor) are blocked with a toast; server lock `ev:<sheet>:<path>` (30 s TTL, refreshed every 1 s) arbitrates simultaneous starts and closes the loser's dialog (Escape, then Cancel/Close button). The anchor is the row the user last pressed (e.g. its "Add action" link), else the selected row. ✅ **live** (loopback, r506.4): hatch + bubble on Bob's side, Bob's real click blocked with a toast, Delete on a selected locked row blocked, Bob's dialog on the same row closed with a toast, lock released when Alice closed her dialog. Known gap: the holder defers remote ops while its dialog is open, so its anchor path can be off by the rows others inserted above it meanwhile.
- [ ] Undo protection (S5 remainder).
- [x] Manual drift repair: `__constructCollab.events.sendSheetReplace(sheet)` ✅ live; "Resync this sheet" button in the Collab panel.
- [x] Automatic drift detection (D12, `shared/src/digest.ts`, `eventsheet.ts:driftCheck`) ✅ live: an unshared comment in Bob's sheet was detected and the host's copy restored within ~4 s.

### Phase 5: Images
- [x] Lock lease `img:<type>`, kick-out + toast, project-bar lock badge, presence (written).
- [x] Detection selectors (S9): verified r506.4 (owner round 10).
- [x] Serialise/apply animations, frames, origins, image points, collision polys via SDK (written, ⬜ verified).
- [x] "Notify me when free": the lock kick-out is now a banner with a **Notify me when free** button; when the `img:<type>` lock clears, the banner goes and a 🔓 toast appears (written, ⬜ verify with S9).

### Phase 6: Join, checkpoints, structure
- [ ] Checkpoint capture (S11) or a manual "Upload checkpoint" button.
- [x] Join flow (S12): event sheets via D12 drift repair; layouts via D17 snapshots (`InstanceTracker.digest/reconcile`, `LayoutSync.checkLayoutDrift/applySnapshot`); images via replay of the latest `img.replace` per type to fresh joiners. Unit-tested; ⬜ live (needs the addon).
- [ ] Op-log compaction at checkpoints.
- [x] Structural change detection (`features/structure.ts`): project-bar snapshot of layouts, event sheets, object types, families, timelines and flowcharts every 2 s; stable change + recent local input → `struct.notice` op ("added/deleted/renamed …") → banner for others. Skips while the inline rename box is focused. ✅ **live end to end** (Bob added "Layout 2" → Alice got the banner).

### Phase 7: Hardening and release
- [ ] Playwright e2e on editor.construct.net (note: needs a real browser profile that allows editor→localhost, or use loopback mode).
- [ ] Nightly selector self-tests against C3 stable + beta.
- [x] ~~**Windows host exe** (D15)~~ (superseded by the app, D20; build removed): `npm run build:exe` → `dist/construct-collab-host.exe` (Node SEA via `node --build-sea`, ~100 MB, CJS bundle `dist/exe/host.cjs`). Double-click = interactive host (room name, password, port), saves state next to the exe, keeps the window open on errors. ✅ smoke-tested (`host --port … --data …` answered `/health`). ⬜ not code-signed (SmartScreen warning); ⬜ only built on Windows (not in CI).
- [x] Room persistence: `--data <dir>` (`RoomStore` in `server.ts`: `room.json` + content-addressed `blobs/`; debounced saves, save on close). Room has a stable `id` (welcome `room.id`, hello `roomId`): clients reconnecting to a restarted host get replays; a client ahead of the host gets `resync`; a client from another room starts fresh. 🐞 This also fixes a bug where, after a host restart, every edit was rejected as "baseSeq from the future". Tests in `room.test.ts` and `server.test.ts`.
- [x] Licence: MIT (`LICENSE`, package.json files, npm package) (D16).
- [x] npm package for the host: `npm run build` writes `dist/npm/` (`construct-collab`, self-contained `cli.js` with `ws` bundled; `npm pack --dry-run` OK). ⬜ publish (needs an npm account + a licence choice, §9).
- [ ] Docker image for the headless host.
- [ ] Security review.
- [x] **Desktop app (D20)**: Tauri v2, `npm run app:build` → NSIS installer (Windows, current-user install, WebView2 bootstrapper); CI builds a universal macOS dmg. ⬜ code signing / notarisation; ⬜ auto-update.
- [ ] Packaging: GitHub releases for the app, Addon Exchange (the addon), npm (headless host).
- [x] User docs: `docs/USER-GUIDE.md` (install, host, join, what you see, limits, troubleshooting).
- [x] ~~In-browser P2P host (D18)~~ (superseded by the app, D20; code removed): "Host in this tab" / "Join a browser host" in the Collab panel, code swap, `P2PHub` + `RtcClientTransport` + `DirectTransport` + `SwitchTransport` (`p2p.ts`, unit-tested). ✅ **live**: two editor tabs connected over WebRTC with no server running, event sync worked. ⬜ test across two PCs/networks (STUN-only: symmetric NATs need TURN); ⬜ the room ends when the host tab closes (no persistence).

## 8. Conventions
- TypeScript strict. Every inbound network message is validated (`parseClientMsg`) on the server.
- **No editor DOM selector outside `core/src/selectors.ts`.** Each entry records the C3 release it was verified on.
- **Never dispatch synthetic mouse events on the layout canvas / `.layoutScrollContainer`**: it crashes Construct. Synthetic clicks are fine in the event sheet and project bar.
- Never use `innerHTML` with collaborator-provided text (names, notices). Colours are validated hex before going into SVG.
- All injected elements carry `data-cc` and live under `#cc-root` where possible.
- Never apply an op without validating the target; on doubt → toast + resync.
- Logs: `console.debug('[CC]', …)`, toggled with `Alt+Shift+D` (`globalThis.__ccDebug`).
- Commits: conventional commits (`feat(extension): …`, `fix(server): …`).

## 9. Open questions for the project owner
Answered 2026-11-18 (see §1 "Owner decisions"). New questions:
Answered 2026-11-18 (later): rows others are editing are **blocked** (D14); the host ships as a **Windows exe** plus the npm package (D15); licence **MIT** (owner left it to us, D16). The owner will test everything at the end, so keep building down the list without asking.

## 10. Handoff log

### 2026-12-04 · Public release prep (Claude Opus 5.5), v0.4.7
- **Owner:** "Finish the readme… Mac we'll hold off on for now, just get everything ready to upload and publish. Add a release in the github page… Make sure the source is also ready to publish with nothing that shouldn't be public."
- **Source check:**
  - tracked files and the whole history: no keys, tokens, passwords or personal paths; no deleted files that held private data; no large blobs;
  - only example IP addresses in tests and docs;
  - the commit author email is public once the repo is (owner's choice).
- **Docs:**
  - README rewritten for the public;
  - CHANGELOG.md holds the version history;
  - user guide: Windows only for now, invite codes first, the guest downloads the host's project, anyone can add layouts.
- **CI:** the tag-triggered release job is removed (D82).
- **Code:** unchanged, so the tested 0.4.7 installer stays valid.
- **Released:** v0.4.7 published on GitHub (the owner pushed and attached the installer; the asset digest matches the tested build).

### 2026-11-23 · Release regression (Claude Opus 5.5), v0.4.7
- **Owner:** "Test first".
- **Ran every two-copy suite on the release build:** structure, folders, instance extras, ease/Purpose/30 MB, 3D model, Array/UID, family, events, download re-sync, host close. All pass.
- **Fixed:**
  - families taken for folders (`isFolder`: a family whose children are object types is an item; `under()` lists only the kind's items);
  - addon objects whose icon is at the folder icon's place in another sheet (`iconPos` now compares the sheet too).
- **Tests:** 156 TS and 4 Rust tests, lint, typecheck.
- **Next:** the owner's two-PC test, then publishing.

### 2026-11-23 · Audit gaps (Claude Opus 5.5), v0.4.6
- **Owner:** "Fix the gaps".
- **Probes (r506.4):**
  - an ease model's serializer and loader;
  - root folder order and classes; file items have no class;
  - `AddOrReplaceProjectFile` refuses 3D models ("invalid folder kind"), and `GetProjectFileByName` doesn't see them;
  - the 3D models folder's Import is a submenu (From folder / From file); Project Bar Copy of a model gives "models3d" with the whole model;
  - a script's properties (Purpose: none / main / imports-for-events);
  - an Array made through the SDK has no instance, and `GetAllInstances` throws on it;
  - the internal type's creators: "wrong plugin type" is a plain Error, "expected single global plugin type" is an assertion;
  - the instance UID setter keeps the registry;
  - "Bundle addons" is paid-only;
  - `self.lang` keys for the menu labels.
- **Verified with two copies:**
  - an ease added, and its curve;
  - a script's Purpose;
  - a 30 MB file;
  - an inserted Array (same instance UID on both copies, Width 42 arrives);
  - created objects with the same UIDs after the counters diverged;
  - a 3D model;
  - regression: structure, folders, instance extras.
- **A crash found and fixed during testing:** an assertion in an internal creator raised the crash dialog (RESEARCH).
- **Paid-only, not tested:** file-kind subfolders, Bundle addons.
- **Not done:** animation folders.
- **Tests:** 156 TS and 4 Rust tests, lint, typecheck.

### 2026-11-23 · Sync audit (Claude Opus 5.5), after 0.4.5
- **Owner:** "do a final check to see everything that isn't synced".
- **Live probes:**
  - adding a custom ease (sent as a timeline, lost on Bob);
  - the context menus of Eases, 3D models, Scripts, Sounds and Files;
  - a script's properties (Purpose);
  - the room log, which explained the recurring "deleted object type" notice (reconnect baseline; fixed in `structure.ts`).
- **Code reading:** project file kinds; timeline tracks' instance references (UID); the instance loader setting UIDs; the plugin-property route (layout only); the image data (no animation folders).
- **Result:** the list in the status board ("Sync audit").
- **Tests:** 156 tests, lint, typecheck.
- **Not rebuilt:** the fix goes into the next installer.

### 2026-11-23 · Owner round 15 (Claude Opus 5.5), v0.4.5: folders
- **Owner:** "Sync folders too".
- **Found (r506.4):**
  - "Add subfolder" is a paid feature: the free test copies get #freeEditionLimitDialog;
  - a folder paste ({type, items: [], folders: [{name}]}) still makes one for layouts, event sheets, timelines and flowcharts (not object types or families);
  - Rename and Delete work on folders (an empty one deletes without asking);
  - real and synthetic pointer drags in the Project Bar both move items into folders;
  - empty folders are told apart from items by their icon.
- **Built:** `projectItems.ts` folder helpers (`isFolder`, `folderPathOf`, `findFolder`, `folderSnapshot`, `addFolder`, `renameFolder`, `deleteFolder`, `moveItem`), the StructureSync folder poll and replays, item snapshots skipping folders.
- **Verified with two copies** (`verify-folders.sh`, scratchpad), each step identical on both:
  - folder add; drag in; rename with contents;
  - the guest adds a layout inside a folder (it arrives in the same folder);
  - drag back to the root;
  - a Timelines subfolder with a timeline dragged in and out;
  - folder delete.
  - First run found the "new item inside a folder" race (the move arrived before the item); moves now wait for their item.
  - The structure suite (round 14) still passes.
- **Tests:** 156 tests, lint, typecheck.
- **Not verified:** "Add subfolder" through the menu itself (paid accounts only; the free copies used the paste fallback). Object-type and family folders (the menu route only, so paid accounts).

### 2026-11-23 · Owner round 14 (Claude Opus 5.5), v0.4.4: everything synced
- **Owner:** "Then everything that's not synced we can sync!"
- **Research (r506.4):**
  - the editor SDK has nothing for layouts, timelines, flowcharts or hierarchy;
  - the Project Bar menus have Copy / Paste / Rename / Delete for every item;
  - every project item has a serializer and a loader;
  - an instance's saved form includes hierarchy, mesh, lock, visibility and its tree entry;
  - deleting an item removes events that refer to it.
- **Built:** `projectItems.ts`, `structureSync.ts` (D75), `itemModels.ts` (D76), `instanceExtras.ts` (D77), room eviction (D78), character-level script merge, `undoGuard.ts` (D79), the `caps` message, and `cdp.mjs key ctrl+z`.
- **Verified with two copies (scratchpad `verify-structure.sh`, `verify-extras.sh`), both directions:**
  - Alice adds a layout with its event sheet → Bob has both;
  - Alice renames it → Bob too; Bob deletes the sheet → Alice too;
  - Alice changes a timeline's length → Bob too, his playhead kept;
  - a flowchart change → Bob;
  - lock, hide, parent/child link, a 3x4 mesh, unlink and unlock;
  - undo guard: the first Ctrl+Z warned, the second undid for both;
  - no project re-share card for any of it.
- **Regression:** the family/settings suite (round 12) is unchanged; its "stuck" queue was again my test leaving Bob's rename box open.
- **Tests:** 156 TS (2 new merge, 2 new room) and 4 Rust tests, lint, typecheck.
- **Not verified:**
  - timeline and flowchart edits made in their real editors (tests changed them through the same model the editors use);
  - hierarchy and mesh made through the layout view's own menus (tests used the same internal methods);
  - real instance folders;
  - adding a timeline or flowchart (the free-edition test copies allow one each).
- **Not synced:** which folder an item is in, and moving items between folders.
- **Risk:** D76/D77 use Construct internals found by format strings. A Construct update that changes them turns those parts off (a console warning); they don't break anything else.

### 2026-11-22 · Owner round 13 (Claude Opus 5.5), v0.4.3
- **Owner:** "when the host closes a project the collaborators should also have their project closed, and try to improve download speeds for projects". (Before that: "you can't type in the textboxes of the collab app"; trusted CDP clicks and typing into the name box of the installed 0.4.2 worked, so it wasn't reproduced; it may be OS focus. The owner moved on.)
- **Close (D72):** `project.close` from the host's editor → hub → `project: null` → guests close. Verified twice with two copies (with and without the host's unsaved-changes prompt); guests close in ~1 s with a note saying why.
- **Downloads (D73):** measured first (58 MB project): 21 of 26 s were our own base64 over the editor page's IPC fallback (~106 ms/MB up, ~155 ms/MB down, plus a 69 ms/MB decode). Construct's CSP allows fetch to http://localhost: tested from the editor page in WebView2 157 (32 MB down in 125 ms, up in 451 ms). Built the loopback endpoint, the guest cache, host-side deltas (`app/src-tauri/src/transfer.rs`, 4 Rust tests) and native base64 (`shared/src/b64.ts`). Results in the status board: full sync 25.9 → ~10.5 s on this PC; unchanged re-sync 5.7 s with 15 KB sent, the same over an invite code. Debug build: delta computing and the direct connection (~10 MB/s for a full 58 MB on one PC) are faster in release.
- **Found on the way (D74):** big images (~14 MB) dropped the host's own connection (16 MB WebSocket frame limit), losing edits sent meanwhile (a new object type never reached the room). Limits raised; four types with 14 MB images then all arrived.
- **Test artifact, not a bug:** my script swaps images through the SDK, which isn't how users edit (Construct's image editor is); a type shared before its swap kept its default image on the other copy.
- **Not verified:** a real long-distance link (speed there is the network's); the loopback endpoint on macOS (WKWebView may refuse http://localhost from an https page; the IPC fallback then runs, as before).

### 2026-11-22 · Installer for a remote tester (Claude Opus 5.5), v0.4.2
- **Owner:** an installer for a friend on Windows, far away, without the source.
- **Checked the shipped installer itself** (unpacked with 7-Zip, so the real artifact):
  - one self-contained exe (core, home window and addon embedded);
  - WebView2 is downloaded silently if missing.
- **Clean-profile run:** ran that exe twice from a temp folder with fresh profiles (no source tree, no saved settings). The flow worked end to end:
  - the fresh profile asked for a name first;
  - host by invite code, join by code: both live;
  - Construct offered the addon; Install → OK → reload: both rejoined by themselves;
  - the friend downloaded the host's project;
  - an event row arrived.
  - `CC_ALLOW_GUESTS=1` was set because these profiles weren't signed in to Construct. Real use needs both signed in, same tier.
- **Delivered:** the installer and a plain how-to (`Construct Collab - how to join.txt`) in the owner's Downloads.
- **Not covered:** two different networks (still ⬜ in the status board) and a PC that never had WebView2.

### 2026-11-22 · Owner round 12 (Claude Opus 5.5), v0.4.2
- **Owner:** "object properties aren't syncing… maybe families… even their behavior values for their object type won't sync", plus a crash report from fast event edits ("cannot select detached view").
- **Found with two copies** (Hero, a Sprite in family Actors):
  - adding a family behavior or family instance variable sent nothing: the Properties bar says "Family properties", which wasn't recognised, and the dialog captions say "Actors family …";
  - a value of a family behavior then failed on the receiver and **paused the whole settings queue**, so later plain behavior values waited too;
  - the hidden Instances Bar was gone on one copy and never reopened;
  - plugin-property discovery had cached an empty result for Hero.
- **Crash:** Construct's paste selects the pasted rows asynchronously (`eventSheetView.js`: `Promise.all(views).then(() => this.mRt(pasted))`, ~1 ms); our next replay could remove those rows first.
- **Built:** D69 (set aside, don't pause), D70 (families), D71 (paste wait), Instances Bar reopen after 5 s, discovery retry every 2 s while empty. The settings banner now names the change and only says "open X" for layouts that aren't open.
- **Verified** (`verify-family.sh`, scratchpad):
  - family behavior and instance variable added on Alice appear on Bob;
  - family-view edits (Period 7, hp 55) and instance-view edits (Magnitude 80, hp 66, Period 9) match on both copies;
  - Initially visible syncs;
  - a bogus change is set aside with Retry while a later one applies;
  - three quick edits of one event all apply (with the wait switched off: 2 of 3 turned away);
  - six add/delete bursts 60 ms apart: sheets match, no crash;
  - 151 tests, lint, typecheck.
- **Not reproduced:** the crash itself (the race is confirmed by the turned-away edits). Family *effects* parameters are mapped by assumption (`[Actors]` like behaviors), not tested.

### 2026-11-22 · macOS support (Claude Opus 5.5), v0.4.1
- **Owner:** "Add MacOS Support now".
- **Read Construct's own code** (cached editor scripts, r506.4) for how it treats Macs:
  - the user agent decides Mac (Cmd shortcuts) and Safari;
  - wrapper detection is by export type, so Tauri's `webkit.messageHandlers` can't confuse previews;
  - in wry 0.57, popups share the opener's script controller on macOS.
- **Built (D68):**
  - Safari user agent;
  - background throttling off and per-profile data stores (`webview_setup`);
  - Cmd for selection restores (`primaryMod`);
  - core skips popups; crash guard WebKit fallback;
  - `app/src-tauri/Info.plist` (local network text); ad-hoc signing;
  - no-WebRTC fallback in the home window;
  - CI checks the Mac bundle.
- **Verified:**
  - `cargo check` for aarch64- and x86_64-apple-darwin on this PC (a dummy C compiler stands in for the Mac one: check only, nothing linked);
  - Windows unchanged in two copies: event sync; single and two-row selections kept after a remote insert;
  - 151 tests, lint, typecheck.
- **Not verified:** anything on a real Mac (needs the CI build). §7 item 9 lists what to check.

### 2026-11-22 · Owner round 11 (Claude Opus 5.5), v0.4.0: more ways to connect
- **Owner:** better connections, ideally direct P2P; keep the current methods and add more; Steam invites only if needed.
- **Built:**
  - D65 invite codes (WebRTC through public Nostr relays) and manual codes;
  - D66 UPnP router opening;
  - D67 rooms on your network.
  - New files: `app/web/p2putil.ts` (codes, framing; 8 tests), `signal.ts` (relays), `rtc.ts` (data channel pipe), `p2phost.ts`, `p2pguest.ts`; Rust `p2p_connect`/`p2p_event`, `project_chunk`, `upnp_open/close`, `lan_announce/scan`.
  - Tools: `tools/e2e-p2p.sh` (like e2e-two-apps, Bob joins by invite code), `tools/relayprobe.mjs`.
- **Measured (one PC, two copies):**
  - over the invite code: event row 37–41 ms, three quick rows 31–37 ms each, selection 27–32 ms, nudge 15 ms, drag 59 updates for 60 moves;
  - project download 1.8 s;
  - 2 MB image 1.47 s (1.37 s by address);
  - all the same with both Collab windows closed (hidden).
- **Found and fixed live:**
  - the data channel's "buffer low" event didn't fire reliably in WebView2, so each pause waited its 1 s fallback (2 MB image 5.3 s): now pauses only past 8 MB, 15 ms fallback;
  - a stale relay status replaced "Connected";
  - a failed invite attempt's reason vanished when the editor retried (now kept in the status line);
  - LAN list showed a VPN address instead of the LAN one.
- **Not verified:**
  - two different networks (hole punching through real NATs);
  - a UPnP mapping (this network's router doesn't answer UPnP; the error message was checked);
  - macOS.
- **Test note:** `window.close()` from script destroys the home webview (the room with it); the title bar X only hides it. Use WM_CLOSE to simulate (scratch `closehome.ps1`).
- 151 tests, lint and typecheck pass.

### 2026-11-21 · Owner round 10 (Claude Opus 5.5), v0.3.13
- **Owner:** the round 9 speed-up for event sheets and everything else; two people must not edit the same object's images at once; a tucked-away "sync the entire project" button.
- **Built:** D62 (event sheets: no post-apply pause, edits during an apply shared, faster presence; other timers), D63 (image locks verified and instant), D64 (Sync entire project).
- **Found and fixed live:**
  - an edit made within ~50 ms after a collaborator's rows landed was absorbed into the baseline, so it reached others only through drift repair ~5 s later;
  - 9-patch and Tiled Background image editors had no lock (caption didn't match);
  - a bumped user kept saying they were editing the images;
  - a full sync waited on Construct's "unsaved changes" prompt.
- **Measured:**
  - event row 38–48 ms;
  - three changes 120 ms apart: 32–37 ms each;
  - an edit 28–31 ms after a remote change: 32–43 ms;
  - event selection 32–39 ms;
  - image editor locked before a frame drew;
  - simultaneous open: loser closed in 45 ms;
  - full sync 2.5 s both ways;
  - layout unchanged (nudge 16, selection 25, opacity 28 ms).
- **Not proven:** the full sync repairing a real mismatch. My drift setup (layout sync paused on Bob) synced once resumed, so the test shows the reopen, not a repair.
- **Test harness note:** `e2e-layout-scene.sh` didn't create its Text object this round (Construct Collab object yes). Scratch scripts used a Sprite made through the SDK and sized by hand (SDK-made sprites start 0×0).
- 143 tests, lint and typecheck pass.
- **Next:** owner retest.

### 2026-11-21 · Owner round 9 (Claude Opus 5.5), v0.3.12: speed
- **Owner:** make everything that syncs as instant as possible, with reworks if needed.
- **Mapped every timer and path.** The network was never the bottleneck (~6 ms on one machine); waiting for the next poll was.
- **Built:**
  - D60 input-driven scans, a per-frame hot path, room log merging, synchronous cursor mapping, leading-edge presence, shorter timers, and the Instances Bar opened ahead of time;
  - `tools/slowdrag.mjs` was already there; added scratch measurement scripts (same-machine clock, from Alice's real input to Bob receiving it).
- **Measured after vs before:**
  - nudge 11 ms (was ~0.7 s);
  - selection box 22 ms;
  - Properties bar opacity 27 ms;
  - drag: one update per mouse move (59/60, median 32 ms, the test's input rate);
  - event row 57 ms;
  - new object type ~0.5 s;
  - first settings replay 32 ms (was 1.1 s).
- **Found and fixed:**
  - Bob's editor crashed ("animation frame has no content") when a new Sprite's first instance was made while its type was still being created (D61). Reproduced in isolation: making an instance of a type found by name before `CreateObjectType` resolved crashed Construct.
  - Z order with deleted / duplicate / reused-UID entries (D61).
- **Re-verified:**
  - object types, families and containers (all 7 steps);
  - Z order both ways;
  - no crash on either copy.
- 143 tests (+1: room log merging), lint and typecheck pass.
- **Next:** owner retest.

### 2026-11-19 · Owner round 8 (Claude Opus 5.5), v0.3.11: object and layout sync as complete as possible
- **Owner:** "make sure object and layout syncing in general is as synced as possible… everything that can be synced live should".
- **Inventory:**
  - the r506.4 editor SDK class list (every `SDK.I*` class and method, from Construct's code);
  - the manual's Layout View page;
  - what we already sync.
- **Gaps found:**
  - Z elevation (typed or dragged), 3D depth and rotation, and origin weren't synced;
  - Z order wasn't synced;
  - edits with several objects selected reached only one;
  - new / deleted / renamed object types, families and containers needed the host's project copy.
- **Built:**
  - D56 `typeSync.ts`;
  - D57 transform fields;
  - D58 `inst.zorder`;
  - D59 multi-selection;
  - `editorInternals` additions: selected instances, layer Z order, plugin ID.
- **Fixed on the way:**
  - A 3D Shape create echo loop (`CreateWorldInstance` throws after creating).
  - The type check aborted on Text (`GetAnimations` throws) and re-sent the same creates every 3 s.
  - Families were invisible to the Project Bar snapshot ("parentItem").
  - "Bob deleted object type …" notices while a downloaded copy replaced Bob's project: StructureWatch now starts over on a project change and only counts real input.
  - The type check no longer resets on every "you changed" member update.
- **Verified with two copies (final build):**
  - Z 25 and origin 0.5, 0.5 arrived.
  - Z order both ways: send to bottom on Bob, send to top on Alice.
  - Both Texts selected and tagged "enemy" → both tagged on both copies.
  - Object types: Hero + Enemy (Sprite) created, with Hero's instance at 400, 300. Renaming Hero → Player in the Project Bar kept the instance.
  - Family Actors (Player, Enemy) created, then changed to (Player).
  - Container Player + Text in wrap mode.
  - The family and container deleted, then Player deleted.
  - Then 6 s with nothing sent.
  - A 3D Box: depth 77, Z 12 and rotation quaternion matched exactly, with no duplicates.
- **Not covered** (only reachable by clicking in the layout view, which crashes Construct when synthetic): hierarchy links, meshes, per-instance lock / hidden / instance folders.
- **Next:** owner retest.

### 2026-11-19 · Owner round 7 (Claude Opus 5.5), v0.3.10: box offset, selections after replays, live tilemaps
- **Owner report:**
  - the selection box is still offset "by quite a bit";
  - an event a collaborator changed comes out selected;
  - tilemaps should be as live as possible, and also come out selected.
- **Selection boxes (D53):**
  - The public SDK `ILayoutView.LayoutToClientDevice` gives the exact screen position. The internal active view (`self.app.R_()`) can be wrapped with `new SDK.UI.ILayoutView(…)`.
  - The live test zoom was 93.69% while the status bar said "94%", so the old fitted mapping drifted, and it also needed mouse movement after a scroll.
- **Selections (D52, D54):**
  - Layout: the Properties bar keeps showing the last object after a deselect (even after a real click on empty space), so replays "restored" it as selected.
  - Now the select tool's `Knt()` / `Xrt()` say whether anything is selected and clear it.
  - Event sheet: our Escape never deselected; a press on the sheet background does. Construct selects pasted rows ~5 ms after the paste, so the restore runs after a frame and is checked again.
- **Tilemaps (D51):**
  - Sent while painting, at most every 200 ms, as fast as Construct exports.
  - The receiver keeps the map's state from its last export or load, so it skips the first export and the confirming one.
  - Changes waiting for the same map load together.
- **Found while testing:**
  - Construct only takes a paste in its active window. A receiver who'd opened the sheet from the Project Bar couldn't take an insert into an empty sheet or the host's resync ("Couldn't apply a change"). Each replay now presses the sheet background first.
  - Rooms fixed their tier from the first joiner (D55).
  - `tools/e2e-two-apps.sh` no longer hangs on the apps' output.
  - New `tools/slowdrag.mjs` for slow real strokes.
- **Verified with two copies (final build):**
  - A 3 s stroke sent 9 updates during the stroke (first 0.12 s after the press); Bob's selection stayed empty and the maps matched (10 = 10 cells).
  - Alice's box was exactly on the tilemap at 76.74% zoom, and still exact after Bob scrolled without moving the mouse. It disappears when Alice deselects.
  - Events:
    - Bob opened the sheet from the Project Bar;
    - Alice's 3 new rows arrived with Bob's selection still empty;
    - Bob's selected "two" stayed selected when a row was inserted above it.
- 141 tests (+4), lint and typecheck pass. Installer `dist/Construct Collab_0.3.10_x64-setup.exe`.
- **Note:** the debug probe that called every zero-argument method on an internal window object crashed a test copy. Only call internals whose code has been read (RESEARCH).
- **Next:** owner retest.

### 2026-11-19 · Owner crash report (Claude Opus 5.5), v0.3.9: "expected HTML element" on project open
- **Report:** opening a project with a collaborator connected brought up Construct's error report "Uncaught TypeError: expected HTML element" (r506.4, uptime 44 s).
- **Cause:**
  - The stack is Construct's window `focus` handler. When the window regains focus, it takes the deepest `:hover` element and asks each ancestor for its editor window, and that lookup asserts it's an HTML element.
  - Starting from `<html>`, the first ancestor is `document`, which isn't one.
  - The host's project capture hides the "Download a copy" name prompt and the progress dialog with `opacity: 0; pointer-events: none`. These are modal, so the rest of the page is inert. With the dialog click-through as well, `<html>` was the only element under the mouse.
  - The window regained focus during the capture (e.g. after the OS file picker), which crashed the editor.
- **Reproduced** in a test copy: a hidden click-through modal plus a window blur/focus gave the same exception. With opacity only, the dialog stays under the mouse and nothing throws.
- **Fix:** `hideUi` (`core/src/dom.ts`) keeps `pointer-events: none` for menus only; dialogs and their backdrops just go invisible.
- **Verified with two copies:** the real capture (hidden name prompt and progress dialog) ran while window refocus events fired every 5 ms with the mouse at screen centre. No error; the project shared normally. 137 tests, lint and typecheck pass. Installer: `dist/Construct Collab_0.3.9_x64-setup.exe`.
- **Next:** owner retest.

### 2026-11-19 · Owner round 6 (Claude Opus 5.5), v0.3.8: the "not yet covered" list
- **Scripts:** written (kind `script` in `file.put`; `textMerge.ts` line-based three-way merge + 6 tests).
  - Live finding: Construct's code editor is Monaco (bundled, no global). Typing updates the project file at once, and `AddOrReplaceProjectFile` refreshes an open editor but puts its cursor at the start. A synthetic click at the old cursor spot (`.cursors-layer .cursor` rect) restores it, verified.
  - Scripts live at `scripts/project/<name>` (also ones made with Add JavaScript).
  - The open script is sent after 0.8 s without typing; incoming changes wait while the receiver types in that script.
- ✅ **Verified with two copies:**
  - **Scripts:**
    - a new script (Add JavaScript) reached Bob with its template;
    - Alice typing on line 3 and Bob near the bottom at once merged into both edits on both copies;
    - Bob's cursor was restored, and his next key landed where he left it.
  - **Effects:** Grayscale added to Layer 0 and Sepia to Layout 1 both reached Bob.
  - **Sub-layers:**
    - Insert sub-layer "Sub" arrived nested;
    - dragging it above (un-nest) and back onto Layer 0 (nest) synced both ways.
  - **Layer delete with objects:** deleting a layer with the Text on it, after Construct's "will also delete all the instances" prompt, synced with no stuck queue. (Construct's SDK still lists that instance afterwards on both copies, probably for undo.)
  - **Vanishing point and projection:**
    - a 25%, 75% vanishing point (layout setting, synced) left the box within ~0.3 px of the drawn text at Z 200;
    - Orthographic (picked with a real click + keys, synced) gave an exact box at Z 0.
- **Next:** owner retest.

### 2026-11-19 · Owner round 5 (Claude Opus 5.5), v0.3.7
- **Done in code** (lint, typecheck and 125 tests pass; NOT live-verified yet):
  - Menus driven by the app (`clickMenuPath`) and the host's project capture (menus, the file name prompt, the progress dialog) are invisible (`hideUi` in dom.ts).
  - Preview sync awaits unsent tilemap painting on both sides; others get 6 s to answer.
  - Tilemaps: painting counts only when the Tilemap bar's tilemap is also the selected object (the tab keeps the last tilemap, so every layout click re-exported it), and only Ctrl+Z/Y keys count as edits. Sent 150 ms after a stroke ends instead of after a 500 ms pause, checked every 150 ms.
  - D43: `features/viewGeometry.ts` reads the project's field of view (`properties.fov`) and viewport, each layout's `projection`/`vpX`/`vpY`, and each layer's `parallaxX/Y` (+ `parallaxInEditor` from `layouts\<name>.uistate.json`) from the .c3p, on share and on download. Selection boxes now apply the parallax shift (measured: (1 − p) × (view centre − viewport / 2) when "Parallax in editor" is on), then perspective with the project FOV about the layout's vanishing point. Presence `selLayout.layers` was added. Scale rate has no effect in the editor (measured).
  - A NUL byte in `editor.ts` (from 0.3.6) was replaced by its escape.
- **Findings** (copy to RESEARCH):
  - project files: `AddOrReplaceProjectFile(blob, path, kind)`. Kinds: general, sound, music, video, font, icon, script. Sound, music and video all report a `media/` path, so take the kind from the Project Bar folder: each fileGroup item is followed by a sibling `ui-treeitem-children` holding its files. There's no SDK file listing or delete.
  - Clicking a layout in the Project Bar shows its properties ("Layout/Effects/Editor"); clicking the project root shows "About/…".
  - Behavior rows have no "Move up" menu item (reordering is by drag), so `componentsReplay`'s reorder can't work as written. Renames are replayed as delete + add, which loses settings.
- **Progress:**
  - **Project / layout / layer settings:** written (`features/settingsScope.ts`, `PropsSetOp.scope` / `layer`, `PropsReplay.applyScoped`). Names and per-user Editor sections are skipped. Layer edits wait for their layout to be open. Behaviors/effects capture now ignores layer and layout Effects dialogs (they were replayed as a nonexistent object type).
  - **Project files:** written (`features/projectFiles.ts`, ops `file.put` / `file.delete`, blob store). Files are polled every 2.5 s from the Project Bar folders via the SDK and sent when their size or path changes (hash-checked). Receivers use `AddOrReplaceProjectFile`; deletes go through the Project Bar's Delete menu. Not synced: Scripts, and files over 25 MB.
  - ✅ **Verified with two copies:**
    - project Field of view 45 → 60 (Bob's geometry followed);
    - layout "Unbounded scrolling";
    - layer opacity (via an accidental test: a click on an already selected layer started its rename, which also synced);
    - sound added (lands in Sounds, path `media/…`), icon-16.png replaced, sound deleted (Bob confirmed Construct's "Delete from project" prompt itself).
  - **Layers:** written (`features/layers.ts`, `layerModel.ts` + 3 tests, op `layout.layers`). ✅ **Verified with two copies:** rename Layer 0 → Objects, add (Insert layer above) + rename to HUD, drag reorder, delete via the menu.
    Two bugs found and fixed on the way:
    - A renamed layer made every instance on it look moved, and those `inst.layer` ops overtook the rename and blocked the queue. Layer changes now run before each instance scan (`layout.beforeScan`), and renames update instance tracking (`renameLayer`) on both sides.
    - Replays that click an already selected tree item (Project Bar or Layers bar) start an inline rename. It stayed focused on the receiver, and the queue thought the user was typing. `clickTreeItem` now cancels any rename box that opens right after our click. This is probably the old "label showed '.'" mystery in RESEARCH.
  - ✅ **Exact boxes verified:** project Field of view 60°, layer Z elevation 200, layer parallax 50% × 50% with "Parallax in editor" on, Bob at 75% zoom with the Asset Browser open. Bob's box matched the drawn glyphs to within 0.5 px once the font's own padding is allowed for. Fixed on the way:
    - users edit the combined rows ("Parallax" `50% x 50%`, "Vanishing point", "Viewport size"; X/Y are collapsed children), and geometry now reads those;
    - the zoom fit is now a median of pairwise slopes, because one stale-readout sample had pulled the least-squares fit to the clamp (margins 1005 instead of 1000).
  - **Review fixes:**
    - file and layer sync reset when the open project changes (`projectKey`), so they don't flood guests with the host's new project;
    - `getObjectTypeNames` is cached for 1 s (the layout poll runs every 60 ms while dragging);
    - file blobs are re-checked 40 per poll, round-robin;
    - the overlay skips rebuilding when there's nothing to draw;
    - `clickTreeItem` deselects an already selected item first (background click, or another item), because a click on a selected item doesn't show its properties.
  - **Behavior/effect renames and order:** written. The capture watches the Rename prompt and sends `renames` (A → B → C collapses to A → C). Receivers rename in place first, so settings are kept. Order is replayed by dragging rows (`dragRowAbove`, synthetic pointer sequence on the dialog, verified to reorder; a real CDP drag reorders too). The nonexistent "Move up" path is gone. **Live finding:** Rename edits the name cell in place (`input.table-edit-text`, Enter commits); there's no prompt dialog. ✅ **Verified with two copies:** Bullet (Speed 123) renamed to Mover plus Sine dragged above it gave Bob "Sine, Mover" with Speed still 123.
- **Also verified live (0.3.7 build):**
  - tilemap stroke → Bob in 134 ms, applied by 556 ms (before: 500 ms pause + 400 ms tick + export);
  - the host's project capture showed no menu and no file-name prompt (72 hidden menu samples, 0 visible from the capture);
  - preview with two copies: no false warning.
- **Done:** all of owner round 5 → decisions D43–D47, version 0.3.7, installer `dist/Construct Collab_0.3.7_x64-setup.exe`.
- **Next:** owner retest; the "Not yet covered" items in §7.

### 2026-11-19 · Owner round 4 (Claude Opus 5.5), v0.3.6
- **Owner reported:**
  - a guest could open a project the host didn't have open;
  - selection boxes were offset (screenshot: about 1.3× too small and pulled toward the view centre);
  - after opening a layout, "<name>'s settings change could not be applied. 1 change(s) are waiting" kept coming back, and settings changes never reached the others;
  - "the preview didn't start" appeared although it had.
- **Causes found live:**
  - The Instances Bar only renders rows in view (11 of 151), so the target instance usually had no row.
  - The owner's boxes match objects drawn in perspective at a Z elevation: `GetQuad()` is flat. Measured the editor's projection; see RESEARCH.
  - "Zoom: 75%" was really 0.7463, and stale samples from another zoom put boxes 40 px off.
  - The guest guards missed some routes.
  - The preview check assumed a new `window.open`.
- **Built:** D40 (`revealInBar`, async `selectInstance`), D41 (`perspectiveScale` / `projectPoint` / `fitView` in viewmap.ts, `zs` in presence, `toScreen`), D42 (`closeIntruders`, `getOpenProjects`), and the preview check (open preview windows count, 12 s).
- **Verified live with two copies:**
  - Tags edited on instance 153 of 151 reached Bob.
  - Bob's box on an object at Z 200, at 75 % zoom with the Asset Browser open, fits the drawn text within ~1 px.
  - A new project Bob created while a guest was closed within seconds; the room project stayed and sync still worked.
  - Two F5 previews: no false warning.
- **Not verified:**
  - the owner's exact project;
  - parallax layers with "Parallax in editor";
  - a preview window that Construct reuses.
- **Next:** owner retest; then effects reorder, aliases, macOS.

### 2026-11-19 · New objects on empty layouts (Claude Opus 5.5), v0.3.5
- **Probed live (r506.4):**
  - A synthetic layout paste only works after a real click on the layout, so it can't be used.
  - `SDK.UI.Util.AddDragDropFileImportHandler` with `toLayoutView: true` gets the active `ILayoutView` from a synthetic drop on `document.body`. That reaches an empty layout's `ILayout`.
  - See RESEARCH "Empty layouts".
- **Built (D39):** `core/src/features/layoutProbe.ts` (3 tests) and `LayoutSync.probeEmptyLayout`. `tools/cdp.mjs` gained `hover`.
- **Fixed on the way:** "Get update" when the old project had unsaved changes.
  - Construct first asks about the unsaved changes.
  - After the answer, our single drop of the downloaded file was ignored, and the card hung on "opening…" for 2 minutes.
  - `openFile` now drops it again (up to 4 times) while nothing shows that it's opening.
- **Verified live with two copies:**
  - Alice adds an empty layout and places a Text on it.
  - Bob on that layout: the Text appears at once.
  - Bob elsewhere: he sees the waiting banner; opening the layout creates the Text and clears the banner.
  - Alice re-shares; Bob answers the save prompt 6 s later with "Don't save", and the update opens.
- **Note:** Construct's "unsaved changes" prompt appears on "Get update" whenever synced edits changed your copy. The user answers it; we don't.
- **Owner report, fixed:** the installed app opened a terminal window, and closing it closed the app. `app/src-tauri/src/main.rs` lacked `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]`, so release builds were console programs. Release exe now has PE subsystem 2 (GUI). A launch opened no console, and the app window came up. Debug builds keep the console for logs. 0.3.5 installer rebuilt with this fix.
- **Next:** owner retest; effects reorder; aliases; macOS build.

### 2026-11-19 · Tilemap painting sync (Claude Opus 5.5), v0.3.4
- **Probed live (r506.4):** the Tilemap bar exports `<Type>_<uid>.zip` silently (a ZIP64 archive with a deflated TMX + the tileset PNG). "Load tilemap from TMX file" opens `dialog#loadTilemapDialog` whose buttons click hidden `<input type=file>`s; it refuses without an image ("Missing image file"); loading keeps the instance's UID, position and size. See RESEARCH "Tilemap bar".
- **Built (D37):** `core/src/features/tilemapTmx.ts` (ZIP/ZIP64 reader, TMX parse/write, diff/merge; 9 tests) and `core/src/features/tilemaps.ts` (capture + replay), wired into the settings queue. `dom.ts` gained `catchDownload` / `provideFile` (one patch of `createObjectURL`, `<a>.click` and `<input>.click`); project sharing uses `catchDownload` too. Protocol `inst.tilemap` now carries `w`, `h` and `cells` or `tiles` (validated). Old clipboard modules and their test deleted.
- **Bugs found and fixed while testing:**
  - Tilemap create echo loop (`SetAngle` throws for Tilemaps; D38).
  - Stale creates from the previous project applied to the newly opened one (D38).
  - Construct writes ZIP64.
  - A freshly shown Tilemap bar ignores its buttons for a moment.
  - A slow export (~1.1 s) was caught by an expired catcher: one catcher now spans all retries, and late or duplicate files are swallowed for 5 s.
- **Verified live with two copies:**
  - paint while the other copy idles on the Layers tab (its tab and selection are restored);
  - both painting different rows at the same time (merged, 30 = 30 tiles);
  - erase; undo; both directions;
  - nothing ever reached Downloads.
- **Known limits:**
  - two people painting the *same* cell: last one wins;
  - the receiver's Tilemap tab label keeps the last tilemap name (cosmetic);
  - the receiver's own undo history gets the load as one step;
  - tilemaps over 1M cells don't sync (banner).
  - A host share started while the tilemap image editor was open once never got its file (it finished when a later download arrived); not reproduced on 3 later runs. Watch for a stuck "Sharing…" banner.
- **Next:** owner retest; empty-layout creates; effects reorder; aliases.

### 2026-11-19 · Review + live verification of round 3 (Claude Opus 5.5), v0.3.3
- **Reviewed** the other session's round-3 code (committed as received in `9fd6b31`). Structure is sound (ordered queue, rename metadata, fail-closed adapters). Then tested every path live with two app copies (`tools/e2e-two-apps.sh` + `e2e-layout-scene.sh`, driven over CDP). Findings and fixes, all re-verified live:
  - ❗ **Data loss:** on dialog close the sender re-read the Instance variables (and Behaviors/Effects) table, which Construct had already emptied, and would have published "no variables" → every other copy deletes them all. Now uses the last list seen while open, refreshed on every pointerdown/keydown inside the dialog (capture phase, before the close handler).
  - ❗ **Remote delete pressed Delete on the wrong pane:** Construct asked to delete a whole layer. Now uses the Instances Bar item's own context-menu Delete; a confirmation is cancelled (D35).
  - Behaviors/Effects: the table's header row was read as a component called "Name"; selectors now taken from the real DOM (RESEARCH "Round 3 live verification").
  - The settings lock and the replay "busy" check treated a focused link in the properties bar as editing: the lock was held forever and the queue stalled (D36).
  - The first layer replay failed before the hidden Instances Bar had populated and paused for Retry; the queue now waits/retries with back-off (D36).
  - The dialog MutationObserver ran on every DOM insertion (event-sheet rows on big sheets); now only `open` attributes and top-level dialogs.
  - Tilemap clipboard route is impossible (a selected tilemap copies nothing); capture switched off so it stops showing a false banner (D34).
  - Stale "updated copy is on its way" banner cleared when the host's copy is offered.
  - Replays don't reselect a type that's already showing (a project-bar label once read "."; cause unknown).
- **Verified live (two copies):** ivar add (incl. close right after OK), rename, delete, per-instance value; layer move; remote delete; behavior add/remove; effect add. 119 tests, lint, typecheck pass. Debug handles `window.__constructCollab.layout/props` added for the harness.
- **Next:** tilemap sync through the Tilemap bar's "Save tilemap to ZIP file" → "Load tilemap from TMX file" (capture the download like project sharing; inspect the ZIP; feed a `File` to the load input). Effects reorder ("Move up" isn't in the row menu: check how Construct reorders effects). Then owner retest.

### 2026-11-18 - Untested UI implementation requested by owner
- **Scope change:** owner explicitly requested implementing behavior/effect add/remove and tilemaps without waiting for live testing, with easily distinguishable code and an explicit test handoff. New files use `UNVERIFIED_UI` headers under `core/src/features/experimental/`; new assumed selectors are isolated in `UNVERIFIED_SEL`. These adapters are wired on by default, not hidden stubs.
- **Completed task 1:** `type.components` captures full ordered behavior/effect definition lists on management-dialog close. Receiver drives add/remove, custom aliases and Move up, verifies the resulting list, restores selection/focus, and shares PropsReplay's FIFO/Retry/project-reset path. Wire definitions are validated. Four model/protocol tests and typecheck pass; **the actual dialogs and context actions are untested**.
- **Live verification attempt:** desktop inventory still has no controllable Construct window. No new live verification. Precise tests and assumptions: `docs/UNVERIFIED-UI.md`.
- **Next:** implement tilemap capture, verified-copy-before-delete replacement, stable collaboration identity remap and echo suppression; add model/adapter tests; update this log after completion.

### 2026-11-18 - Round 3 continuation
- **Completed first task:** replaced the lossy/reordering settings loop with `ReplayQueue` (FIFO, no concurrent drain, retain and pause on failure, explicit Retry, reset generation); added `ivarPlan.ts`. A rename now requires captured, committed name-edit metadata (`type.ivars.renames`), rather than guessing that one removal plus one addition was a rename. Receiver checks the resulting table, fails on missing controls/menu actions, and cleans up its dialogs on failure. Editor selectors added to the registry.
- **Validation so far:** 8 new tests pass (rename versus delete/add, chained rename, idempotency, order, retry, arrivals during replay, reset during replay); TypeScript clean. **No new live verification:** local CDP denied with `EACCES`; bundled computer helper could not start; desktop-control fallback failed with `foreground window did not report a process id`. Isolated test-profile app processes were launched; no project edits made. Those processes were stopped; a later visible-window attempt also exposed no usable app window. Do not claim layer/rename/delete/UI replay verified from this session.
- **Completed second task:** preview now includes queued settings, follows their layout order (including A -> B -> A), and reports unapplied settings. Project replacement suspends replay, lets owned dialogs clean up, clears old work, and resumes after opening. Typecheck and targeted lint pass; live verification remains blocked.
- **Completed third task:** remote deletes and snapshot removals queue an Instances Bar delete attempt. It verifies UID/layout/type and single selection, sends Delete only to the bar, and confirms disappearance through the SDK. Ignored/failed deletes retain D13's marker and notify the user; they do not issue repeated Delete keys or block later settings. Seven adapter tests pass (27 total in the focused run); TypeScript clean. **The real Construct Delete handler is unverified.**
- **Completed fourth task:** layout polling emits named `inst.layer` operations (also covers moves made outside the properties bar); snapshot reconciliation detects layer-only drift. Replay resolves the receiving copy's option by layer name and confirms the resulting SDK layer before suppressing echoes. Three regression tests pass; 30 focused tests pass in total, TypeScript clean. **The actual layer dropdown is unverified live.**
- **Release checks:** full run = 97 pass, 3 server integration failures caused by blocked localhost (`EACCES`, plus WebSocket timeouts). Full lint and typecheck pass. Version bumped to 0.3.2 in root/app/core/SDK protocol/Tauri/Cargo and synchronized npm/Cargo lock versions; TS bundles build successfully. Windows NSIS build started. User guide/README now distinguish implemented paths from live-verified ones.
- **Final review fix:** name swaps through a temporary variable name are transmitted even if the final definitions look unchanged. Verified rename steps are removed from the receiver's private queue copy so Retry resumes instead of repeating them. Closing a dialog that disposes its table uses the last captured definitions rather than interpreting missing DOM as delete-all. Added a swap/resume regression: **98 non-network tests pass**, plus full lint/typecheck; final optimized executable rebuild succeeded with these changes.
- **Git status:** source/docs are saved, but **this continuation is not committed**. `git add` was denied creating `.git/index.lock` (read-only git metadata in this environment). Stage/commit the listed working-tree changes from a session with git write access; no push attempted. The previous session's commits remain intact.
- **Build outcome:** optimized Windows 0.3.2 executable compiled successfully (1m 37s). NSIS packaging then failed downloading nsis-3.13.zip from GitHub (DNS error 11001); no new installer exists. The first CLI attempt used the wrong cwd; rerunning from app/ fixed it and reached packaging. Behavior/effect add/remove and tilemap work remain blocked on live UI inspection; no speculative dialog automation added.
- **Final artifact:** dist/Construct-Collab-0.3.2.exe, 4,833,280 bytes, Windows ProductVersion 0.3.2; SHA-256 4AC081B52A5E1151C136666EDCF4EBAFF7530642ACD983BDC8B5DC5157A0E945. The release binary and delivered copy have matching hashes. This is the app executable, not an installer. Source changes remain uncommitted because git metadata is read-only.
- **Next session, in order:** restore CDP/desktop access and run two-copy UI checks (layer dropdown, variable values/edit/delete/rename/cancel, actual remote delete including selection restoration); inspect behavior/effect dialogs and tilemap clipboard before implementing them; run the 3 server integration tests with localhost access; finish NSIS packaging with network/cache available. Do not mark these as passed based on unit tests or the successful executable build.

### 2026-11-18 · Implementation session 3 (Claude Opus 5.5): one desktop app (D20)
Owner asked to streamline extension + host exe + manual addon into **one app with an installer**, then "as fast as possible, light, Windows and macOS" → **Tauri v2** (owner installed Rust + VS C++ build tools).
- **Restructure:** `extension/` removed. Its in-page code moved to `core/` (`core/src` = old `extension/src/main`, tests in `core/test`). New `core/src/app.ts` (Tauri IPC bridge), `core/src/addon.ts` (install via drop, state detection), `AppTransport` in `transport.ts` (Extension/Http transports and `p2p.ts` deleted). The in-editor panel no longer has a connect form: hosting/joining live in the home window ("Host or join a room" / "Collab window" buttons, Leave room, addon hints).
- **App** (`app/`): `src-tauri/src/lib.rs` (windows, `net_*` client sockets, `host_*` server sockets, `room_*` persistence, `local_addresses`, config), `build.rs` (command ACL list), `capabilities/` (home: everything; editor: only its own commands, remote origin), `web/` (home UI, `hub.ts` = RoomCore host, `util.ts`). Icons generated with `tauri icon` from `node tools/build.mjs --icons`.
- **Build:** `tools/build.mjs` builds the addon first, embeds it (base64) in `core.js`, appends `//# sourceURL=cc://construct-collab/core.js` (crash guard matches it), builds the home page and the optional npm host. The SEA exe build is gone (D15 superseded). CI: check job + Windows/macOS installer jobs.
- **Verified live (Windows, two app copies, guest accounts with CC_ALLOW_GUESTS):** host/join, presence, live event insert A→B, host drift repair to a background window, `struct.notice` banner, room.json saved, addon drop → Construct Install dialog → restart banner → reload → plugin present → auto-rejoin, crash guard (our error: no dialog; control error: Construct's dialog), window.open popups with opener, Construct **Preview** (after the `chrome.webview` fix), downloads, File System Access present.
- **Bugs found and fixed:** a signed-out (guest) editor could join because the account check only ran at hello and Construct briefly shows other account text while loading (the core now waits for a known edition before hello and rejoins whenever the detected edition changes, which also lets a rejected guest in automatically after signing in; verified: guest → "Sign in…" banner); window creation from a sync command deadlocked (made `open_editor` async); first-run addon prompt fired under Construct's welcome dialog (now waits for no open dialog and only counts once the Install dialog appeared); Preview hung on "Please wait, loading…" because the runtime saw WebView2's `chrome.webview` (popups now delete it).
- **Not verified:** macOS, signed-in/paid accounts, two PCs/firewall, addon object in a project (layout/image sync), cloud saves inside the app. → §7.
- **Round 3 (owner: "sync it all live", no project reloads) — IN PROGRESS:** D30 live replay of properties-bar edits (`core/src/features/propsReplay.ts`, op `props.set`): sender records section/label/nth/value on a trusted `change`; receivers select the instance through Construct's **Instances Bar** (View → Bars → Instances Bar, `#instanceBar`, items "Name - UID", opened invisibly; selection updates synchronously so select → set → restore happens in one task) or the object type in the project bar. ✅ verified: Tags. D31 instance variable definitions (`type.ivars`, full list on dialog close; receiver reconciles through `#instanceVariablesDialog`, right-click row → Add/Edit/Delete, kept invisible): ✅ verified add. `drivingEditor` flag stops PropsLock reacting to our own replay. **Next:** test ivar values/edit/delete/rename and layer changes; behaviors and effects add/remove (same dialog pattern: explore their dialogs); tilemaps (try layout clipboard copy of the tilemap instance + paste/replace, or the Tilemap bar); remote instance deletes via Instances Bar (would replace D13 ✕ markers); docs, version bump, installer.
- **Owner test round 2 → fixes (same day):** D26–D29 (see Status board). Findings: section headers in the properties bar keep their title outside `ui-propname`; Enter on a selected group opens "Edit group" (double-click doesn't); the layout view scroll container's content = (layout + 2×margin)×zoom; `GetExternalSdkInstance()` is null for built-ins. Perf measured with 1,500 rows. New: `core/src/features/propsLock.ts`, `viewmap.ts` mapping helpers + tests, `tools/e2e-layout-scene.sh`.
- **Owner test round 1 → fixes (same day):** see Status board row "Owner test round 1" and D23–D25. Root cause of "layout sync doesn't work": single-global object types make `GetAllInstances` throw, and the layout loop swallowed the error. Verified with two copies (guest accounts): project share + download (progress, close-then-open, missing-addon card), rejoin replay, Alice→Bob and Bob→Alice moves, pixel-exact selection boxes at 75 %/100 % zoom with 125 % Windows scaling, single-frame event edits (frame timeline), drag outlines, group-dialog lock + blocked click, colour clash notice, client blocked from Menu → New. New dev tools: `tools/e2e-two-apps.sh`, `tools/e2e-layout-scene.sh`, `tools/hover.mjs`, cdp.mjs `clickxy` / `dblxy` / `drag` / `key <letter>`.
- **Not verified yet:** functions / custom actions / includes (dialog ids guessed), inline comment editing (couldn't open it with test input), a big project download over a real network, two PCs.
- **Later:** menu previews (Menu → Project → Preview) are synced too (verified); opening/creating a project no longer raises a false "X added layout…" structure notice; `tools/e2e-two-apps.sh` starts two test copies with a fresh project each.
- **Then (same session, owner requests):** D21 sync-before-preview (`core/src/features/previewSync.ts`; verified: Bob's change queued on Alice's closed sheet was applied, Alice returned to Layout 1, preview opened, via a real F5 and a real toolbar click) and D22 live box selections (`features/marquee.ts` + `layout.ts`; verified with real mouse input via CDP: Alice saw Bob's box in his colour at the right size, gone on release, no crash). Also: guest-join bug fixed (edition re-check), `tools/cdp.mjs` gained `key`/`click`, `tools/e2e-marquee.mjs`. Git repo initialised (`main`, LF line endings via `.gitattributes`); CI builds installers only on `v*` tags / manual runs and drafts a GitHub Release.

Append one entry per work session (newest first). Keep it short: what changed, what's next, gotchas.

### 2026-11-18 · Implementation session 2 (Claude Opus 5.5)
**Summary:** the whole feature list is built (owner decisions D14–D16 plus D12–D19). Live-verified in two editor tabs: drift repair, row locks, structure notices, follow mode, F5 warning and P2P hosting. Layout/image features and the real extension transport await owner testing (§7 checklist). 67 tests, lint and typecheck clean; `dist/` has the extension zip, the .c3addon, the Windows host exe and the npm package.
- ✅ ESLint (`npm run lint`, in CI), all findings fixed.
- ✅ D18 P2P browser hosting (live-verified between two tabs). ✅ D19 crash guard: found that an unhandled rejection from our code (clipboard write without focus) made Construct show its crash dialog; all timers/promises now go through `every()`/`quiet()`, and `guard.js` runs at document_start.
- ✅ Follow mode and the F5 preview hook verified live.
- ✅ Instance property sync (best effort, ID discovery): `features/props.ts`, wired into `layout.ts`.
- ✅ D17 late join for layouts (digest + host snapshot + reconcile) and images (fresh-join replay). New op `inst.snapshot`, presence `layoutDigest`.
- 🐞 Fixed: dialogs opened from a row's "Add action" link had no anchor (Construct doesn't select the row), so nothing was locked. Now uses the last pressed row.
- ✅ Owner decisions D14 (block rows others are editing), D15 (Windows exe host), D16 (MIT). Implemented all three, plus room persistence/identity (fixes the host-restart "baseSeq from the future" bug) and the drag-conflict hint. `docs/USER-GUIDE.md` updated (exe, locks, saved rooms).
- ✅ `docs/USER-GUIDE.md`; `dist/npm/` host package (built by `tools/build.mjs`).
- ✅ Live re-check on the new build (loopback, r506.4): event sync with health gating, no false "turned off" banners, structure notice end to end.
- 🐞 Fixed: an `ev.sheetReplace` of an **empty** sheet pasted `items: []`, which throws inside Construct ("array is empty"). Empty pastes are now skipped (✅ re-verified live: empty host sheet repaired Bob's copy with no error).
- ✅ Smooth remote cursors (`Smoother`, overlays redraw per frame).
- ✅ Image locks: "Notify me when free" banner/button (`images.ts`).
- ✅ Per-feature disable on selector/self-test failures (`extension/src/main/health.ts`, wired into eventsheet/layout/images/index).
- ✅ Layout instance create/delete sync (written + unit-tested, not live-verified): `features/instances.ts`, `layout.ts` (poll via `instancesOn`, `applyCreate`, `retryPendingCreates`, `drawPendingDeletes`), `.cc-delmark` style, SDK typings for `ILayout`/`ILayer`/`CreateWorldInstance`. Decision D13.
- ✅ Automatic event-sheet drift detection + host auto-repair (D12). New `shared/src/digest.ts` (+ tests), `presence.sheetDigest`, `CollabClient.pendingEventOps`, `eventTree.ts:sheetDigestRows`, `eventsheet.ts:driftCheck`. Live-verified in loopback.
- ✅ "Resync this sheet" button in the Collab panel (UI hooks `activeSheet`/`onResyncSheet`). `sendSheetReplace` now restores the user's selection.
- ✅ Preview hook in `index.ts` (F5 / `SEL.previewControl`): flushes local edits, warns about queued remote ones.
- ✅ Structure notices: `features/structure.ts` (+ `extension/test/structure.test.ts`). Gotchas (verified r506.4): the project-bar tree nests as `ui-tree > ui-treeitem-children > ui-treeitem` with child containers as **siblings** of their item (not descendants); collapsed folders keep their items in the DOM; a new item sits in rename mode with name "." while `input.tree-edit-text` is focused.
- ✅ CI workflow `.github/workflows/ci.yml` (Node 22: `npm ci`, typecheck, test, build, upload the `.c3addon` + extension zip). Removed the broken `npm run dev` script (`tools/dev.mjs` never existed).
- Gotcha: comment clipboard items use `eventType: "comment"`, not `type`. A malformed paste makes Construct show a modal "cannot be pasted" error.

### 2026-11-18 · Implementation session 1 (Claude Opus 5.5)
**Summary:** everything is scaffolded and built. Presence, event-sheet sync and layout cursors are live-verified between two editor tabs (loopback). The extension transport, addon bridge, layout instance sync and image locks are written but unverified (blocked by the sandboxed test browser). Start with "Next session" in §7.
- Toolchain: Node v26 at `C:\Program Files\nodejs` (in Git Bash: `export PATH="/c/Program Files/nodejs:$PATH"`). npm workspaces; `npm install` done.
- ✅ `shared/src/protocol.ts`: all message and op types, `parseClientMsg` validator.
- ✅ `shared/src/eventOT.ts`: tree-path OT (`transformPath`, `transformEventOp`, `transformList`, `transformRemoteAgainstPending`). Convergence tests in `shared/test/eventOT.test.ts`. Gotcha: split deletes must be emitted highest-index-first.
- ✅ `shared/src/room.ts`: `RoomCore` (hello rules: guests rejected, same-tier, max 5, secret, same core version; colours; host role; presence fan-out; server-side OT; locks with TTL; blobs; replay on reconnect).
- ✅ `server/src/server.ts` + `cli.ts`: `host` mode (RoomCore over WebSocket `/ws` **and** HTTP+SSE bridge `/bridge/open|<id>/events|<id>/send`), `bridge` mode (localhost HTTP+SSE → upstream WS = companion app), `/health`, static `--serve /prefix/=dir` (for C3 Developer Mode addon files). CORS + `Access-Control-Allow-Private-Network`. Integration test `server/test/server.test.ts` (ws + sse + bridged clients in one room).
- Run tests: `npx vitest run` (27 passing).
- ✅ (written, typecheck clean, **not yet live-verified**) extension core `extension/src/main/`:
  - `selectors.ts` (the selector registry), `dom.ts`, `editor.ts` (tier/release/tabs/active doc)
  - `transport.ts` (Extension postMessage + HTTP/SSE), `client.ts` (session, presence, ot.js-style outstanding/buffer OT)
  - `ui/` (theme sampler, styles, collaborator strip + panel, toasts, banners, project-bar/tab dots)
  - `features/eventTree.ts` (DOM → tree, LCS tree diff), `features/eventsheet.ts` (capture via synthetic copy, apply via select+paste/cut/delete recipes, selection/cursor/typing presence, overlays)
  - `features/layout.ts` (status-bar layout↔screen mapping, cursors, selection quads, SDK transform sync)
  - `features/images.ts` (image locks + SDK animation serialise/apply; editor detection verified, S9)
  - `sdk.ts`, `index.ts` (boot, follow mode, idle, doc presence)
- ✅ Extension shell: `extension/src/content.ts` (ISOLATED bridge), `sw.ts` (WebSocket per tab, 20 s ping), `popup.ts` + `static/popup.html`, `static/manifest.json` (MV3, MAIN-world content script). Offscreen document dropped: the SW holds the socket (Chrome ≥116).
- ✅ Addon `addon/` (plain JS, SDK v2): single-global `ConstructCollab_Bridge`. Publishes `globalThis.__constructCollabSDK = { project }`. No DOM access.
- ✅ `tools/build.mjs`: esbuild bundles → `server/dist/cli.js`, `extension/dist/*`; PNG icons generated; packages `dist/construct-collab-bridge.c3addon` and `dist/construct-collab-extension.zip`. `npm run build`; `npx tsc -p tsconfig.json --noEmit` is clean.
- ✅ **LIVE-VERIFIED in two editor tabs (Alice host / Bob client, loopback mode), r506.4:**
  - Presence: collaborator strip (avatars + "Live · 2"), project-bar dots (filled = active doc, hollow = background tab), remote event-sheet cursor with name tag, remote row-selection highlight.
  - Event sync both ways: block + sub-event + comment insert; delete; comment + global variable insert in one op; and on the apply side: insert at index 0 (paste-after + cut/paste swap), nested insert `[1,1]`, replace. Drift repair via `events.sendSheetReplace(sheet)` (host) brought a diverged sheet back in line.
  - Gotchas fixed:
    - Construct keeps hidden `dialog[open]` elements, and in background tabs the close fade can stall at opacity 0. "Is a dialog open?" therefore uses `isShown()` (size + display + visibility + opacity).
    - Construct finishes rendering pasted rows a moment later, which caused echo ops. Row signatures now skip UI-only parts ("Add action", expanders), and there's a 600 ms quiet window after applying (**known risk**: a genuine local edit inside that window isn't shared until drift repair).
    - Selecting a parent marks its children `[selected]`; we report only the parent.
- **How to test in a sandboxed browser** (the Claude browser pane blocks editor→localhost): see "Dev loop" in §6.
- Verified live during this session (r506.4): event clipboard JSON for `variable`, `group` (with `children`), `comment`, nested `block.children` all paste fine. **Paste inserts after the selected row as a sibling**; Escape deselects; paste with no selection appends at the sheet end; synthetic `cut` works (its JSON includes `sid` for variables). Event DOM is a real tree (`.eventChildrenWrap > .eventChildrenContainer`). `#userAccountName` / `#userLicenseType` give the tier. Main tabs have `title="Layout: X\n…"`.

### 2026-11-17 · Research session (Claude Opus 5.5)
- Created the docs (`RESEARCH.md`, `ARCHITECTURE.md`, `UI-SPEC.md`, this file). No code yet.
- Verified live in C3 r506.4:
  - addon scripts run in the main window
  - the full SDK method list
  - the CSP network matrix
  - event sheet DOM + dialog IDs
  - synthetic copy/paste/delete/select of events working without a user gesture
  - layout status bar DOM
  - project bar and tab DOM
- Gotchas:
  - The guest session caps a project at 25 events.
  - Synthetic `dblclick` on the layout canvas did nothing (real input works). Layout automation needs spike S7.
  - Construct.net docs sit behind Cloudflare and rate-limit fast fetching. The SDK repo on GitHub is easier to read.
  - Real `Ctrl+C` via automation doesn't trigger the native copy command; use synthetic `ClipboardEvent`s.
- **Next:** Phase 0 spikes S1, S3, S5 (most critical) + monorepo scaffold.
