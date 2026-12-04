# Construct Collab

Work on one **Construct 3** project with up to 5 people at the same time, in the spirit of Roblox Studio's Team Create. Everyone gets a colour, a live cursor and presence dots. Changes to event sheets, layouts and object settings show up on everyone's screen as they're made.

Construct Collab is a small desktop app. It opens the Construct 3 editor in its own window with collaboration built in, and hosts or joins rooms with one click. It also installs its Construct addon for you.

> **Unofficial.** This is a third-party tool, not made by or affiliated with Scirra. It's an early version, so keep backups of your project (or use Git) while you work.

## Download
**[Latest release →](../../releases/latest)**

- **Windows 10/11:** download `Construct Collab_<version>_x64-setup.exe` and run it (no admin rights needed).
  - It isn't code-signed yet, so Windows SmartScreen may warn. Click **More info → Run anyway**.
- **macOS:** coming later. The code supports it, but it hasn't been tested on a Mac yet.

Then follow the **[user guide](docs/USER-GUIDE.md)**.

## Getting started
1. **Everyone installs the app** and opens it. Pick the name and colour your teammates will see.
2. **Sign in to Construct** in the app's Construct window, the same as on the website.
   - Everyone in a room needs the **same account tier**: all free, or all paid.
3. **Install the addon.** The first time Construct opens, it asks to install the **Construct Collab** addon: click **Install**, then **Restart now**.
   - Once per project, add the object: right-click a layout → **Insert new object → Construct Collab**, then save.
4. **One person hosts:** **Host a room** → name and password → **Start hosting**. Then they open the project.
5. **Everyone else joins:** **Join a room** → paste the host's **invite code** (or address) and the password.
   - Joiners are offered the host's project to **Download & open**.

### Connecting
- **Invite code** (`CC-XXXX-XXXX-XXXX-XXXX`): works over the internet with no setup. The two computers connect directly (WebRTC).
- **Manual codes:** for when a strict network blocks the invite code. You swap the codes by hand.
- **Address:** the same home or office network, or a free VPN like **Tailscale** or **Radmin VPN**.
  - The host can also open their router with **UPnP** (one button).
- **Rooms on your network:** listed in the Join tab, with no typing needed.

## What syncs
| Area | Live for everyone |
|---|---|
| **Presence** | Avatars, live cursors, coloured selections, and dots on the layouts and sheets people have open. **Follow** someone's view. |
| **Event sheets** | Every edit, as it's made, with "is typing…" previews. Rows someone is editing are locked in their colour. Scripts merge line by line. |
| **Layouts** | Moving, resizing, rotating, creating and deleting objects. Layers. Z order, hierarchy, meshes, lock and editor visibility. Tilemap painting. |
| **Object settings** | Properties, instance variables, behaviors, effects, families and containers. |
| **Images** | One person at a time edits an object's images. When they finish, everyone gets the new images and animations. |
| **Project** | Layouts, event sheets, object types, families, timelines, flowcharts, eases and 3D models, added, renamed or deleted by anyone. Folders in the Project Bar. Project, layout and layer settings. Project files up to 200 MB (sounds, music, scripts, fonts…). |
| **Preview** | Pressing Preview collects everyone's latest changes first. |
| **Closing** | When the host closes the project, it closes for everyone. |

### Not yet
- Folders inside a sprite's **Animations** editor don't sync.
- **Editor preferences** stay per person on purpose: grid, snapping, and which layers you hide or lock.
- **Untested:**
  - things that need a paid Construct plan (subfolders in the file folders, bundling third-party addons);
  - macOS.
- **Construct updates** can change the editor. Construct Collab is tested with **Construct 3 r506.4**. If something it relies on changes, that feature turns itself off with a red banner instead of misbehaving.

## Privacy
- **No accounts and no servers of ours.** The host's own computer runs the room, and collaborators connect to it directly.
- **Your Construct sign-in** happens on construct.net, as usual. Construct Collab doesn't read or store it.
- **Invite codes** use public Nostr relays only to let the two computers find each other:
  - the messages are encrypted with a key from the code, and tagged with a hash of it;
  - the relays don't store them;
  - your project never goes through them.
- **Room passwords** are recommended, especially when you open your router with UPnP.

## Building from source
You need Node.js 20+, Rust (stable) and, on Windows, the Visual Studio C++ build tools.

```bash
npm install
npm run app:dev          # build the TypeScript bundles, then run the app in dev mode
npm run app:build        # installer → app/src-tauri/target/release/bundle/nsis/
npm test && npm run typecheck && npm run lint
```

| Folder | What's in it |
|---|---|
| `app/` | The desktop app (Tauri v2). `src-tauri/` (Rust): windows, networking, the hosting socket server, project transfer. `web/`: the home window and the room host. |
| `core/` | The in-editor collaboration core (UI, presence, event/layout/settings/image sync). The app injects it into editor.construct.net. |
| `addon/` | A thin Construct 3 addon that gives the core the editor SDK. The app installs it. |
| `shared/` | The wire protocol, the room authority (`RoomCore`), event-path merging, digests. |
| `server/` | An optional headless host (`npx construct-collab host`) for an always-on machine. |
| `docs/` | [User guide](docs/USER-GUIDE.md), [architecture](docs/ARCHITECTURE.md), [research notes on Construct's editor](docs/RESEARCH.md), [UI spec](docs/UI-SPEC.md), and the [development log](docs/HANDOFF.md). |

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## License
MIT. See [LICENSE](LICENSE).

"Construct" and "Construct 3" are trademarks of Scirra Ltd. This project isn't endorsed by Scirra. Each collaborator needs their own Construct 3 account, and a licence for projects beyond the free limits.
