# Architecture — Construct Collab

> **Current shape (2026-11-18, HANDOFF D20, supersedes the notes below):** one **Tauri v2 desktop app**.
> ```
> ┌──────────── Construct Collab app (one per collaborator) ─────────────┐
> │ home window (app/web)            editor window (editor.construct.net) │
> │  profile · host/join · status     core.js injected at document start │
> │  hub.ts = RoomCore (if hosting)   (core/: UI, presence, sync, guard)  │
> │        ▲ host_* / Channel                ▲ net_* / Channel            │
> │ ───────┼──────────────── Rust (app/src-tauri) ───────┼──────────────── │
> │  WebSocket server :47800 (hosting)    WebSocket client (per editor)   │
> └────────┼───────────────────────────────────────────┼─────────────────┘
>          └──── LAN / Tailscale / Radmin ◄── other collaborators' apps ──┘
> ```
> The wire protocol (§ below) is unchanged; the Node host (`server/`) speaks it too. The core's code that was in `extension/src/main/` now lives in `core/src/`.

> **Implementation notes (2026-11-18):** hosting can also run in a browser tab (`extension/src/main/p2p.ts`, HANDOFF D18) with WebRTC data channels and hand-swapped codes. Late join and drift use digests in presence (D12 sheets, D17 layouts). Construct crash-dialogs on any page error, so the extension installs a guard at document_start (D19).

> **2026-11-18 update (implemented):** per decision D8 the collab core runs as the extension's MAIN-world content script (`extension/src/main/`), not inside the addon. The addon (`addon/`) only publishes `globalThis.__constructCollabSDK = { project }`. The service worker (not an offscreen document) holds the WebSocket. The diagram below still shows the original placement; read "C3 Addon … editor scripts = COLLAB CORE" as "extension MAIN-world script". Hosting is `construct-collab host` on one collaborator's PC (D9). The current status is in HANDOFF.md.
>
> Status: **design + partial implementation**. Read [RESEARCH.md](RESEARCH.md) first for the evidence behind each decision. Items marked 🧪 depend on an open spike.

## 1. Goals and non-goals

### Implemented settings replay (0.3.2)

| Operation | Capture and application |
|---|---|
| `props.set` | Trusted committed properties-bar edit; receiver selects the mapped instance in the Instances Bar, edits the addressed row, and restores the prior subject. |
| `type.ivars` | Definition list on dialog close, plus observed committed rename steps. Receiver reconciles through the variable dialogs and verifies the final table. Delete/add is not inferred to be a rename. |
| `inst.layer` | SDK polling detects a layer-name change; snapshot reconciliation also repairs layer-only drift. Receiver resolves the local dropdown option by name and confirms the SDK layer. |
| `inst.delete` | Mark first, queue a validated Instances Bar Delete attempt, then confirm SDK disappearance. An ignored or failed attempt keeps the visible marker. |
| `inst.tilemap` | Sender exports the painted tilemap through the Tilemap bar ("Save tilemap to ZIP file", caught in memory) once idle, diffs the TMX tiles against the last shared state and sends changed cells (`w`, `h`, `cells` or the whole `tiles`). Receiver exports its own copy, sets those cells by (x, y), loads it back ("Load tilemap from TMX file", hidden dialog, its own tileset image) and re-exports to confirm. Code: `features/tilemaps.ts`, `features/tilemapTmx.ts` (HANDOFF D37). |

Settings, layers and deletes use one FIFO queue: waiting operations retain order; failures pause behind Retry; arrivals during replay are retained. Preview follows the head of this queue across layouts and reports incomplete settings. Replacing a downloaded project suspends replay, cancels old work, cleans up owned dialogs, and clears the queue before rejoining.

**Verification (2026-11-19):** all rows above are verified live with two app copies, including behavior/effect add/remove and tilemap painting (draw, erase, undo, simultaneous strokes on different cells). Not yet tested: behavior/effect renames, effect reordering.


