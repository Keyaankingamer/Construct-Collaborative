# Research Findings — Construct Collab

> Phase: **Research complete (2026-11-17)**. Tested against **Construct 3 r506.4** (stable) at `https://editor.construct.net`, Chromium-based browser, guest (unlicensed) session.
>
> Every finding is tagged with how sure we are:
> - ✅ **VERIFIED LIVE**: tested by running code inside the real editor.
> - 📘 **DOCUMENTED**: stated in the official Addon SDK docs or SDK repo.
> - 🧪 **ASSUMED / SPIKE NEEDED**: believed true but **not yet verified**. Each one has an entry in the Phase 0 spike checklist in [HANDOFF.md](HANDOFF.md).

---

## 1. TL;DR

1. **Construct has no built-in real-time collaboration.** The official manual recommends Git/SVN with the project saved as a folder. Everything here has to be built.
2. **Addon editor scripts run as ordinary JavaScript in the editor page (main window).** ✅ `globalThis.SDK` exists on the main `window`. So an addon can read and change the DOM, add UI, observe the editor, and call the SDK, all from inside the editor.
3. **The editor SDK is real but narrow.** It can read and write instance transforms and properties, create instances and object types, edit animations and frames (image blobs), and add (only add) events. It has **no change events, no selection API, no instance delete, no "list all object types", and no create layout or create event sheet**. ✅ (method list taken from live prototypes, see §3)
4. **The editor's CSP blocks almost all networking from inside the page.** ✅ An addon **cannot** open a WebSocket to our server. Allowed: `fetch`/`EventSource` to `http://localhost:*`, and WebRTC (not covered by CSP). Blocked: `ws://localhost`, `127.0.0.1`, and every non-Construct host.
   → Networking has to go through a **Chrome extension** (recommended), a **localhost companion app** (HTTP + SSE), or **WebRTC**.
5. **The event sheet is plain DOM, not a canvas.** ✅ Rows, selection state (`selected` attribute), nesting (`--nest-level`) and the Add condition/action dialogs can all be observed and drawn over.
6. **Breakthrough: the event clipboard is fully scriptable.** ✅
   - A **synthetic** `ClipboardEvent('paste')` with a JSON `DataTransfer` inserts events, with no user gesture and no OS clipboard involved.
   - A **synthetic** `ClipboardEvent('copy')` serialises the current selection to JSON.
   - A **synthetic** `Delete` keydown deletes the selection.
   - **Synthetic pointer events** on `.conditionBlock` / `.conditionDescCell` select rows.
   → Event sheets can be read and written with full fidelity (any event type, comments, groups…) by driving Construct's own copy, paste and delete code paths. Those code paths also handle validation and undo.
7. **The layout view is a single WebGL canvas** (`canvas.layoutView`). Overlays (remote cursors, selection boxes) must be DOM layered on top, positioned with a layout↔screen transform. The status bar text `Mouse: (x, y)` and `Zoom: N%` is DOM ✅, and `SDK.UI.ILayoutView.LayoutToClientDevice()` exists ✅.
8. **The project bar, tabs, properties bar and dialogs are DOM custom elements** (`ui-tree`, `ui-treeitem.layout`, `ui-treeitem.eventSheet`, `ui-tab`, `ui-propertygrid`, `dialog#parametersDialog`, …) ✅. That makes coloured presence dots, lock badges and "typing…" bubbles straightforward to add.
9. **Themes are CSS-only addons.** 📘 Core colours are *not* exposed as a stable set of CSS variables. ✅ Theme-compatible UI should (a) reuse Construct's own custom elements and classes so themes restyle it automatically, and (b) sample computed colours at runtime.

**Overall verdict:** every feature in the brief is achievable. The layout, cursor, tab, project-bar dot, typing indicator, image lock and event sync features rest on verified mechanisms. The remaining unknowns are listed as spikes (§9) and none of them would block the project.

---

## 2. What Construct addons can be

📘 Four addon types (Addon SDK manual home page):

| Type | What it is | Useful to us? |
|---|---|---|
| **Plugin** | New object type with ACEs. Has **editor scripts** (`plugin.js`, `type.js`, `instance.js`) **and** runtime scripts. Can be *single-global*. Can be **bundled into a project** (`SetCanBeBundled`). | **Yes. This is the host for the in-editor "collab core".** |
| Behavior | Adds behaviours to objects. | No |
| Effect | GLSL/WGSL shaders. | No |
| **Theme** | Extra CSS stylesheets for the editor. | Optional: we could ship a small theme-addon CSS, but plugins can inject CSS themselves. |

- SDK v1 is retired (r450+). **We use SDK v2.** 📘
- **Developer Mode** loads an unpacked addon from a local HTTP server, so we don't need to rebuild `.c3addon` for every change. 📘 (Guide: "Enabling/Using Developer Mode". There is also a "Safe mode" for recovering from broken addons.)
- TypeScript is supported, and the SDK samples ship `.ts` versions. 📘
- Addon editor scripts run in the **main editor window context**. ✅ `globalThis.SDK` was present on `window` and the editor's own globals are minified (`OEi`, `jue`, `Vtn`…). **Never depend on minified internal names: they change every release.**

