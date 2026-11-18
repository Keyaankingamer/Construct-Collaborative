# Construct Collab

Live collaboration for the **Construct 3** editor, in the spirit of Roblox Studio Team Create:
- coloured collaborators with live cursors
- presence dots on layouts and event sheets
- real-time layout and event sheet sync with "is typing…" previews
- image-edit locks for sprites

It's **one small desktop app** for Windows and macOS (Tauri, ~10 MB). The app opens Construct in its own window with collaboration built in, hosts or joins rooms with one click, and installs its Construct addon for you. Users: see the [user guide](docs/USER-GUIDE.md).

> Status: **v0.3, in owner testing** (round 1 feedback fixed: layout sync, project sharing, previews, smoother event sync). Verified in the Windows app with two copies side by side: hosting, joining, project sharing, presence, live event sync, drift repair, layout moves and selections, addon install, preview and the crash guard. Image sync and the macOS build are written but not yet tested on a real setup.

## Quick start (developers)

**0.3.2 owner-test build:** includes live settings/variable replay, ordered retries, settings-aware preview, named layer tracking/drift repair, and a validated Instances Bar delete attempt with marker fallback. Tags and adding a variable were verified live in the previous session; the expanded UI paths still need two-copy verification. Behavior/effect add/remove and tilemap painting remain open. See [the handoff](docs/HANDOFF.md) for the precise validation boundary.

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