**Goals (v1)**
- Roblox Team Create-style **presence**: a colour per collaborator, live cursors, which layout or event sheet each person is in (project-bar and tab dots), and their selections.
- **Layout sync**: instance moves, resizes, rotations and property edits; create and delete.
- **Event sheet sync**: added, changed and deleted events, plus selection highlights, "is typing…" indicators and a live preview of the event being built.
- **Image locking**: one editor per object type's images at a time; everyone receives the updated frames and animations afterwards.
- **Join and resync**: a newcomer gets the current project; drift gets detected and repaired.
- Looks native, follows custom themes, and degrades gracefully when Construct updates.

**Non-goals (v1)**
- Live co-editing of pixels in the image editor (locks only).
- Real-time sync of every project-structure operation (fall back to checkpoint resync where automation isn't verified).
- Non-Chromium browsers (handled later through the companion app).
- Replacing Git. We recommend Git for history; we do real-time.

## 2. Component overview

```
┌─────────────────────────── Collaborator's browser (Chromium) ────────────────────────────┐
│ editor.construct.net (page, MAIN world)                                                   │
│ ┌──────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ C3 Addon "Construct Collab" (single-global plugin, bundled in project)                │ │
│ │  └─ editor scripts = COLLAB CORE                                                      │ │
│ │      ├─ SdkAdapter        (IProject: instances, animations, events-add)               │ │
│ │      ├─ DomAdapters       (projectBar, tabs, layoutView, eventSheet, dialogs, props)  │ │
│ │      ├─ SelectorRegistry  (all CSS selectors + startup self-tests per C3 release)     │ │
│ │      ├─ Capture           (observers + pollers → local Ops / Presence)                │ │
│ │      ├─ Apply             (remote Ops → SDK calls / clipboard pipeline)               │ │
│ │      ├─ SyncEngine        (op queue, echo suppression, path transform, UID map)       │ │
│ │      ├─ UI layer          (avatars, dots, cursors, highlights, bubbles, toasts)       │ │
│ │      └─ Transport iface   (ExtensionTransport | CompanionTransport | RtcTransport)    │ │
│ └───────────────▲──────────────────────────────────────────────────────────────────────┘ │
│                 │ window.postMessage (namespaced, origin-checked)                        │
│ ┌───────────────┴───────────────┐                                                        │
│ │ Extension content script      │  ISOLATED world                                        │
│ └───────────────▲───────────────┘                                                        │
│                 │ chrome.runtime Port                                                    │
│ ┌───────────────┴───────────────┐   ┌──────────────────────┐                             │
│ │ Extension service worker      │──▶│ Offscreen document   │── WebSocket (wss) ──┐       │
│ │ (identity, settings, routing) │   │ (holds the socket)   │                     │       │
│ └───────────────────────────────┘   └──────────────────────┘                     │       │
│   Popup UI: name, colour, server, room, invite link                              │       │
└──────────────────────────────────────────────────────────────────────────────────┼───────┘
                                                                                   ▼
                                                    ┌────────────────────────────────────────┐
                                                    │ RELAY SERVER (Node + TS + ws)          │
                                                    │  rooms · presence · op sequencing ·    │
                                                    │  path transform · locks (leases) ·     │
                                                    │  checkpoints (.c3p) · asset blobs      │
                                                    └────────────────────────────────────────┘
Optional later: COMPANION app on localhost (HTTP POST up + SSE down) replaces the extension.
```

### Why the core lives in the addon (not the extension)
- The addon is **bundled with the project**, so every collaborator runs the **same core version**. Version skew is the biggest risk for an op-based sync.
- Only addon code gets an `IProject` handle (RESEARCH §2).
- The core is transport-agnostic, so the same addon works with the extension, the companion app or WebRTC.
- The extension stays small and stable: socket, identity, settings.

### Why an extension at all
The editor CSP blocks WebSockets to our server from the page (verified, RESEARCH §4). Extension contexts aren't bound by it.

## 3. Repository layout (planned)

```
/package.json                 pnpm workspaces; scripts: build, dev, test, lint
/shared/                      protocol types, op schemas (zod), constants, colour palette
/addon/                       C3 plugin addon (SDK v2, TypeScript)
   addon.json, aces.json, lang/en-US.json, icon.svg
   src/plugin.ts type.ts instance.ts      (thin SDK entry points)
   src/core/…                             (collab core, bundled with esbuild into editor scripts)
   c3runtime/…                            (no-op runtime: the plugin does nothing in exported games)
   dist/ → construct-collab.c3addon
/extension/                   Chrome MV3: manifest.json, content.ts, sw.ts, offscreen.ts, popup/
/server/                      Node relay: src/index.ts, rooms/, ot/, locks/, storage/
/companion/                   (later) localhost bridge
/e2e/                         Playwright: 2+ browser contexts on editor.construct.net
/docs/                        this documentation
```
Tooling: TypeScript strict, esbuild, pnpm, vitest (unit), Playwright (e2e), zod (runtime schema validation of every message).

## 4. Identity, rooms, colours

- **User**: `{ userId (uuid, stored in the extension), displayName, color, avatar? }`.
- **Colour**: 12-hue palette in `shared/palette.ts` (e.g. `#E5484D #F76B15 #FFC53D #46A758 #12A594 #0090FF #3E63DD #8E4EC6 #D6409F #AD7F58 #978365 #5EB1EF`). The server assigns the first one not in use in the room; users can change it in the popup. Rendering adjusts lightness for contrast against the theme background (OKLCH).
- **Room** = one project session. `roomId` + invite secret are stored in the collab plugin's **project properties** (so the project "knows" its room). The host creates the room; invite link = `https://<server>/join/<roomId>#<secret>`, which the extension recognises.
- **Roles**: `host` (creator; provides checkpoints) and `editor`. A read-only `viewer` role comes later.

## 5. Sync tiers

| Tier | What | Mechanism | Latency |
|---|---|---|---|
| **T1 Presence** (ephemeral) | cursors, current document, selections, typing state, image-edit state | awareness-style last-value-wins per user; not persisted | 30–60 ms, cursor throttled to 20 Hz |
| **T2 Live ops** (ordered) | layout instance changes, event sheet edits, image updates, locks | server-sequenced op log (`seq`), clients apply in order, path transform for events | < 300 ms |
| **T3 Checkpoints** (durable) | full project snapshot (.c3p / folder JSON) | host uploads on save (🧪 S11); joiners load checkpoint + replay ops since; drift repair | seconds |

## 6. Event sheet sync

### 6.1 Addressing
Events have **no stable IDs** in the DOM or clipboard (verified). We address rows by **tree path** inside a sheet: `[i0, i1, …]` = index among siblings at each nesting level (root-level event 3 → `[2]`; its 2nd sub-event → `[2,1]`). Conditions and actions inside a block are addressed as `path + {cnd: k}` / `{act: k}`.

Paths are reconstructed from the flat DOM using `--nest-level` (RESEARCH §5).

### 6.2 Ops
```ts
type EventOp =
 | { k:'ev.insert',  sheet, path, items: C3ClipboardItem[] }     // items = clipboard JSON "events"
 | { k:'ev.delete',  sheet, path, count }
 | { k:'ev.replace', sheet, path, items: C3ClipboardItem[] }     // whole-row replace (edit)
 | { k:'ev.move',    sheet, from, to }                           // 🧪 S5 (else delete+insert)
 | { k:'ev.sheetReplace', sheet, items }                         // drift repair / fallback
```
`ev.replace` at row granularity keeps v1 simple. Any condition, action or parameter edit = replace that event block with its freshly copied JSON.

### 6.3 Server ordering and path transform
- Each op carries `baseSeq` (the last seq the client had applied for that sheet).
- The server transforms the incoming op's path against every op in `(baseSeq, head]` for the same sheet (classic tree-OT index shifting: an insert before or at an ancestor shifts the index; a delete of an ancestor turns the op into a no-op and reports a conflict), assigns `seq`, and broadcasts.
- Each client applies remote ops in seq order. Its own unacknowledged local ops get the same transform (standard OT client).
- **Soft row locks** cut conflicts: while a user has a row's edit dialog open, the server grants lease `evrow:<sheet>:<path>`. Others see the row tinted with the editor's colour, and (configurable) edits to it are blocked by intercepting dblclick/Delete in capture phase with a toast.

### 6.4 Capture (local → ops)
1. A `MutationObserver` on `.eventSheetRootView` (childList, subtree, attributes `selected`) is debounced to the next idle frame.
2. Keep a **row signature list** per open sheet: `hash(textContent of row + nest level)`. Diff the old and new lists to find inserted, deleted and changed rows (LCS diff).
3. For each changed or inserted row: save the user's current selection, **synthetically select** that row (`.conditionBlock` pointer sequence), **synthetic `copy`** → JSON, then restore the user's selection. All of this happens inside one task, so the user doesn't see it. 🧪 S5 confirms flicker-free behaviour.
4. Emit ops. Optionally read the toolbar undo button tooltip ("Undo …") as a hint about the action type.
5. **Echo suppression**: while applying remote ops, set `applying=true` and update signatures directly, so the observer doesn't re-emit them.

### 6.5 Apply (remote ops → editor)
- If the sheet is **open in a view**: select the anchor row (or the row before the insert point) → synthetic `paste` of `items` / synthetic `Delete`. Keep the user's selection and scroll position.
- If the sheet is **not open**: queue the ops. Apply them when the user opens the sheet (before it becomes interactive), and **flush every queue before Preview/Run** (the core hooks the preview button and F5, opens each pending sheet briefly, applies, then switches back). The project bar shows a small "pending" badge.
- Simple root-level appends could also use `IEventSheet.GetRoot().AddEventBlock()` + `AddCondition/AddAction` (works without opening the sheet). This is an optimisation, not a requirement.
- **Undo** 🧪 S5: remote pastes land in the local undo stack. v1 mitigation: intercept Ctrl+Z / Ctrl+Y and the toolbar buttons. If the top undo entry belongs to a remote op (tracked by our op ledger vs the tooltip text), show "This would undo Sam's change. Undo anyway?".

### 6.6 Typing indicators and previews (presence, not ops)
- When `dialog#pickACObjectDialog` opens: record mode (`condition` | `action`, from the title), the anchor row path (selected row / last dblclicked row), and the sheet. Presence: `typing = { sheet, anchor, mode, stage:'object' }`.
- `#pickActionConditionDialog`: stage `'ace'` + chosen object name (from the title "Add 'System' condition").
- `#parametersDialog`: stage `'params'` + ACE display name (title) + live param values (`input` events on `.expressionParameterControl`, throttled to 5 Hz).
- Dialog closed: clear `typing`; the actual change arrives as an op.
- Editing existing params (double-click a condition) → the same dialog with an existing row as anchor → mode `'edit'`.

## 7. Layout sync

### 7.1 Instance identity
- `globalId = "<creatorUserId>:<creatorLocalUid>"`.
- Each client keeps `UidMap: globalId ↔ localUid`. Instances that existed at the checkpoint map 1:1 (`globalId = "base:<uid>"`), because everyone loaded the same checkpoint.
- Recommend setting the project's **UID numbering → Random** (manual's advice) to cut collisions.
- The next checkpoint re-aligns everything (new base).