### How the addon gets an `IProject`
The SDK gives addons a project handle only through their own objects:
- `SDK.ITypeBase` → `GetObjectType()` → `IObjectType.GetProject()`
- `SDK.IInstanceBase.GetProject()`
- `IDrawParams.GetLayoutView()` → `ILayoutView.GetProject()` (inside a world plugin's `Draw`)

So the collab plugin **must be added to the project** (a single-global "Collab" object, like adding the Keyboard object). When the project loads, our `ITypeBase` constructor runs and we get the `IProject`. 📘 + 🧪 (timing to be confirmed in spike S1)

This is good for the product anyway. The project then carries the collab config (room ID, server URL), and with bundling every collaborator automatically runs **the same core version**.

---

## 3. Editor SDK surface (complete, from live prototypes ✅)

Pulled from `Object.getOwnPropertyNames(SDK.X.prototype)` in r506.4:

| Interface | Methods (relevant ones **bold**) |
|---|---|
| `IProject` | GetName, GetRuntime, **GetSystemType**, GetSingleGlobalObjectType, **CreateObjectType**, CreateFamily, **GetObjectTypeByName**, GetFamilyByName, GetObjectClassByName, **GetObjectClassBySID**, **GetInstanceByUID**, AddOrReplaceProjectFile, GetProjectFileBySID, GetProjectFileByName, GetProjectFileByExportPath, ShowImportAudioDialog, EnsureFontLoaded, UndoPointChangeObjectInstancesProperty |
| `IObjectType` | GetImage, **EditImage**, **GetAnimations**, EditAnimations, **AddAnimation**, **CreateWorldInstance**, **GetAllInstances**, IsInContainer, GetContainer, CreateContainer, GetProject, GetName, Delete |
| `IObjectInstance` | GetProject, GetObjectType, **GetUID**, **GetPropertyValue**, GetTimelinePropertyValue, **SetPropertyValue** |
| `IWorldInstance` | GetBoundingBox, **GetQuad**, GetColor, GetOpacity, SetOpacity, **Get/SetX, Get/SetY, Get/SetXY**, SetXYZ, Get/SetZElevation, **Get/SetWidth, Get/SetHeight, SetSize**, Get/SetDepth, Get/SetOrigin(X/Y), **Get/SetAngle**, Quaternion/Euler 3D rotation, **GetLayer, GetLayout**, ApplyBlendMode, Sampling, material props, GetUID, Get/SetPropertyValue |
| `IAnimation` | GetName, GetObjectType, **GetFrames, AddFrame**, Get/SetSpeed, Looping, PingPong, RepeatCount, RepeatTo, **Delete** |
| `IAnimationFrame` | GetWidth/Height, **GetBlob, ReplaceBlobAndDecode**, Get/SetDuration, Get/SetOriginX/Y, **AddImagePoint, GetImagePoints, GetCollisionPoly**, **Delete** |
| `IImagePoint` | Get/SetName, Get/SetX, Get/SetY |
| `ICollisionPoly` | Reset, IsDefault, **GetPoints, SetPoints** |
| `ILayout` | GetName, GetProject, GetEventSheet, GetAllLayers |
| `ILayer` | GetName, GetLayout |
| `IEventSheet` | GetName, GetProject, GetRoot |
| `IEventParentRow` | **AddEventBlock** (only) |
| `IEventBlock` | **AddCondition, AddAction**, AddEventBlock |
| `IFamily` / `IContainer` | members get/set, delete |
| `IProjectFile` | GetName, GetPath, GetBlob, GetSID |
| `SDK.UI.ILayoutView` | GetProject, **GetZoomFactor**, GetViewMode, **LayoutToClientDevice(X/Y)**, SetDeviceTransform, SetDefaultTransform, Refresh, **GetLayout**, GetActiveLayer |
| `SDK.UI.Util` | ShowLongTextPropertyDialog, AddDragDropFileImportHandler |
| `IWorldInstanceBase` (our own plugin instances) | **Draw(iRenderer, iDrawParams)**, OnPlacedInLayout, OnPropertyChanged, … |

### Gaps that matter
| Missing | Consequence | Workaround |
|---|---|---|
| No change notifications for built-in objects | Can't subscribe to "instance moved" | **Poll** the active layout's instances (cheap diff), and observe the DOM (properties bar, tabs, event rows) |
| No selection API | Can't ask "what is selected?" | Properties bar DOM shows the selected object's name/UID ✅. Event selection = `[selected]` attributes ✅ |
| No instance delete | Can't apply a remote delete via SDK | 🧪 Synthetic selection + `Delete` in the layout view (spike S7); fallback = checkpoint resync |
| No list of all object types | Can't enumerate the project | Read names from the project bar DOM (`ui-treeitem.objectType`), then `GetObjectTypeByName` |
| No create/rename layout or event sheet | Structural changes can't go through the SDK | 🧪 Drive the project-bar context menus synthetically (spike S8); fallback = checkpoint resync |
| `IEventBlock` can only add | Can't edit, delete or move events | **Clipboard pipeline** (§5) ✅ |
| No event SIDs exposed | Events have no stable ID in DOM or clipboard JSON (verified: copied JSON has **no** `sid`) ✅ | Address events by **tree path** (`[3,0,2]`) with server-side path transformation (see ARCHITECTURE §6) |
| No way to choose a UID when creating | Remote-created instances get different UIDs on each client | Keep a per-session **UID map** (`globalId ↔ localUid`); checkpoints re-align (ARCHITECTURE §7) |

---

## 4. Networking constraints (CSP) ✅

The editor's `Content-Security-Policy` header (r506.4):

```
default-src 'self' blob: https://downloads.construct.net https://downloads.scirra.com;
connect-src 'self' blob: data: wss://signalling.construct.net wss://build.construct.net
            wss://minify.construct.net https://downloads.construct.net https://downloads.scirra.com
            http://localhost:* https://localhost:*;
frame-src 'self' https://account.construct.net ... ;
style-src 'self' blob: 'unsafe-inline' http://localhost:*;
img-src 'self' https://construct-static.com ... data: blob: http://localhost:*;
object-src 'none'; frame-ancestors 'none';
```

Live tests from inside the editor page:

| Attempt | Result |
|---|---|
| `new WebSocket('ws://localhost:47111')` | ❌ CSP violation (`connect-src`) |
| `new WebSocket('ws://127.0.0.1:…')` | ❌ CSP violation |
| `new WebSocket('wss://echo.websocket.org')` | ❌ CSP violation |
| `fetch('http://localhost:47111/x', {method:'POST'})` | ✅ allowed by CSP (failed only because nothing was listening) |
| `new EventSource('http://localhost:47111/events')` | ✅ allowed by CSP |
| `fetch('http://127.0.0.1:…')` | ❌ CSP violation (only the `localhost` hostname is listed) |
| `fetch('https://example.com')` | ❌ CSP violation |
| `RTCPeerConnection` + Google STUN, data channel | ✅ works and gathers ICE candidates (WebRTC isn't covered by CSP) |
| `wss://signalling.construct.net` | Allowed by CSP. This is Scirra's Multiplayer signalling server. **Not to be used without Scirra's permission.** |

**Chrome Local Network Access (LNA):** since Chrome 142 (Oct 2025), a public site making requests to `localhost` shows a **one-time permission prompt**, which the user must allow. The companion-app route therefore needs that prompt accepted once, and the companion has to answer CORS correctly. (Sources: developer.chrome.com/blog/local-network-access.)

### Transport options ranked
> 2026-11-18: superseded by **D20** (HANDOFF): the desktop app owns the socket and talks to the page over Tauri IPC. The ranking below is kept for history.
1. **Chrome extension (recommended for v1).** A content script relays `window.postMessage` ↔ `chrome.runtime` port. An **offscreen document** or service worker holds the WebSocket to our relay server. Extension contexts aren't bound by the page's CSP. Works in Chrome, Edge, Brave, Opera and Arc. Precedent: the **"Refined C3"** Chrome extension (by Armaldio) already modifies the C3 editor.
2. **Localhost companion app (fallback / v2).** A tiny desktop app (Node, Tauri or Go) listening on `http://localhost:<port>`. The page talks to it over `fetch` POST (up) and `EventSource` SSE (down). The app relays to the cloud over WebSocket. Needs the one-time LNA prompt. Also covers Firefox or Safari users, and could watch a saved project folder on disk.
3. **WebRTC P2P (experimental).** Data channels work from the page. Signalling still needs a channel: our extension or companion, a manual copy-paste of offers, or Scirra's signalling server (needs permission). Good for LAN or low-cost use; not v1.

---

## 5. Event sheet internals ✅

### DOM structure (r506.4)
```
ui-pane.eventSheetViewPane#eventSheetView<N>
  ui-body.eventSheetView[eventsheetview-pane]        ← focus target for key/clipboard events
    div.eventSheetRootView  (CSS vars: --conditions-column-size, …)
      div.eventNumber > span.eventNumberTextSpan            "1"
      div.conditionBlockWrap[evnestpadding] style="--nest-level: 0"
        div.conditionExpandIconWrap
          div.conditionBlock[selected]                       ← whole-event selection target
            div.conditionNameCell > ui-icon + span.conditionObjectNameSpan   "System"
            div.conditionDescCell[selected]                  ← single-condition selection target
              <event-parameter data-index="0" class="eventExpressionParameter">0</event-parameter> …
        div.conditionFiller[selected]
      div.actionBlockWrap[actnest1]
        div.actionBlock[selected] > div.addActionRow > span.addActionLink "Add action" + span.addOtherLink "Add..."
```
- Rows look like a **flat list** of siblings (number cell, condition wrap, action wrap). Nesting is the CSS var `--nest-level`.
- Selection shows up as `selected=""` attributes, so a MutationObserver can track it.
- 🧪 We still need to check whether long sheets are **virtualised** (only visible rows in the DOM). Spike S4. The guest licence caps a project at 25 events, so this needs a licensed account to test.

### Add condition/action flow (DOM dialogs)
| Step | Element | Readable data |
|---|---|---|
| 1. Pick object | `dialog#pickACObjectDialog` ("Add condition" / "Add action") | dialog title says whether it's a condition or an action; object list (`ui-iconviewitem`) |
| 2. Pick ACE | `dialog#pickActionConditionDialog` ("Add 'System' condition") | highlighted ACE (`ui-iconviewitem.highlightedACE`), description |
| 3. Parameters | `dialog#parametersDialog` ("Parameters for System: Is between angles") | parameter labels + live values in `div.expressionParameterControl` (contenteditable) |
| Done/Cancel | dialog closes, row appears | row DOM changes |

→ This is how we build **"Alex is adding a condition…"** and the **live preview** ("System ▸ Is between angles (0, 0, 45)"). The anchor row is whatever was selected or double-clicked when step 1 opened.

### Clipboard pipeline ✅ (the key enabler)
- **Copy format** (captured from a real copy):
  ```json
  {"is-c3-clipboard-data":true,"type":"events","items":[
    {"eventType":"block",
     "conditions":[{"id":"is-between-angles","objectClass":"System",
                    "parameters":{"angle":"0","first-angle":"0","second-angle":"45"}}],
     "actions":[]}]}
  ```
  Selecting a single condition gives `"type":"conditions","items":[{"id":"every-tick","objectClass":"System"}]`.
- Construct uses the **native `copy`/`paste` events** with `clipboardData.setData('text/plain', json)`. It does **not** use `navigator.clipboard`.
- **Synthetic paste works** ✅. We dispatched `new ClipboardEvent('paste', {clipboardData: dt})` on `.eventSheetView` with no user gesture, and it inserted a block event (`every-tick`) **and** a comment (`{"eventType":"comment","text":"…"}`). Construct called `preventDefault()`, so it handled the paste.
- **Synthetic copy works** ✅ once something is selected. It fills our own `DataTransfer` and **never touches the OS clipboard**.
- **Synthetic `Delete` keydown works** ✅. It removed the selected condition.
- **Synthetic selection works** ✅. `pointerdown/mousedown/pointerup/mouseup/click` on `.conditionBlock` selects the whole event; on `.conditionDescCell` it selects that condition.
- 🧪 Still to check: paste position rules (after the selected event? as a sub-event?), how to target "insert as sub-event", multi-select with ctrl, moving events, `Ctrl+A` select-all, groups/variables/functions/includes/scripts in JSON, and the **undo stack** (remote pastes become local undo entries; spike S5).
- Keyboard shortcuts sent through real input arrive as trusted `keydown`, but the native copy *command* only runs on real OS input. Programmatic routes must use synthetic `ClipboardEvent`s, not keystrokes.

---

## 6. Layout view internals

- ✅ One `canvas.layoutView.shared` inside `.layoutViewCanvasWrap` (WebGL). Nothing per-instance exists in the DOM.
- ✅ Status bar DOM: `span.layoutViewStatusMouse` = `Mouse: (291, 234)` (layout coordinates); also `Active layer: Layer 0` and `Zoom: 100%`.
- ✅ The properties bar (`#propertiesBar`, `ui-propertygrid`, `ui-proprow`, `ui-propname`, `ui-propvalue`) shows the selection: object type name, plugin, **UID**, position, size and so on.
- ✅ `SDK.UI.ILayoutView` has `LayoutToClientDevice`, `GetZoomFactor` and `GetLayout`. We get an `ILayoutView` from (a) `IDrawParams` inside our own world plugin's `Draw`, or (b) the drag-drop import callback.
- 🧪 **Layout↔screen transform for remote cursors** (spike S6). Two options:
  - **A (no project footprint):** combine local `mousemove` client coordinates with the status bar's layout coordinates and the zoom to work out the view offset. Recompute on scroll/zoom. Remote cursors and boxes are DOM overlays.
  - **B (exact):** put one tiny invisible instance of a world "CollabAnchor" plugin per layout. Its `Draw` gets the live `ILayoutView` every frame, and it can even draw cursors and selection boxes **inside** the WebGL canvas. Downside: it adds an instance to the user's project and may be culled when off-screen.
- 🧪 Synthetic pointer events on the canvas (select or delete an instance programmatically). Our synthetic `dblclick` on the canvas did **nothing**, while real input worked. Construct probably listens for pointer events with capture or relies on trusted input. Spike S7.
- 🧪 Layout clipboard format (`"type":"world-instances"`?). Not captured yet because placing an instance through automation was unreliable. Spike S7.

---

## 7. Other editor DOM (✅ observed)

| Area | Selector(s) | Use |
|---|---|---|
| Project bar | `ui-pane#projectBar ui-tree ui-treeitem[role=treeitem]` with classes `project`, `layout`, `eventSheet`, `objectType`, `family`, `fileGroup`, `parentItem` | Presence dots, lock badges |
| Asset browser | `ui-pane#assetBrowserBar` (virtualised: `--scroller-height`) | — |
| Layers bar | `ui-pane#layersBar` | Optional layer presence |
| Document tabs | `ui-tabbar ui-tab` (text = "Layout 1", "Event sheet 1"…) | Active-document detection, tab dots |
| Main toolbar | `ui-toolbar`, `ui-toolbar-button` | Collaborator avatars strip |
| Dialogs | native `<dialog>` with ids (`pickACObjectDialog`, `pickActionConditionDialog`, `parametersDialog`, `createNewObjectTypeDialog`) | Typing indicators, intercepting |
| Context menus | `ui-menu > ui-menuitem > span.menu-item-text` | Structural automation (spike S8) |
| Notifications | balloon at top-right ("Added 'BinaryData'") | Reuse the look for our toasts |
| Image editor | custom elements `ui-animations-editor-*`, `ui-animation-editor-gutter` (seen in CSS) | Image-lock detection (spike S9) |

---

## 8. Theme compatibility

- 📘 Theme addons are **pure CSS** stylesheets, loaded after `theme/default/main.css`.
- ✅ ~760 CSS custom properties exist, but they're scattered and component-specific (`--window-caption-active-color`, `--default-layer-color`, `--gray0…32` only in the example browser…). There is **no** stable core palette like `--bg`/`--fg`.
- **Strategy:**
  1. Build our panels from Construct's own elements and classes (`ui-pane`, `ui-caption`, `ui-body`, `ui-tree`/`ui-treeitem`, `ui-toolbar-button`, `ui-menu`) so any theme that styles those styles us too.
  2. At startup, and when stylesheets change (MutationObserver on `<head>`), **sample computed colours** from reference elements (pane background, caption text, border, selected tree item) into our own `--cc-*` variables.
  3. Adjust each collaborator colour's lightness (OKLCH) for contrast against the sampled background.

---

## 9. Spikes still open (🧪)

| ID | Question | Why it matters |
|---|---|---|
| S1 | Does a single-global plugin's `ITypeBase` constructor run on project open, giving a usable `IProject`? Is there an "on project closed" signal? | Boot sequence of the core |
| S2 | Bundled addon: does opening a `.c3p` with our bundled addon auto-load it for a collaborator who never installed it? | Zero-install join |
| S3 | Extension ↔ page bridge: MV3 content script `postMessage` round-trip latency; offscreen document WebSocket lifetime | Transport |
| S4 | Is the event sheet DOM virtualised for long sheets? How do we scroll to and select an off-screen row? (needs licence) | Event sync on big projects |
| S5 | Paste position rules (after / sub-event / into group), select-all, move; **undo-stack effects of remote pastes**; Ctrl+Z interception | Event sync correctness and UX |
| S6 | Layout↔screen transform (option A vs B) | Remote cursors and selection boxes |
| S7 | Programmatic select or delete of layout instances; layout clipboard JSON format; synthetic paste into the layout | Instance delete/create |
| S8 | Programmatic add/rename/delete of layouts, sheets and object types via the project-bar context menus | Structural sync |
| S9 | Detecting that the animations/image editor opened (which object type) and closed; can we cancel or close it for a locked type? | Image locks |
| S10 | Do SDK setters (`SetXY` …) create undo entries? Do they redraw the layout immediately (`ILayoutView.Refresh`)? | Layout sync UX |
| S11 | Capturing project saves: wrap the File System Access API (`showSaveFilePicker`, `FileSystemWritableFileStream.write`) to tee `.c3p` / folder JSON | Checkpoints and join without a companion app |
| S12 | Opening a project programmatically for a joiner (synthetic file drop of a `.c3p`?) | One-click join |
| S13 | Instance variables and behaviour properties via `Get/SetPropertyValue` IDs | Complete instance sync |
| S14 | NW.js desktop build of C3: does an extension or companion work there? (likely companion only) | Platform coverage |

---

## 9b. Verified during implementation (2026-11-18, r506.4) ✅
- **Editor-script guidance (official):** "Do not access the DOM in editor scripts … In future editor addons are likely to be sandboxed." → D8: DOM work lives in the extension; the addon only bridges the SDK.
- **Event clipboard formats** that paste correctly: `block` (`conditions`, `actions`, `children`), `comment` (`text`), `group` (`title`, `description`, `disabled`, `isActiveOnStart`, `children`), `variable` (`name`, `type`, `initialValue`, `comment`, `isStatic`, `isConstant`). Copy/cut output of variables includes a `sid`.
- **Event DOM is a real tree** (not flat): children live in `.eventChildrenWrap > .eventChildrenContainer`. Rows: `event-variable`, `event-comment`, `.eventNumber` + (`.conditionBlockWrap` + `.actionBlockWrap` | `event-group`), then an optional `.eventChildrenWrap`; `.addGroupEventRow` is UI only. Selecting a parent marks its children `[selected]` too.
- **Paste placement:** a paste inserts **after the selected row, as a sibling**. With nothing selected (after `Escape`), it appends at the end of the sheet. Synthetic `cut` works. (S5 placement ✅; undo behaviour still open.)
- **Hidden dialogs:** Construct keeps `<dialog open>` elements around after closing them (e.g. `newProjectDialog`, `progressDialog`). Visibility = size + display + visibility + **opacity**. In background tabs the dialog fade animations stall (at opacity 0 or 1).
- **Account/tier:** `#userAccountName` ("Guest" or the user name) and `#userLicenseType` ("Free edition" for free). Paid-licence text unverified.
- **Document tabs:** `ui-tabbar.main-tabs ui-tab[title="Layout: <name>\nProject: …"]` or `"Event sheet: <name>…"`; `[active]` on the active one.
- **Layout pointer target:** `.layoutScrollContainer` (above the canvas). The status bar `.layoutViewStatusMouse` updates only on **real** input. **Synthetic `mousemove` on the layout view crashed Construct** ("Oops! Something went wrong", `TypeError … reading 'hEe'`). Never synthesise mouse input there.
- **S6 option A works:** with two mouse samples (client px ↔ status-bar layout coords) the map `client = o + layout·s` puts remote cursors at the right place (checked at 94% zoom).
- **Sandboxed browsers:** Claude's browser pane blocks all `editor.construct.net → localhost` requests (`ERR_BLOCKED_BY_CLIENT`), including fetch, img and dev addons. `window.open` there navigates the same tab. Workaround for testing: loopback mode (HANDOFF §6).
- **eval:** the editor CSP forbids `eval`. Load code via `blob:` script URLs (allowed by `default-src … blob:`).
- **Clicking a row's "Add action" link opens `#pickACObjectDialog` without selecting the row.** To know which event a dialog belongs to, remember the row the user pressed.
- **Escape (keydown dispatched on the dialog element) closes Construct's Add condition/action dialog.**
- **Our window-capture listeners run before Construct's handlers:** `preventDefault` + `stopImmediatePropagation` on trusted `pointerdown`/`mousedown`/`click`/`keydown` stops Construct from selecting or deleting event rows.
- **Any uncaught error or unhandled promise rejection on the page opens Construct's crash dialog** ("Oops! Something went wrong… unhandled rejection"), even when it comes from extension code. Construct listens with `addEventListener` (`window.onerror`/`onunhandledrejection` are null), so a capture listener registered earlier (document_start) can stop ours.
- **WebRTC works in the editor page** (not restricted by the CSP): two editor tabs connected over an `RTCDataChannel` with codes swapped by hand.
- **`navigator.clipboard.writeText` rejects when the document isn't focused** (NotAllowedError).
- **Built-in plugin property IDs are not discoverable:** `SDK.Plugins` is empty for built-ins, the properties bar (`ui-proprow`) carries only display names, and `IObjectInstance.GetPropertyValue(id)` is a thin wrapper over an internal lookup. 🧪 We guess IDs from labels (kebab-case).
- **`IProject` can't be obtained without an addon:** its constructor type-checks an internal project object that isn't reachable from page script.
- **Pasting an empty `items: []` throws** inside Construct (`Uncaught Error: array is empty` from `eventSheetView.js`). Never paste an empty list.
- **Item type key is `eventType`** (e.g. `{"eventType":"comment","text":"…"}`), not `type`. A malformed paste makes Construct show a modal "The copied events cannot be pasted … (expected string)" error, so never paste unvalidated JSON.
- **Project-bar tree shape:** `ui-tree > ui-treeitem` (project) then `ui-treeitem-children` containers that are **siblings** of their item, not descendants. Root folders ("Layouts", "Object types", "Families"…) are `ui-tree > ui-treeitem-children > ui-treeitem`. Folders have the class `parentItem`; an empty root folder (e.g. "Object types") doesn't. **Collapsed folders keep their items in the DOM** (hidden, `offsetParent === null`).
- **New project items:** "Add layout" asks (`dialog#confirmMultipleDialog`) whether to add an event sheet too. The new item then sits in rename mode: its name shows "." while `input.tree-edit-text` is focused, and Enter commits the default name ("Layout 2").
- **Synthetic `dblclick`** on a project-bar item's `.tree-item-name` opens that layout or sheet in a tab (follow mode relies on this). Synthetic `contextmenu` on a project-bar item opens its context menu (menu items: "Add layout", "Add subfolder", …).

## 9c. Construct inside the desktop app (2026-11-18, r506.4, Windows WebView2 157) ✅
- ✅ **The editor runs normally in a Tauri/WebView2 window** loading `https://editor.construct.net/` (start page, new project, event sheets, Preview). Service workers register as in Chrome.
- ✅ **Tauri IPC works from the editor page despite its CSP**, once the origin is granted in a capability (`remote.urls`). Commands, events and `Channel` streams all worked.
- ✅ **An initialization script runs before Construct's scripts**, so the crash guard (D19) wins: an error thrown from `cc://construct-collab/core.js` showed no crash dialog; a control error from other code opened `dialog#crashReportDialog` ("Oops! Something went wrong").
- ✅ **Installing an addon by drop:** dispatching synthetic `dragenter`/`dragover`/`drop` with a `DataTransfer` holding a `File` named `*.c3addon` on `document.body` opens `dialog#addonConfirmInstallDialog` ("Install Construct 3 addon", name/version/author, [Install] [Cancel]). After Install: `dialog#okDialog` "Addon install finished. Restart Construct to start using any new addons." After a reload the plugin's editor scripts run (`SDK.Plugins.ConstructCollab_Bridge` exists). Also verified in Chrome (browser pane). The drop is ignored while another modal (e.g. `#welcomeTourDialog` on a fresh profile) is opening.
- ✅ **Preview hangs on "Please wait, loading…" if the preview window can see `window.chrome.webview`** (WebView2's host bridge): Construct's runtime takes it to mean its own WebView2 desktop export and messages the host. Deleting `chrome.webview` in popup windows (it's a configurable own property) fixes it. The editor itself never references `chrome.webview` (searched its 103 scripts).
- ✅ **Preview opens with `window.open`** and talks to its opener; popups must be real child webviews sharing the opener's WebView2 environment (Tauri `on_new_window` + `window_features`).
- ✅ Blob downloads (`<a download>`) save to the user's Downloads folder; `showSaveFilePicker` / `showDirectoryPicker` exist (File System Access available for "save to folder").
- ✅ Remote event ops and drift repair apply correctly in a **background (unfocused) editor window** (synthetic paste doesn't need document focus). A paste failed only while Construct still believed a dialog was open (a `#crashReportDialog` closed with `dialog.close()` instead of its button leaves the editor's input state broken: always close Construct dialogs with their own buttons).
- ✅ **`IObjectType.GetAllInstances()` throws "unexpected type" for single-global object types** (3D camera, our Construct Collab bridge object). Anything that walks all object types must catch it per type.
- ✅ **Layout view scale: CSS px per layout unit = the zoom in the status bar** ("Zoom: 75%" → 0.75), independent of Windows display scaling (checked at 125 %). The "Mouse: (x, y)" readout lags the pointer slightly.
- ✅ **Pastes and Delete in the event sheet apply synchronously**: right after a synthetic paste the new rows are in the DOM, and the previously selected row's element still exists (selection moves to the pasted rows).
- ✅ **Project capture**: Menu → Project → Save as → **Download a copy** opens `dialog#inputDialog` (file name, empty = project name); OK makes a zip Blob via `URL.createObjectURL` and clicks an `<a download="<name>.c3p">`, both interceptable in page script (nothing saved if the click is swallowed).
- ✅ **Opening a project by drop**: a synthetic drop of a `.c3p` File on `document.body` opens it. With a project already open Construct *may* ask `dialog#confirmCheckDialog` "Open second project" [Close previous project] [Open both projects], or just open both; Menu → Project → **Close project** closes the active project **without asking to save**. Projects opened this way show "… - (no location)" in the project tree; tab tooltips say "Project: <name>" and "Project file: <file>.c3p". A project needing uninstalled addons shows `dialog#missingAddonsDialog` ("Plugin <Name> (<ID>) by <Author>", [Close]) and doesn't open.
- ✅ **Edit dialogs**: G = `dialog#editEventGroupDialog` ("Add group"/"Edit group"), V = `dialog#editEventVariableDialog` ("Add global variable"). Insert New Object = `dialog#createNewObjectTypeDialog` (search input, `ui-iconviewitem`s; clicking a scrolled-away item hits another). Guest sessions show "You have N events remaining" (25-event cap).
- ✅ **Layout view = native scroll container** (`.layoutScrollContainer`, overflow: scroll) whose content is (layout size + 2 × margin) × zoom; a layout point is on screen at `container edge + (margin + coord) × zoom − scroll` (checked: margin 1000, 75 % / 100 % zoom, 125 % Windows scaling).
- ✅ **SDK property access**: plugin properties by kebab-case label ("text", "font", "size", "enable-bbcode"). `layer`, instance variable names and behavior names → "invalid property id". `GetExternalSdkInstance()` is null for built-in plugins. No API for layer changes, behaviors, effects, instance variables or tilemap tiles.
- ✅ **Properties bar**: rows are `ui-proprow`; section headers are `ui-proprow.propertyGroup` with their title as plain text (not in `ui-propname`); sections seen: Object type properties (Name = `<input>` value, Global, Plugin), Common (Position, Size, Angle, Opacity, Sampling, Layer, Z index, UID, Tags), Instance variables, Behaviors, Effects, Container, Template, Properties (plugin). The font "Size" and the common "Size" share a label.
- ✅ **Editing rows**: select a group + Enter → `#editEventGroupDialog` "Edit group" (`#eventGroupNameInput`, `#eventGroupDescriptionInput`, `#eventGroupActiveCheck`); double-click a variable → `#editEventVariableDialog` "Edit global variable" (`#eventVarNameInput`, `#eventVarTypeSelect`, `#eventVarInitialInput`, `#eventVarDescInput`, `#eventVarStaticCheck`, `#eventVarConstantCheck`). Pasting a variable whose name exists renames it ("Score2"). Clipboard JSON: variable `{eventType:"variable", name, type, initialValue, comment, isStatic, isConstant}`, group `{eventType:"group", disabled, title, description, isActiveOnStart, children}`.
- ✅ Range selection with a synthetic shift-click works in the event sheet; one synthetic copy then yields all selected root rows.
- 🧪 Double-click / Enter on a comment didn't open an editor with CDP input; how inline comment editing looks in the DOM is unconfirmed.
- 🧪 While the editor loads, `#userAccountName`/`#userLicenseType` can briefly read as a non-guest account before settling on "Guest" (a guest hello sent early was accepted as signed in). Never trust the first reading: re-check later (the core rejoins when it changes).
- ✅ **Trusted input through CDP (`Input.dispatchMouseEvent`) on the layout view is safe**: a press-drag-release on empty layout space made a normal box selection, no crash. The crash rule applies to synthetic **DOM** events (`dispatchEvent`) only.
- ✅ The toolbar's **"Preview layout"** control is a `div[title="Preview layout"]` inside `ui-toolbar-split-button` (r506.4); a synthetic click on it starts a preview, as does a synthetic `F5` keydown replayed after the real one was blocked. Construct reuses an existing preview window.
- ✅ **Main menu:** `#mainMenuButton` (in `#mainMenuWrap`) opens `ui-menu.mainmenu` (Project, Guided tours, View, Account, Get addons, Asset Store, Settings, Help, About); clicking **Project** opens a second `ui-menu.mainmenu` (Save, Save as, Preview, Remote preview, Debug, Export, Close project, New, Open). Items are `ui-menuitem > span.menu-item-text`; no shortcuts are shown. Closed menus are **removed** from the DOM. Synthetic clicks work only with `clientX/clientY` set, and a menu item ignores a click that arrives right after it appears (~300 ms later works).
- ✅ Construct draws the layout box selection (marquee) inside the WebGL canvas; there is no DOM for it.
- 🧪 macOS (WKWebView): untested. Watch for the runtime treating Tauri's `window.webkit.messageHandlers` like its own macOS export wrapper (same failure as above), synthetic `ClipboardEvent` with `clipboardData`, and File System Access (not in Safari: Construct falls back to downloads).

## 10. Licensing and policy notes

- ✅ A guest or free session caps projects at **25 events** (shown as "You have 24 events remaining…"). Real projects therefore need **each collaborator to hold a Construct 3 licence** that covers the project. State this clearly in the product.
- Construct's own docs say real-time collaboration isn't supported "due to the extreme technical complexity". Our tool is an unofficial third-party add-on: say so in the UI and docs, and don't use Scirra infrastructure (e.g. the signalling server) without permission.
- Editor internals (DOM, classes, dialog IDs) **can change in any release**. Construct ships stable releases roughly monthly and betas roughly weekly. Every DOM dependency goes through a single **selector registry** with startup self-tests, so a feature turns itself off cleanly instead of corrupting a project. See ARCHITECTURE §10.

## 11. Prior art and references
- Construct manual, "Collaborating on projects": Git/SVN, the JSON project-folder format, and setting **UID numbering → Random**.
- **Refined C3** (Chrome Web Store, by Armaldio): a Chrome extension that tweaks the C3 editor. Proof that extension injection is viable and accepted by the community.
- **skymen**: "Construct 3 Editor Tools" addon (custom tools inside the editor) and the blog post "Making a level editor, but as an external tool" (on DOM injection and its drawbacks).
- Forum: "My new experiment is about how to create a chrome extension for Construct3 with Svelte".
- Roblox Studio Team Create: the UX reference (coloured selection boxes, collaborator list, per-script editing indicators).
- Official Addon SDK: https://github.com/Scirra/Construct-Addon-SDK, docs at https://www.construct.net/en/make-games/manuals/addon-sdk
- Chrome Local Network Access: https://developer.chrome.com/blog/local-network-access

## Round 3 continuation: verification boundary (2026-11-18)
- **Previously verified (r506.4):** Instances Bar selection updates the properties bar synchronously; Tags replay and adding a variable worked in two copies (previous session).
- **Assumed, not live-verified:** a synthetic Delete key targeted at the Instances Bar removes its selected layout instance. The new adapter validates UID/layout/type and selection first and checks SDK disappearance afterwards; an ignored key retains the existing red marker. No mouse event is dispatched to the layout view.
- **Unverified:** name-edit capture and final-table reconciliation for variable rename/edit/delete; layer changes; behaviors/effects add/remove; tilemap clipboard replacement. Pure logic/adapter tests are not evidence of Construct UI behavior.
- **This session's live-test blockers:** sandbox rejects localhost CDP with EACCES; desktop control failed to attach to the test app. No new Construct internals were verified live.

## Round 3 live verification (2026-11-19, r506.4, two app copies) ✅
Supersedes the "assumed / unverified" items of the section above.
- ✅ **Instance variables dialog** (`dialog#instanceVariablesDialog`, caption "`<Type>` instance variables"): footer `a.tableFooterContent` opens `dialog#editInstanceVariableDialog`; row context menu has **Add instance variable / Edit / Delete**. Delete has **no confirmation**. **On close Construct removes the dialog from the DOM and empties its table**: never read it after close (an empty read = "delete everything").
- ✅ Rename (Edit → new name), delete, add and per-instance values (properties bar "Instance variables" section) replay correctly in the other copy.
- ✅ **Layer** dropdown (`common` → `Layer`, option text = layer name) moves the instance; SDK `GetLayer().GetName()` confirms. Layer change shows in undo as "Change layers Z order".
- ✅ **Instances Bar** (`#instanceBar`) lists instances "Type - UID" + layer, **for the whole layout**; it populates a moment after opening (first replay must wait). Item context menu: Add subfolder / Timeline / Z Order / Mesh / Flash selection / Scroll selection into view / Lock layer… / **Delete** / Cut / Copy / Find all references… Its **Delete** deletes that instance with no confirmation.
- ✅ ⚠ **A synthetic Delete *key* goes to the pane Construct considers active, not the event target.** Dispatched at the Instances Bar after the Layers bar was last used, it opened "Delete layer … will also delete all the instances on it" (`dialog#confirmDialog`, buttons `.confirmButton` / `.cancelConfirmButton`). Use context-menu items for destructive replays.
- ✅ **Behaviors** `dialog#behaviorsDialog` ("`<Type>` behaviors") and **Effects** `dialog#effectsDialog` ("`<Type>` effects"): `ui-table`, header row `ui-table-row[toprow]` *outside* `.table-scroll-container` (columns icon/name/type), rows inside it, footer "Add new behavior/effect". Row menu: Add behavior / Rename / Delete / Find all references… / Help. Pickers `dialog#addBehaviorDialog` / `dialog#addEffectDialog` (modal): `input[type=search].search`, `ui-iconviewitem` > `.iconViewItemText` (display name, e.g. "8 Direction", "Depth stripe"), `button.addButton` / `button.cancelButton`. Adding the same effect twice names it `DepthStripe2`. Add and remove replay correctly in the other copy.
- ✅ **Layout clipboard** (synthetic `copy` on `.layoutScrollContainer`) works for the current layout selection, even when it was made through the Instances Bar. Format: `{"is-c3-clipboard-data":true,"type":"world-instances","items":[{type, properties, tags, instanceVariables, behaviors{name:{properties}}, effects{name:{isEnabled,parameters}}, world{x,y,width,height,originX,originY,color,z,angle}, instanceFolderItem, showing, locked}], "object-types":[{name, plugin-id, isGlobal, instanceVariables, behaviorTypes[{behaviorId,name}], effectTypes[{effectId,name}]}], "3d-models":[], "project-uid"}`. **Items carry no UID.**
- ✅ **A selected Tilemap copies nothing** (empty clipboard), with or without painted tiles: whole-tilemap clipboard sync is impossible in r506.4. The Tilemap bar route works instead: see "Tilemap bar and tilemap sync" below.
- 🧪 Once, a project-bar object type label showed "." while the SDK name stayed "Text" (cause unknown, not reproduced). Replays no longer reselect a type that's already showing, so they don't depend on that label.
- Test harness: `tools/cdp.mjs key` now knows Delete/Backspace/Tab. Trusted CDP clicks on the layout canvas (`clickxy`) are real input and safe; synthetic DOM mouse events there remain forbidden.

## Tilemap bar and tilemap sync (2026-11-19, r506.4, two app copies) ✅
- ✅ **Tilemap bar** `ui-pane#tilemapBar`. It shares a tab group with the Layers bar and is **only in the DOM while its tab is active**. Its tab and its caption (`.pane-caption-text`) read "Tilemap: `<Type>` UID `<n>`" for the selected tilemap, or just "Tilemap" otherwise. A full synthetic pointer + click sequence on the tab activates it; a bare `.click()` doesn't.
- ✅ **Toolbar** `ui-toolbar-button[title=…]`: "Draw tiles (2)", "Erase tiles (3)", … "Save tilemap to ZIP file", "Load tilemap from TMX file".
  - A bare `.click()` does nothing; a full synthetic pointer sequence works.
  - Straight after the bar is shown or switched to another tilemap, clicks are ignored for a moment (works ~100 ms later).
  - Showing the bar resets its tool to selection and forgets the chosen tile.
- ✅ **Save tilemap to ZIP file** downloads `<Type>_<uid>.zip` with no prompt: `URL.createObjectURL(blob)` + `<a download>.click()`, so it can be caught in memory.
  - It takes ~0.1–1.2 s: a worker zips it, and two `text/javascript` blobs are created first.
  - The ZIP is **ZIP64** even for tiny files (sizes/offsets 0xFFFFFFFF, real values in ZIP64 extra fields and the ZIP64 end record).
  - Contents: `<Type>_<uid>.tmx` (deflated) and `<Type>_<uid>.png` (stored, the tileset re-encoded).
- ✅ **TMX format:**
  - `<map orientation="orthogonal" width=W height=H tilewidth tileheight>`;
  - one `<tileset>` with `<image>`;
  - one `<layer>` with `<data encoding="csv">` holding W×H values: 0 = empty, otherwise tile index + 1 (Tiled gids).
  - W×H follows the instance size / tile size (a 1708×960 tilemap with 32 px tiles → 53×30).
- ✅ **Load tilemap from TMX file** opens `dialog#loadTilemapDialog`:
  - `button.mapButton` → hidden `<input type=file accept=".tmx">` (fills `.mapFilename`);
  - `select.layerDropdown`;
  - `button.tileGraphicsButton` → `<input accept="image/*">` (fills `.tileGraphicsFilename`, **required**: without it, Load shows "Missing image file. Construct can not load a tilemap with out a valid image file");
  - `button.tilesetButton` (optional), `button.loadButton`, `button.cancelButton`.
  - The inputs are opened with `HTMLInputElement.prototype.click`, so a patched `click` can hand them a `File` (`input.files = DataTransfer.files` + `change`).
  - Loading **replaces the tiles in place**: same UID, position, size and settings. The image given is the object's own (`IObjectType.GetImage().GetBlob()`), so the tileset is unchanged.
- ✅ `IWorldInstance.SetAngle` **throws "object not rotatable" for Tilemaps.**
- ✅ `IObjectType.CreateWorldInstance(layer)` returns the instance for Tilemaps (it is placed at 0,0).
- ✅ **The editor SDK has no way to list layouts.** `IProject` has no `GetLayouts`; `SDK.UI` only has `ILayoutView` (reached from `Draw`) and `Util`. An `ILayout` is reachable from an instance on it, or from a file-drop handler (see "Empty layouts" below): that is how empty layouts get objects (D39).
- ✅ Inserting a Tilemap (Insert New Object) opens the image editor for its tileset; double-clicking a tilemap on the layout opens it too.

## Empty layouts: reaching an ILayout without instances (2026-11-19, r506.4, two app copies) ✅
- ✅ **`SDK.UI.Util.AddDragDropFileImportHandler(handler, {isZipFormat, toLayoutView})`** registers a handler that Construct calls for files dropped on the editor, as `handler(name, file, opts)`. With `isZipFormat: true` only ZIP files reach it and the second argument is an `IZipFile`; with `false` only non-ZIP files reach it. A `toLayoutView: true` handler is called only while a layout view is active, and `opts` is `{layoutView, clientX, clientY, layoutX, layoutY}`. Handlers are tried in order until one resolves `true`. There is no way to remove one.
- ✅ **`opts.layoutView` is the active layout view, wherever the drop lands.** A synthetic `dragenter/dragover/drop` on `document.body` (no coordinates, or coordinates over the Project Bar) gave the open layout's `ILayoutView`. `GetLayout()` returned an empty layout's `ILayout`, and `CreateWorldInstance(layout.GetAllLayers()[0])` placed an object on it. No dialog, no crash, and no mouse event touches the layout view.
- ✅ A non-ZIP file that no handler claims is ignored silently. A `.c3p` is a ZIP, so an `isZipFormat: false` handler never sees project drops.
- ✅ **A synthetic layout `paste` only works after a real click on the layout view.** `ClipboardEvent('paste')` with `world-instances` JSON on `.layoutScrollContainer` (or the pane, body or document) did nothing in all of these cases: with the view's `.layoutViewCanvasWrap` focused, after a tab switch, and with the real mouse hovering it. After a real (CDP) click on empty layout space, the same paste created the instance at a position of Construct's choosing. Not usable without trusted input.
- Layout pane DOM: `ui-pane.layoutViewPane > ui-body[layoutview-pane] > {div.layoutScrollContainer, div.layoutViewCanvasWrap > canvas.layoutView, div.layoutViewTopToolbar (2D / 3D / View buttons), div.layoutViewStatus}`. The focused element after a click is `.layoutViewCanvasWrap` (tabindex -1).
- ✅ **A project dropped right after Construct closed one through its "unsaved changes" prompt was ignored.** The prompt is `dialog#confirmMultipleDialog` (Save & close / Don't save / Cancel). After it, no progress dialog appeared and the start page stayed. The same file dropped again opened normally. Construct asks that question whenever the open project has changed, and collaborators' synced edits count as changes. It doesn't ask for an unchanged project.

## Owner round 4 findings (2026-11-19, r506.4, two app copies)
- ✅ **The Instances Bar only renders the rows in view.** Its list `#instanceBar ui-tree` is the scroll container (row height ~26 px). With 151 instances, 11 `ui-treeitem`s existed. Rows for other instances appear about 8 ms after setting `scrollTop` (plus a `scroll` event); one animation frame is not always enough. Anything that finds an instance's row must scroll to it. This is why settings changes in a real project stayed "could not be applied".
- ✅ **The status bar's "Mouse: (x, y)" is always flat layout coordinates.** It's the same whichever layer is active, and it ignores that layer's parallax ("Parallax in editor" on or off) and its Z elevation.
- ✅ **"Zoom: N%" is rounded.** "75%" was 0.7463 real zoom: 600 screen px covered 804 layout px. Margins computed with the shown zoom came out at 994–995 instead of the layout's 1000 × 1000, and a margin estimate that kept samples from an earlier zoom level put boxes 40 px off. The overlay now measures the zoom from the mouse samples (`fitView`).
- ✅ **Perspective in the editor:** with Projection = Perspective (the default) and vanishing point 50 %, 50 %, an object whose total Z elevation (`IWorldInstance.GetTotalZElevation()` = own + layer) is z is drawn magnified about the centre of `.layoutViewCanvasWrap` by d / (d − z), where d = (canvas height in CSS px / zoom) / 2 / tan(22.5°), a 45° vertical field of view. Measured from screenshots: z 200 at 100 % zoom gave 1.192× (model 1.191), and z 800 at 50 % gave 1.479× (model 1.472). Construct's own selection box follows the projection. `GetQuad()` stays flat. 🧪 Untested: other vanishing points, Orthographic projection, a project "field of view" setting if one exists.
- ✅ **Layer properties aren't in the SDK.** `ILayer` only has `GetName` and `GetLayout`. Parallax, scale rate, Z elevation and "Parallax in editor" (default off) are only shown in the properties bar when the layer is selected in the Layers bar. `ILayoutView` (GetZoomFactor, LayoutToClientDevice(x, y), GetLayout, GetActiveLayer, Refresh, SetDeviceTransform) has nothing per layer.
- ✅ **Two open projects can have the same name** (e.g. two "New project"s). The document tab's title tells them apart by its "Project file:" line ("New project.c3p" vs "(none)"). Menu → Project → Close project closes the active project, so activate one of its tabs first.
- ✅ A second F5 while a preview window was open opened another window (`window.open` again) in this test. 🧪 Construct may reuse an open preview window instead (owner saw "the preview didn't start" although it had); the check now treats an open preview window as started and waits up to 12 s.

## Owner round 5 findings (2026-11-19, r506.4, two app copies)
- ✅ **Project file contents (.c3p, a ZIP; entry names use backslashes on Windows):**
  - `project.c3proj`: `properties.fov` (radians, π/4 = 45°), `zAxisScale`, top-level `viewportWidth` / `viewportHeight`;
  - `layouts\<name>.json`: `projection`, `vpX` / `vpY`, `layers[]` with `parallaxX/Y`, `scaleRate`, `zElevation` (sub-layers in `subLayers`);
  - `layouts\<name>.uistate.json`: `layers[].parallaxInEditor`.
- ✅ The project has a **Field of view** setting (Display, default 45°). The editor's perspective uses it.
- ✅ **"Parallax in editor"** (layer, Editor section, default off) shifts a layer by (1 − parallax) × (view centre − viewport size / 2). Checked within 0.4 px. **Scale rate** doesn't change editor drawing.
- ✅ Combined rows: layer "Parallax" (`50% x 50%`), layout "Vanishing point", project "Viewport size". Their X/Y child rows are collapsed (hidden) by default. Setting the combined input with input + change events applies.
- ✅ **Project / layout / layer subjects:**
  - Clicking the project root or a layout in the Project Bar shows its properties: first sections "About/Colors/Startup/Display/Advanced/Editor" and "Layout/Effects/Editor".
  - A layer in the Layers bar shows "Layer properties/Scroll & zoom/Appearance/Effects/Editor".
  - Selected tree items have the `selected` attribute.
  - **Clicking an already selected item doesn't re-show its properties; it starts an inline rename a moment later.** Clicking the tree's empty background deselects first.
- ✅ **Layers bar:**
  - `#layersBar` is only in the DOM while its tab is active (shared with the Tilemap bar).
  - Item menu: Insert layer above / Insert sub-layer / Insert layer below / Rename / Delete (only with 2+ layers) / Project-wide changes / Show/hide / Lock/unlock / Find all references… / Help.
  - A new layer starts in rename mode (`input.tree-edit-text`) with a default name ("Layer N"); Enter commits.
  - A synthetic pointer drag on items reorders them.
  - `ILayout.GetAllLayers()` lists layers bottom → top; the bar shows top → bottom.
- ✅ **Behaviors dialog:**
  - Rename edits the name cell in place (`input.table-edit-text` holds the old name; Enter commits). There's no prompt dialog.
  - Rows aren't HTML5-draggable, but real and synthetic pointer drags reorder them.
  - There's no "Move up" menu item.
- ✅ **Project files (SDK):**
  - `AddOrReplaceProjectFile(blob, path, kind)` takes kind general | sound | music | video | font | icon | script ("sounds", "file" → "invalid folder kind") and creates subfolders from the path.
  - `IProjectFile`: GetName / GetPath / GetProject / GetBlob / GetSID. Paths: `media/…` (sound, music and video alike), `fonts/…`, `icons/…`, `scripts/project/…`, general files with no prefix.
  - There's no listing or delete in the SDK.
  - Project Bar: each fileGroup folder item ("Scripts", "Sounds", "Music", "Videos", "Fonts", "Icons & screenshots", "Files") is followed by a sibling `ui-treeitem-children` with its files.
  - File item menu: Preview / Download / Duplicate / Rename / Delete / Cut / Copy / Paste / Copy path / Help. Delete asks "Delete from project" (`#confirmDialog`, `.confirmButton`).
- ✅ Construct has no keyboard shortcut for Save as → Download a copy. Ctrl+S saves to the project's own location and doesn't hand over the bytes.

## Owner round 6 findings (2026-11-19, r506.4, two app copies)
- ✅ **Scripts:**
  - Scripts folder menu: Add JavaScript / Add TypeScript / Add subfolder / Import scripts / … . A new script opens in a "File: <name>" tab with Construct's template text.
  - Paths are `scripts/project/<name>`, also for `AddOrReplaceProjectFile(blob, name, "script")`.
  - The code editor is **Monaco** (`.monaco-editor`, input via `native-edit-context`), bundled with no `window.monaco`.
  - Typing updates the project file blob immediately.
  - `AddOrReplaceProjectFile` refreshes an open editor and puts its cursor at the start. A synthetic pointerdown/mousedown/pointerup/mouseup at the old cursor's spot (`.cursors-layer .cursor` rect) puts it back.
- ✅ **Sub-layers:**
  - "Insert sub-layer" nests a new layer: the parent item is followed by a `ui-treeitem-children` holding it.
  - `GetAllLayers()` is flat, sub-layers before their parent.
  - Synthetic drag onto an item's middle nests; onto its top edge places above it as a sibling (un-nesting).
- ✅ **Layer and layout Effects:** the same `#effectsDialog`, captioned "<layer name> effects" / "<layout name> effects", opened from the properties bar's `ui-proprow.effects.addEditLink a`.
- ✅ **Free edition: 2 layers per layout.** "Insert layer" beyond that opens `dialog#freeEditionLimitDialog` (`button.okButton`). The layer menu has Delete only when it isn't the last top-level layer.
- ✅ Deleting a layer with instances asks "Delete layer: Deleting this layer will also delete all the instances on it" (`#confirmDialog`, `.confirmButton`). Afterwards `GetAllInstances()` still lists those instances with `GetLayer()` = the deleted layer (on both copies; likely kept for undo).
- ✅ **Projection:**
  - With a 25%, 75% vanishing point, the perspective centre is the canvas point at 25% / 75% of its size (box within ~0.3 px).
  - In **Orthographic**, objects at Z 0 are drawn flat (exact box), and objects above Z 0 aren't drawn in the editor at all.
- ✅ A properties-bar `<select>` changes with a real click (opens the list) + ArrowDown + Enter. A programmatic focus + ArrowDown doesn't.

## Window focus crash (2026-11-19, r506.4)
- ✅ **Construct's window `focus` handler crashes with "expected HTML element"** if, after a blur, the deepest `:hover` element is `<html>`. It walks the hovered element's `parentNode` chain and asserts each one is an HTML element, so starting from `<html>` it reaches `document`.
- ✅ That happens when a modal `<dialog>` and its `::backdrop` are `pointer-events: none`: the rest of the page is inert, so nothing but `<html>` is under the mouse. Reproduced by `showModal()` on a click-through dialog, then dispatching `blur` + `focus` on `window`.
- ✅ An invisible (`opacity: 0`) modal that still takes pointer events is safe: the mouse is over the dialog's contents (or nothing, over the backdrop).
- ✅ Synthetic `blur` on `window` closes open menus (Construct clears the active window), so don't send it while driving menus.

## Owner round 7 findings (2026-11-19, r506.4, two app copies)
- ✅ **Exact layout → screen:**
  - `SDK.UI.ILayoutView.LayoutToClientDevice(x, y)` returns canvas device px. Divided by `devicePixelRatio` plus the `canvas.layoutView` rect, it matched the drawn tilemap corner exactly.
  - `globalThis.app.R_()` is the active internal layout view (an instance of `globalThis._et`), and `new SDK.UI.ILayoutView(it)` wraps it like Construct does. `GetZoomFactor()` gave 0.9369 / 0.7674 while the status bar showed 94% / 77%.
  - In a 2D view the internal mapping is `zoom × (x − scroll) + …` and ignores Z: perspective is drawn but not in this mapping.
- ✅ **Layout selection:**
  - `app.R_().Cnt()` is the layout view's select tool: `Knt()` = anything selected, `Xrt()` = clear (the Ctrl+D "unselect" shortcut, `layoutView.js`).
  - The shortcut only reaches the *active* window, so a synthetic Ctrl+D did nothing.
  - After a real click on empty layout space, or `Xrt()`, the Properties bar **still shows the last object**. The Tilemap bar empties to "Tilemap" and the Instances Bar has nothing selected.
  - Ctrl+click on the selected Instances Bar item doesn't deselect.
- ✅ **Event sheet selection:**
  - Escape doesn't deselect rows.
  - A pointer press on `ui-body.eventSheetView` itself (any coordinates) deselects them, and makes the sheet Construct's active window.
  - A synthetic paste is only taken by the active window: after a click in the Project Bar, pasting into the sheet did nothing.
  - Pasted rows are selected synchronously for a local paste. In a replay the final selection lands ~5 ms after the paste.
- ✅ **Tilemap export:**
  - "Save tilemap to ZIP file" took ~1.15 s per export for a 53×30 map with a 352×224 tileset (other runs ~0.2 s).
  - Exporting while the user is mid-stroke doesn't interrupt painting (a 13-tile stroke landed in full).
- ✅ **Construct's window focus handler** walks `:hover`'s parents (see "Window focus crash").
- 🧪 Editor windows: `self.t.ns.F_.qPi()` lists them. **Calling arbitrary methods on them crashed the editor** (a probe), so don't.
- 📘 Built-in plugins aren't in `SDK.Plugins` (only addons are), so the Tilemap has no API for its tiles.

## Owner round 8 findings (2026-11-19, r506.4, two app copies)
- ✅ **Editor SDK (r506.4, from Construct's code):**
  - `IProject.CreateObjectType(pluginId, name)` (async), `CreateFamily(name, members)` (members must share a plugin: "wrong plugin"), `GetFamilyByName`, `GetObjectClassByName`.
  - `IObjectClass.Delete()`; `IFamily.GetMembers/SetMembers`.
  - `IObjectType.CreateContainer([every member, itself included])` (fewer than 2: "need at least 2 objects"), `IsInContainer` (null when not), `GetContainer`.
  - `IContainer.GetMembers/GetSelectMode/SetSelectMode` ("normal", "wrap") and `RemoveObjectType`.
  - `IWorldInstance.GetZ/SetZ` (`GetZElevation` is deprecated), `SetDepth` (2D objects: "cannot set depth of non-3D object"), `SetOrigin`, `GetQuaternion`, `SetRotationEuler`.
- ✅ **`SetQuaternion(x, y, z, w)` throws "t is not iterable"**; `SetQuaternion([x, y, z, w])` works.
- ✅ **`CreateWorldInstance` for a 3D Shape throws** "reading 'TM'" (allEditorPlugins.js) **after** creating the instance.
- ✅ `GetAnimations()` throws for types without animations (Text).
- ✅ **Internals:**
  - `SDK.IObjectType.mji(type).Gh().p.Jbe` is the plugin ID ("Text", "Sprite", "Shape3D"); `p.n2t` is the name.
  - `SDK.ILayer.mji(layer)` is the internal layer. Its instances, bottom → top, are an array of `window.Pv` (`FVs` in r506.4, from `Gfn()`).
  - `Flt(set)` / `Nlt(set)` move instances to the top / bottom; `app.Vlt(list, "topOfLayer")` notifies.
  - A layer re-sorts itself by Z elevation (an instance at Z 25 went back on top right after `Nlt`).
  - `app.R_().Cnt().selection()` yields the selected internal instances, and `new SDK.IWorldInstance(it)` wraps one.
- ✅ **A synthetic layout `copy` returns nothing** unless the layout view is Construct's active window (it worked in an earlier session after real layout clicks).
- ✅ **Project Bar:**
  - A family's item has class `family parentItem` (its members are listed under it, as `objectType` items).
  - Setting a tree item's inline name box from code and pressing Enter renamed an object type to ".". The Properties bar "Name" row works.
- 📘 **Manual, Layout View:** hierarchy, meshes, Z order bar (paid), wrap selection, lock, align, drag-drop images / SVG / 3D models.

## Owner round 9 findings (2026-11-21, r506.4, two app copies)
- ✅ **`IProject.CreateObjectType` registers the type before it resolves.** `GetObjectTypeByName` finds it while its default image is still loading. `CreateWorldInstance` in that window crashes the editor: first "object type has no animations" (Instances Bar), then "animation frame has no content" when the instance is drawn. Wait for the promise.
- ✅ **Construct keeps deleted instances in the internal layer array** (`window.Pv`, from a deleted object type). The same one can appear twice, and its UID can be reused by a new instance. Compare `SDK.IObjectInstance.mji(project.GetInstanceByUID(uid))` with the array entry.
- ✅ **Layout view events:** `layoutviewinstancesmoved / resized / rotated` (layoutView.js) are dispatched through `app.ewt` at the end of a gesture (pointer up). `objectinstanceaddchild / removechild / removefromparent` exist for the scene graph. Not used: reading the selected instances every frame is sooner.
- ✅ **Timing (same machine):** an op takes ~6 ms from the sender's `submit` to the receiver's handler; a synthetic CDP mouse drag delivers a move every ~32 ms.

## Owner round 10 findings (2026-11-21, r506.4, two app copies)
- ✅ **Image editor (S9):** one dialog, `dialog#animationsEditorDialog`, for every kind. Caption (`ui-dialog-caption`): "Animations Editor: <type>" (Sprite), "Image Editor: <type>" (9-patch), "Tiled Background Editor: <type>". Work areas are `ui-animation-editor-panel` (tools, main, frames, animations, properties) and `ui-palette`. Escape closes it. Double-clicking an object type in the Project Bar opens it.
- ✅ **Closing a project opened from a .c3p** can ask "The project '<name>' has unsaved changes" in `dialog#confirmMultipleDialog` with [Save & close] [Don't save] [Cancel] (the buttons appeared twice in the DOM).
- ✅ `IObjectType.CreateWorldInstance` for a new SDK-made Sprite gives a 0×0 instance (its default image loads later); `SetSize` fixes it.
- 🧪 **Event sheet paste timing:** pasted rows seem complete in the DOM when the paste returns (reading the tree straight after the last paste as the baseline gave matching sheets and no extra changes in the live tests); not checked row by row.

## Owner round 11 findings (2026-11-22, Windows, WebView2)
- ✅ **Public Nostr relays for signalling** (`tools/relayprobe.mjs`, ephemeral kind 25719): delivered by nos.lol (185 ms), relay.primal.net (432 ms), nostr.mom (175 ms), relay.snort.social (139 ms), offchain.pub (355 ms). relay.damus.io refused the connection from Node; relay.nostr.band timed out; nostr.wine needs an account. In the app, 5–6 relays connected.
- ✅ **WebRTC in the app's home window (WebView2):** data channels work between two app copies on one PC ("direct, same network"); raw throughput ~20 MB/s (2.6 MB in ~110 ms, 16–200 KB messages).
- ✅ **`bufferedamountlow` didn't fire reliably** on WebView2 data channels: waiting for it at a 1 MB high-water mark stalled into a 1 s fallback each time. Keep the buffer high (8 MB; Chrome closes a channel past 16 MB) and use a short fallback timer.
- ✅ **A hidden (title bar X) app window keeps running at full speed:** `document.visibilityState` stays "visible", and sync through it measured the same. Script `window.close()` destroys the webview instead.
- 🧪 Hole punching across two real NATs: not testable on one PC (STUN only, no TURN). Symmetric NATs (some mobile/corporate networks) will fail; the UI then suggests UPnP or a VPN.

## macOS findings (2026-11-22, from Construct r506.4's own scripts and wry 0.57.2's source; not run on a Mac yet)
- ✅ **Construct's OS check is the user agent:** `/mac\s+os\s+x/i` → "macOS" (a device with more than 2 touch points → iOS). On Mac/iOS, the "primary modifier" check reads `metaKey` instead of `ctrlKey` (add-to-selection clicks, shortcuts). Shortcut labels say "cmd".
- ✅ **Construct's browser check needs "Safari/" in the user agent** to detect "Safari", and "Version/x" for its version. An app's WKWebView user agent ends at "(KHTML, like Gecko)", so Construct would see an unknown browser on the WebKit engine. The app sends Safari's own user agent.
- ✅ **Construct's runtime wrapper detection is by export type**, not by what the page sees. The "macos-wkwebview" export alone uses `webkit.messageHandlers.C3Wrapper`. A preview's export type is preview, so Tauri's `webkit.messageHandlers.ipc` can't make previews hang. That differs from WebView2's `chrome.webview`, which the runtime checks for directly.
- ✅ **Delete works on every OS:** the editor maps a virtual "delete" key to a group of key codes, so the synthetic Delete (46) works everywhere.
- 📘 **wry (macOS): a popup made with `window_features` reuses the opener's WKWebViewConfiguration**, including its user content controller. It runs the opener's init scripts (our core.js), and its own init scripts and IPC handler are skipped. The core therefore exits when `window.opener` is set.
- 📘 **wry macOS-14-only options:**
  - `background_throttling(Disabled)` sets WKPreferences `inactiveSchedulingPolicy` = none.
  - `data_store_identifier` (WKWebsiteDataStore forIdentifier); older versions fall back to the default store.
  - Downloads go to the Downloads folder (numbered if the name exists).
- 🧪 WebRTC data channels in a macOS WKWebView are expected on 12+. The home window switches codes off if `RTCPeerConnection` is missing.
- 🧪 WebKit stack frames for an injected (user) script carry the `//# sourceURL` name or `user-script:<n>`. The crash guard accepts both.

## Families and pastes (2026-11-22, owner round 12, r506.4)
- ✅ **A family selected in the Project Bar** shows: "Family properties" (Name, Plugin), Common for one of its instances (with its UID), "Family instance variables" (the variables, then Add / edit), "Family behaviors" (each behavior as its own group, class `behaviorGroup`), "Family effects" (Blend mode, Add / edit), Template, the plugin's Properties, Editor. Family items are `ui-treeitem.family`.
- ✅ **A member's instance shows the family's settings as** "Inherited from 'Actors'" (variables) and "Sine [Actors]" (a family behavior), after its own Instance variables / Behaviors.
- ✅ **Family dialogs:** the same dialogs (`#instanceVariablesDialog`, `#behaviorsDialog`), captioned "Actors family instance variables" / "Actors family behaviors".
- ✅ **Pasting events finishes asynchronously:** the paste handler creates the row views, then `Promise.all(...).then(() => select(pasted))`. On a small sheet the pasted rows are selected about 1 ms later, not synchronously and not in a microtask. Removing those rows before then makes the select assert "cannot select detached view" (an editor crash). A second paste before the first finishes can be turned away.
- 🧪 Family effects' parameter groups are assumed to be named "Effect [Family]" in the instance view, like behaviors.

## Moving project files between the editor page and the app (2026-11-22, owner round 13)
- ✅ **The editor page's Tauri IPC runs through the postMessage fallback** (Construct's CSP blocks Tauri's custom protocol): measured ~106 ms per MB to the app and ~155 ms per MB back, plus base64. A 58 MB project took ~8 s up and ~13 s down.
- ✅ **fetch() from editor.construct.net to http://localhost works in the app's WebView2 (157)**, with CORS headers for the editor's origin: 32 MB downloaded in 125 ms and uploaded in 451 ms. A GET needed no preflight; a PUT made a normal CORS preflight. There was no Private Network Access header and no permission prompt. `localhost` resolved to ::1 here, so serve both ::1 and 127.0.0.1. (`fetch('http://127.0.0.1')` is blocked by the CSP, see §4.)
- ✅ **Native `Uint8Array.fromBase64` / `toBase64` exist in WebView2 157.** The per-character fallbacks cost ~70 ms (decode) and ~30 ms (encode) per MB.
- ✅ **Construct's "Download a copy" of an unchanged project differs only slightly:** a delta between two captures a minute apart was 15 KB of 58 MB.
- 🧪 WKWebView (macOS) may refuse http://localhost from an https page; the code falls back to IPC.

## Project items, timelines, flowcharts and instance internals (2026-11-23, owner round 14, r506.4)
- ✅ **The editor SDK has nothing for layouts, event sheets, timelines, flowcharts, hierarchy or meshes.** Its IProject only covers object types, families, files and instances by UID.
- ✅ **Project Bar context menus:** folders have Add <kind> / Add subfolder / Copy / Paste. Items have Open / Rename / Delete / Duplicate / Cut / Copy / Paste. "Add layout" asks whether to add an event sheet too (confirmMultipleDialog), then opens the inline name box.
- ✅ **Copy and paste of Project Bar items:**
  - A copy event on a selected layout, event sheet or flowchart returns Construct clipboard JSON synchronously, with types "layouts" (including instances and the object types and families they need), "event-sheets" and "flowcharts".
  - Timelines only copy through the menu's Copy, which calls `navigator.clipboard.writeText` (type "timelines").
  - Paste works as a paste event on the selected root folder, or the menu's Paste (`navigator.clipboard.readText`).
  - Pasting an existing name makes "<name> 2"; it never replaces.
- ✅ **Selection in the Project Bar** is the `selected` attribute on the item's `.tree-item-wrap`. The Timelines folder's "Eases" subfolder looks like an item; copying it gives type "transitions".
- ✅ **Deleting a layout removes events that refer to it** (a "Go to layout" action disappeared). Timelines and flowcharts presumably behave the same.
- ✅ **Every project item model has a serializer and a loader** (minified `zp` / `Fp` in r506.4).
  - Timeline: the loader replaces the tracks and fires "timelinesetfromjson"; the saved keys include the view fields playheadTime, scale and showing*.
  - Flowchart: the loader replaces the node list (`nodes`, `preset-nodes`, `sid`, `w`, `h`).
  - Models live in the internal project's root folders (objects with `items()`), reached from `SDK.IObjectType.mji(type)` and its project accessor.
- ✅ **An instance's saved form** has properties, tags, instanceVariables, behaviors, materialSurfaceType, `sceneGraphData` ({"parent-uid", uid, children:[{uid, flags}], flags, preview}), `instanceFolderItem` ({sid, expanded}), `mesh` ({cols, rows, points}), `showing`, `locked` and `world`.
  - Its loader applies each part through a sub-method.
  - Add-child, remove-child, lock and showing fire "objectinstanceaddchild", "objectinstanceremovechild", "objectinstancelockedchange" and "objectinstanceshowingchange".
  - Loading the scene graph data of both instances recreates the same internal link.
- ✅ **Free edition limits** apply to the unsigned test copies: one timeline. Going over shows #freeEditionLimitDialog, and the project can't be edited until it's back within the limits.

## Project Bar folders (2026-11-23, owner round 15, r506.4)
- ✅ **"Add subfolder" needs a paid plan.** The Free Edition shows #freeEditionLimitDialog ("Not available in the Free Edition").
- ✅ **Pasting {"is-c3-clipboard-data":true, type, items:[], folders:[{name, items:[], subfolders:[]}]} into a selected folder** creates the folder, even on the free tier. This works for the types "layouts" (with families: [] and "object-types": []), "event-sheets", "timelines" and "flowcharts". Object types and families refuse it ("Some items were not pasted").
- ✅ **Rename and Delete in a folder's context menu work.** Deleting an empty folder doesn't ask.
- ✅ **Dragging an item onto a folder in the Project Bar moves it into the folder**, both with real input and with a synthetic pointerdown / pointermove / pointerup sequence. Dragging onto the root folder moves it back.
- ✅ **DOM:**
  - A folder's contents follow it as a sibling ui-treeitem-children.
  - A folder with contents has the class parentItem; an empty folder doesn't.
  - Every folder (root folders except Families and Icons & screenshots, subfolders, and the Timelines' "Eases") shows the same sprite position for its icon; each item kind has its own.

## Audit gaps (2026-11-23, r506.4)
- ✅ **A failed assertion always shows Construct's crash dialog,** even when the caller catches the error: `window.assert` reports it before throwing. Internal methods whose checks are assertions (e.g. the single-global instance creator, "expected single global plugin type") must never be called speculatively. The Array-type creator checks with a plain Error ("wrong plugin type").
- ✅ **Custom eases** (Timelines → Eases): items of class "timeline" whose model saves {name, linear, purpose, transitionKeyframes}. The loader replaces the keyframes in place. Copy gives type "transitions"; paste them into the Eases folder.
- ✅ **3D models:**
  - `AddOrReplaceProjectFile` refuses them ("invalid folder kind"), and `GetProjectFileByName` doesn't list them.
  - The folder's Import is a submenu: From folder / From file, the latter through a hidden file input.
  - Project Bar Copy of a model gives "models3d" JSON with the whole model (meshes, vertices…).
  - Model items have the class model3d.
- ✅ **Root folders, in order:** Layouts, Event sheets, Scripts (fileGroup), Object types, Families, Timelines, Flowcharts, 3D models (model3d), Sounds, Music, Videos, Fonts, Icons & screenshots, Files (fileGroup). Project file items have no class.
- ✅ **Objects with no layout instances** (Array…):
  - The editor's Insert dialog makes the one instance; `IProject.CreateObjectType` doesn't, and `IObjectType.GetAllInstances` throws ("unexpected type").
  - The instance is in the internal type's instance set; `new SDK.IObjectInstance(internal)` wraps it.
  - Its properties appear when the type is selected; with no instance there are none.
- ✅ **The internal instance UID setter** (found via the loader's `hasOwnProperty("uid")`) updates the project's UID registry and handles a taken UID.
- ✅ **"Bundle addons"** (Project properties → Editor) is paid-only. On the Free Edition the click shows #freeEditionLimitDialog but leaves the setting on in a shared copy, and other free editors then refuse to open that copy.
- ✅ **`self.lang(key)`** returns the editor's UI strings in its language. common.copy / common.paste / common.rename / common.delete; ui.bars.project.menu.layoutFolderItem.add-subfolder.
- ✅ **A script's properties:** Script properties → Name, Purpose (none / main / imports-for-events).

## Release regression (2026-11-23, r506.4)
- ✅ **Project Bar icons are sprite-sheet slices:** each `ui-icon` has an inline background (a blob: sheet URL plus a position). Addon objects use their own sheet, so a position alone isn't unique. Array's icon is at the folder icon's place (-64.8px 0px) in another sheet. Folders, empty or not, share the Layouts root's sheet and place.
- ✅ **A family's Project Bar item has its member object types as children**, like a folder, but with the class `family`.
- ✅ **Free Edition:** custom eases count toward the one-timeline limit. A copy over the limit shows #freeEditionLimitDialog and can't be changed.
- ✅ **Clicking an already-selected Project Bar item** opens its rename box (`input.tree-edit-text`).
