# Construct Collab

Live collaboration for the **Construct 3** editor, in the spirit of Roblox Studio Team Create:
- coloured collaborators with live cursors
- presence dots on layouts and event sheets
- real-time layout and event sheet sync with "is typing…" previews
- image-edit locks for sprites

It's **one small desktop app** for Windows and macOS (Tauri, ~10 MB). The app opens Construct in its own window with collaboration built in, hosts or joins rooms with one click, and installs its Construct addon for you. Users: see the [user guide](docs/USER-GUIDE.md).

> Status: **v0.4.7, in owner testing.** Verified in the Windows app with two copies side by side: hosting, joining, project sharing, presence, live event sync, drift repair, layout moves, selections, layer moves and deletes, object settings (instance variables, behaviors, effects, properties), tilemap painting, addon install, preview and the crash guard. Image sync is written but not yet tested on a real setup. macOS support is ready (v0.4.1) but hasn't been run on a Mac yet.

## Quick start (developers)

**0.4.7:** a full test pass on the release build. Fixed: families, and objects like Array, being mistaken for Project Bar folders (guests saw a "couldn't be applied" banner).

**0.4.6:** the gaps from the sync audit, fixed:
- custom eases and 3D models;
- folders in Scripts, Sounds and the other file folders;
- a file's own settings, and files up to 200 MB;
- the settings of objects like Array and Dictionary;
- the same object UIDs on every copy;
- third-party addons bundled with the host's project (paid plans);
- Project Bar menus in any editor language.

Animation folders inside a sprite still don't sync.

**0.4.5:** Project Bar folders sync: adding, renaming and deleting folders, and moving things between them.

**0.4.4:** everything that wasn't synced is now synced. That covers layouts, event sheets, timelines and flowcharts added, renamed or deleted by anyone; timeline and flowchart contents; and hierarchy, meshes, lock and editor visibility. Also: same-line script edits merge, room storage cleans itself up, and Ctrl+Z warns before undoing a collaborator's change.

**0.4.3:** when the host closes the project, everyone's closes. Project downloads are much faster: the file moves between the editor and the app directly, and you only download what changed since a version you already have. Big images no longer drop the connection.

**0.4.2:** families' behaviors, effects and instance variables sync, and so do their values. A settings change that can't be applied no longer holds up the others. Fixed an editor crash when event changes arrived very fast.

**0.4.1:** macOS support. The Mac app (universal, macOS 12+) looks like Safari to Construct, uses Cmd where Windows uses Ctrl, and keeps the room running at full speed while its window is hidden (macOS 14+).

**0.4.0:** join with an **invite code** (direct P2P over the internet, no setup), manual codes when that fails, **UPnP** router opening for the host, and **Rooms on your network** in the Join tab.

**0.3.13:** event sheet changes reach others in ~40 ms with no pause between quick edits; only one person at a time can edit an object's images (every image editor kind); **Sync entire project…** in the Collab panel.

**0.3.12:** layout changes reach others in ~10–30 ms (drags at the rate the mouse moves), plus a fix for an editor crash with new Sprite types.

**0.3.11:** new / renamed / deleted object types, families and containers sync live; Z elevation, 3D depth and rotation, origin, Z order and multi-selection edits too.

**0.3.10:** exact selection boxes, your selection is kept when others' changes arrive, and tilemaps sync while you paint.

**0.3.9:** fixes the editor's "expected HTML element" crash when a project opens with someone connected.

**0.3.8 owner-test build:** scripts (merged line by line), sub-layers and layer/layout effects sync live too.

**0.3.7:** project/layout/layer settings, layers, project files (sounds, music, icons…) and behavior/effect order and names sync live. Tilemap strokes arrive in about half a second, and selection boxes are exact.

**0.3.6:** round 4 fixes:
- settings changes reach everyone in big layouts;
- selection boxes line up on raised (Z elevation) objects;
- guests can't open other projects;
- no false "preview didn't start".

**0.3.5:** new objects now reach layouts that have no objects yet, and "Get update" no longer hangs after Construct asks about unsaved changes.

**0.3.4:** tilemap painting now syncs live (draw, erase, undo; two people can paint different parts of a map at once). Round 3 (live object settings, layer moves, remote deletes, behaviors/effects) verified live with two copies in 0.3.3 (see [the handoff](docs/HANDOFF.md)).

Needs Node 20+, Rust (stable) and, on Windows, the Visual Studio C++ build tools.
```bash
npm install
npm run app:dev          # build the TS bundles, then run the app in dev mode
npm run app:build        # installer → app/src-tauri/target/release/bundle/ (nsis on Windows, dmg on macOS)
npm test && npm run typecheck && npm run lint
```

| Part | Role |
|---|---|
| `app/` | The desktop app. `src-tauri/` (Rust): windows, the editor's network connection, the hosting socket server, saved rooms. `web/`: the home window (profile, host, join, status) and the in-window room host (`hub.ts`) |
| `core/` | The in-editor collab core (UI, presence, event/layout/image sync), injected into editor.construct.net by the app |
| `addon/` | Thin Construct 3 addon that hands the editor SDK (`IProject`) to the core, for layout and image sync. The app installs it |
| `shared/` | Protocol, the room authority (`RoomCore`), event-path OT, digests |
| `server/` | Optional headless host (`npx construct-collab host`) for an always-on machine; same protocol as the app |
| `docs/` | [USER-GUIDE](docs/USER-GUIDE.md) · [HANDOFF](docs/HANDOFF.md) · [RESEARCH](docs/RESEARCH.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [UI-SPEC](docs/UI-SPEC.md) |

MIT licensed (see [LICENSE](LICENSE)). Unofficial third-party tool, not affiliated with Scirra. Each collaborator needs their own Construct 3 licence for projects beyond the free limits.