### 7.2 Capture
- **Fast path (dragging)**: pointerdown on `canvas.layoutView` + selection from the properties bar (UID) → poll that instance's `GetXY/GetAngle/GetWidth/GetHeight` every animation frame while the pointer is down; emit `inst.transform` at ≤ 20 Hz (others interpolate).
- **Slow path (everything else)**: every 250 ms, for the **active layout** only, iterate `GetAllInstances()` of the object types on it (names from the project bar, cached) and diff a compact record `{x,y,w,h,angle,opacity,zElev,layer}`. A UID set diff gives creates and deletes.
- **Property edits**: properties bar `change`/`input` events + `GetPropertyValue` reads.

### 7.3 Ops
```ts
| { k:'inst.transform', layout, gid, x?, y?, w?, h?, angle?, opacity?, z? }   // LWW per field
| { k:'inst.props',     layout, gid, props: Record<propId, value> }          // LWW per field
| { k:'inst.create',    layout, layer, gid, objectType, record, props }
| { k:'inst.delete',    layout, gid }                                        // 🧪 S7
```
Conflict policy: **last-writer-wins per field** by server seq. Plus soft **selection awareness**: if a remote user has the instance selected, show their coloured box and warn on simultaneous drag ("Ana is moving this").

### 7.4 Apply
- Transform and props: `project.GetInstanceByUID(localUid)` → `SetXY/SetSize/SetAngle/SetOpacity/SetPropertyValue`. Works whether or not the layout is open. 🧪 S10 (redraw, undo side effects).
- Create: `objectType.CreateWorldInstance(layer)` 🧪 (exact signature) → set the record → map the gid.
- Delete: 🧪 S7 (synthetic select + Delete in the layout view). Fallback: mark it "pending delete" and resolve at the next checkpoint.

## 8. Images (animations editor) — lock and sync

1. **Detect open** 🧪 S9: a MutationObserver on `<body>` for the animations editor dialog/elements; read the object type name from its caption.
2. **Acquire lease** `img:<objectTypeName>` from the server. If **denied** (someone else holds it), immediately close the editor (synthetic close/Escape) and show the toast "🔒 Sam is editing *Player*'s images".
3. **Pre-emption UX**: project-bar items for locked types show a coloured lock badge. Capture-phase listeners on the project bar and layout double-click show the toast *before* the editor opens where possible.
4. **On close**: serialise via SDK: `GetAnimations()` → per animation `{name, speed, loop, pingPong, repeatCount, repeatTo, frames:[{blobHash, duration, originX, originY, imagePoints[], collisionPoly[]}]}`. Upload the frame blobs (PNG, content-addressed by SHA-256) → op `img.replace {objectType, animations}` → release the lease.
5. **Apply remotely**: diff the animation and frame lists, then `AddAnimation/AddFrame/Delete`, `ReplaceBlobAndDecode(blob)`, `SetOriginX/Y`, image points, `ICollisionPoly.SetPoints`, durations and flags.
6. Same flow for single-image types (Tiled Background, 9-patch) via `GetImage()` / `EditImage`.
7. Lease timeouts: the heartbeat keeps the lease alive. On disconnect the server waits 30 s, then releases and notifies.

## 9. Presence (T1)

```ts
type Presence = {
  user: { id, name, color },
  doc?: { kind:'layout'|'eventsheet'|'other', name },        // active tab
  openDocs: { kind, name }[],                                 // all open tabs (tab dots)
  cursor?: { space:'layout', layout, x, y }                   // layout coords
         | { space:'eventsheet', sheet, path, fx, fy }        // row-relative (0..1)
         | null,
  selection?: { layout?: { layout, gids: string[] }, events?: { sheet, paths: Path[] } },
  typing?: { sheet, anchor: Path, mode:'condition'|'action'|'edit', stage:'object'|'ace'|'params',
             objectName?, aceName?, params?: string[] },
  editingImagesOf?: string,
  idle?: boolean
}
```
- **Layout cursors**: render only if the viewer has the same layout open. Layout coords → client coords via the view transform (🧪 S6, option A or B).
- **Event-sheet cursors**: rendered relative to the same row in the viewer's DOM (path → row element → rect × fx, fy), so they survive different scroll positions and font sizes.
- **Follow mode**: click an avatar → open their document, match their scroll/zoom, and keep following until the user interacts.

## 10. Robustness against Construct updates

- **SelectorRegistry** (`addon/src/core/dom/selectors.ts`): every selector, dialog ID, attribute and class lives in one file, keyed by feature, with notes on which C3 release it was verified on.
- **Self-test on load**: each feature declares probes (e.g. `eventSheet.rootView exists after opening a sheet`). If a probe fails, the feature is **disabled**, a non-blocking banner shows "Event sync unavailable on r5xx — update Construct Collab", and the failure is reported to the server (opt-in).
- **Capability flags** are exchanged in `hello`, so a room tolerates mixed capability (e.g. one user's event sync disabled → their edits are flagged and the others are told).
- **Safety**: never apply an op unless its target can be validated (row signature or instance existence matches the expected state). Otherwise request `resync` for that sheet or layout instead of guessing.
- **Version pinning**: the room records the C3 release (`r506.4`) and addon version. A mismatch warns on join.

## 11. Join and resync (T3)

1. The host saves → 🧪 S11 save interception tees the `.c3p` bytes (or the companion watches the project folder) → upload as checkpoint `cp:N`. The op log is compacted to ops after `cp:N`.
2. The joiner opens the invite → the extension downloads `cp:N` → 🧪 S12 the project opens automatically (synthetic file drop), or the user is asked to open the downloaded `.c3p` → the bundled addon boots → `hello{ checkpoint:N }` → the server streams ops after `cp:N` → apply → live.
3. **Drift detection**: every 10 s, clients with the same sheet open exchange a hash of the row signatures. On mismatch, one client (the host if present) sends a canonical `ev.sheetReplace` (select-all + copy JSON), and the others apply it (select-all + delete + paste) after a toast.
4. **Structural changes** (add/rename/delete layout, sheet or object type; families; project properties): v1 detects them through the project-bar DOM diff and broadcasts a **"Resync required"** notice. The host saves and the others reload the new checkpoint. 🧪 S8 can promote individual operations to live ops later.

## 12. Wire protocol (JSON over WebSocket; binary frames for blobs)

```ts
// client → server
hello        { proto:1, roomId, secret, user, c3Release, addonVersion, caps:string[], checkpoint?:number, lastSeq?:number }
presence     { patch: Partial<Presence> }                       // throttled
op.submit    { clientOpId, baseSeq, op }
lock.acquire { key, ttlMs } | lock.release { key }
blob.put     { hash, size, mime } + binary chunks              // images, checkpoints
cp.offer     { hash, size }                                     // host checkpoint
resync.req   { scope:'sheet'|'layout'|'project', name? }

// server → client
welcome      { you:{color,role}, members:Presence[], head:number, checkpoint, locks }
presence     { userId, patch } | leave { userId }
op           { seq, userId, clientOpId?, op }                   // broadcast incl. ack to sender
op.reject    { clientOpId, reason }                             // conflict / invalid
lock         { key, holder|null }                               // grants, releases, expiries
blob.get / cp.available / resync.do
```
- All messages are validated with zod schemas in `/shared`. Unknown `k` → ignored and logged (forward compatibility).
- Reconnect: resend `hello{lastSeq}` → the server replays the missing ops, or demands a checkpoint reload if they were compacted.

## 13. Security and privacy
- TLS only (`wss://`). The room secret lives only in the URL fragment and project property; the server stores a hash.
- The server is a dumb relay with authority over **order and locks only**. It never executes project content.
- Self-hostable (a Docker image). Optional end-to-end encryption of op payloads later (the room key derived from the secret).
- The page ↔ content-script bridge uses a namespaced `postMessage` channel, checks `event.source === window` and `origin === 'https://editor.construct.net'`, and accepts only known message types.
- The extension requests host permission for `https://editor.construct.net/*` only.

## 14. Performance budgets
- Presence cursor: ≤ 20 msgs/s per user, coalesced.
- Layout slow-path poll: ≤ 2 ms per tick for 2 000 instances (measure; adapt the interval).
- Event capture: debounce ≥ 150 ms after the last mutation; the copy round-trip per row is < 5 ms (measure in S5).
- Blob uploads are chunked at 64 KB, content-addressed, and de-duplicated.

## Connections (owner round 11, v0.4.0; HANDOFF D65–D67)
- **Address** (unchanged): the editor's room connection is a WebSocket owned by the app's native side (`net_connect`) to the host app's socket server (port 47800), whose frames go to `RoomCore` in the host's home window (`app/web/hub.ts`). Optional UPnP mapping of that port (`upnp_open`).
- **Direct** (`p2p:<invite code>` or `p2p:manual:<id>`): the native side hands the editor's frames to the guest's home window (`cc://p2p` events / `p2p_event` command). The home window holds an `RTCPeerConnection` + one ordered data channel to the host's home window (`app/web/p2pguest.ts` / `p2phost.ts`), where `Hub.attachPeer` treats it as one more connection (`p<n>` ids). Same room protocol; framing in `app/web/p2putil.ts`; the project file is streamed by the hub from `project_chunk`. Signalling: encrypted ephemeral Nostr events through public relays (`app/web/signal.ts`), or two codes swapped by hand.
- **Discovery** (LAN): UDP broadcast "CCDISCOVER1" on port 47801, answered by a hosting app (`lan_announce` / `lan_scan`).
