# UI Specification — Construct Collab

> How every collaboration feature looks and behaves inside the Construct 3 editor. Mechanisms are in [ARCHITECTURE.md](ARCHITECTURE.md); DOM facts are in [RESEARCH.md](RESEARCH.md).

## 0. Design principles
1. **Native first.** Build from Construct's own custom elements and classes (`ui-pane`, `ui-caption`, `ui-tree`, `ui-toolbar-button`, `ui-menu`, the balloon-tip style) so it feels built in and custom themes restyle it automatically.
2. **Colour = person.** Each collaborator's colour is used consistently for their cursor, selection outlines, dots, lock badges and typing bubble.
3. **Quiet by default.** Presence is ambient (small dots, thin outlines). Only conflicts and locks use toasts.
4. **Never block silently.** If something is locked or unavailable, say who has it and why.
5. **Overlay, don't mutate.** Our UI lives in our own overlay containers (`#cc-root`, `pointer-events:none` except interactive bits) or as small appended children marked `data-cc`. We never restructure Construct's DOM. Everything can be removed by deleting `[data-cc]`.

## 1. Theme integration
- On load and whenever `<head>` stylesheets change, sample computed styles into variables on `#cc-root`:
  | Variable | Sampled from |
  |---|---|
  | `--cc-bg` | `ui-pane#projectBar ui-body` background-color |
  | `--cc-bg-raised` | `ui-caption` background-color |
  | `--cc-fg` | `ui-treeitem` color |
  | `--cc-fg-muted` | `ui-propname` color |
  | `--cc-border` | `ui-pane` border-color |
  | `--cc-accent` | selected `ui-treeitem` background / `--window-caption-active-color` |
  | `--cc-font` | `body` font-family / size |
- Collaborator colours: base palette (ARCHITECTURE §4), adjusted per theme with `oklch(from <color> clamp(...) c h)` so they keep ≥ 3:1 contrast against `--cc-bg`.
- Respect `--eventsheet-text-scale` for event-sheet overlays, and the editor zoom for layout overlays.
- Use `prefers-reduced-motion` for the typing dots and cursor interpolation.

## 2. Collaborator strip (main toolbar)
Location: the right side of the main toolbar, just left of the account/"Guest" area.

```
 … [Buy now] [Start page] [Layout 1] [Event sheet 1]        (A)(S)(M)+2  ● Live ▾   Guest 👤
```
- Avatar circles (initials) with a 2 px ring in the user's colour. Your own avatar comes first, with a subtle outline.
- `● Live` = connection status pill: green Live / amber Reconnecting… / grey Offline / red Error. Click → dropdown:
  ```
  ┌───────────────────────────────────────────────┐
  │ Room: My Platformer  · 3 online     [Invite]  │
  ├───────────────────────────────────────────────┤
  │ (A) Alex (you)          Layout 1              │
  │ (S) Sam                 Event sheet 1 · typing…│  [Follow]
  │ (M) Mia                 Player · 🔒 images    │  [Follow]
  ├───────────────────────────────────────────────┤
  │ ⚙ Settings   ⟳ Resync   ⏏ Leave session       │
  └───────────────────────────────────────────────┘
  ```
- Hovering an avatar shows a tooltip with name + location. Clicking it toggles **Follow mode**: a coloured 2 px frame around the main view area and a banner "Following Sam · Esc to stop".

## 3. Project bar presence dots and badges
Rows in `ui-pane#projectBar` (`ui-treeitem.layout`, `.eventSheet`, `.objectType`):

```
 ▾ Layouts
     ▣ Layout 1            ● ●        ← Alex + Sam have it open (filled = active tab, hollow = open in background)
     ▣ Level 2             ○
 ▾ Event sheets
     ▤ Event sheet 1       ●  ✎       ← ✎ in Sam's colour = someone is typing in it
 ▾ Object types
     ◆ Player              🔒         ← lock badge tinted Mia's colour; tooltip "Mia is editing images"
     ◆ Enemy               ⟳          ← "updated by Mia just now" (fades after 5 s)
```
- Dots: 7 px circles, right-aligned, max 3, then `+N`. Filled = it's their active document; hollow = an open background tab.
- An item with pending, not-yet-applied remote ops (sheet not open) shows a small `•` pending badge (§ARCHITECTURE 6.5).
- Implementation: append `<span data-cc class="cc-dots">` to the tree item's label row. Re-apply on tree re-render (MutationObserver), since the tree may be virtualised or re-created.

## 4. Document tabs
On `ui-tab` elements (top tab bar): the same dot cluster after the tab title, plus a tooltip ("Sam, Mia are here").

## 5. Layout view
Overlay container absolutely positioned over `.layoutViewCanvasWrap`, `pointer-events:none`, clipped to the canvas rect.

```
   ┌──────────── layout canvas ────────────────────────────┐
   │                                                       │
   │      ┏━━━━━━━━━━━┓ Sam                                │  ← remote selection: 2 px outline in Sam's colour
   │      ┃  Player   ┃                                    │    + name tag on the top-left corner
   │      ┗━━━━━━━━━━━┛                                    │
   │                         ➤ Mia                         │  ← remote cursor: arrow SVG + name pill
   │   ┌ ─ ─ ─ ┐                                           │
   │     Enemy   ← dashed outline = being dragged right now (Sam)
   │   └ ─ ─ ─ ┘                                           │
   └───────────────────────────────────────────────────────┘
```
- **Cursor**: 16 px arrow in the user's colour with a 1 px contrasting stroke, plus a name pill (11 px, colour background, auto black/white text). Hidden after 10 s idle (faded); shown only for users on the same layout.
- **Selection**: rotated quad outline (`GetQuad()` of the instance) in the user's colour. A multi-selection gets one tag on the bounding box.
- **Live drag**: instances move smoothly (remote transforms interpolated over 50–80 ms); a dashed outline while the remote pointer is down.
- **Conflict hint**: if you start dragging something a remote user is dragging, show an inline balloon "Sam is moving this". Last writer wins.

### Live box selection (D22)
While a collaborator drags a selection box, others see a 1 px dashed rectangle in that person's colour with a 14 % tint, exactly over the same layout area; it disappears when they release.

### Sync before preview (D21)
A blue banner "Syncing everyone's changes before the preview…" for the 0.1–6 s the sync takes; afterwards a yellow toast only if something couldn't be synced ("Previewing, but not fully synced: Sam didn't answer.").

## 6. Event sheet view
Overlay container inside `ui-body.eventSheetView`, which scrolls with the content (positions computed from row rects).

```
  ┃ 1  │ ⚙ System  │ Every tick                    │ ➜ Player: Set X to Player.X + 1       ← normal row
  ┃ 2  │ ⚙ System  │ 0 is between 0 and 45 degrees │ Add action                           ← Sam has it selected:
  ┃    │           │                               │                                         3 px left bar + 8% tint in Sam's colour
  ┃    ╭───────────────────────────────────────────────────────╮
  ┃    │ (S) Sam is adding a condition  • • •                   │  ← "ghost row" where the event will appear
  ┃    ╰───────────────────────────────────────────────────────╯
  ┃    ╭───────────────────────────────────────────────────────╮
  ┃    │ (S) Sam: ⚙ System ▸ Compare two values ( score , = , 10 ) │ ← preview once the params dialog is open (live params)
  ┃    ╰───────────────────────────────────────────────────────╯
  ┃ 3  │ ◆ Player  │ On collision with Enemy       │ … 🔒 Mia is editing this event        ← soft row lock: tinted, edits blocked with a toast
```
- **Selection highlight**: left bar 3 px + background tint (`color-mix(in oklch, <user> 10%, transparent)`) over selected rows, or just the selected condition/action cell.
- **Typing bubble** (WhatsApp-style): rounded pill, avatar + "is adding a condition" / "is adding an action" / "is editing parameters", with three animated dots. Placed *below* the anchor row (or inside the action column for actions). Becomes a **preview** when the stage is `params`: the object icon + name, ACE name and current parameter values (truncated, monospace for expressions).
- **Remote cursor** in the sheet: same arrow + name pill, positioned relative to the row it's over.
- **Change flash**: rows changed by a remote op flash softly in that user's colour for 1.2 s, and the gutter shows a tiny avatar for 5 s ("changed by Sam").
- **Pending ops**: if remote ops are queued for this sheet, a slim bar at the top: "3 changes from Sam applied" (auto) or "Applying 3 changes…".

## 7. Image locks
- Opening the images of a locked object (double-click in the project bar / layout, or the "Edit animations" menu):
  - Pre-empted where possible; otherwise the editor is closed right away.
  - Toast (balloon style, top-right, 4 s, user colour stripe):
    ```
    ┌▌🔒 Mia is editing Player's images                     ┐
    │▌You can view them again when Mia closes the editor.   │
    │▌[Notify me when free]                                 │
    └───────────────────────────────────────────────────────┘
    ```
- While *you* are editing: a small chip in the animations editor caption, "🔒 Locked for you · others are waiting: Sam".
- When done: the others get a toast "⟳ Player images updated by Mia", with the project-bar badge from §3.

## 8. Toasts and banners (shared component)
- Toast: balloon look copied from Construct's "Added 'X'" notification (top-right, stacked, 4 s, dismiss ×).
- Banner: thin strip under the main toolbar for persistent states: "Resync required: Sam renamed 'Level 2'. [Resync now]"; "Event sync disabled on this Construct version"; "Following Sam · Esc".

## 9. App home window (replaces the extension popup, D20)
Implemented in `app/web/index.html` + `home.ts`. 460×760, resizable; dark by default, light with the OS theme. Closing it while Construct is open only hides it (reopen: **Collab window** in the room panel, or the dock icon on macOS).
```
┌ ●● Construct Collab                       v0.2.0 ┐
│ YOU                                             │
│ (AV) Your name [ Sam                      ]     │
│ ● ● ● ● ● ● ● ● ● ● ● ●   (colour swatches)     │
│─────────────────────────────────────────────────│
│ [ Join a room ][ Host a room ]   (segmented)    │
│  Join: Host's address [100.101.102.103    ]     │
│        Room password  [•••••              ]     │
│        recent: (192.168.1.20) (100.64.0.7)      │
│        [ Join room ]                            │
│  Host: Room name [My game]  Password [ ] Port[ ]│
│        [ Start hosting ]                        │
│   live: ● "My game" is live · 2 people          │
│         100.66.0.1   Tailscale     [Copy]       │
│         192.168.1.67 Same network  [Copy]       │
│         [Open Construct] [Stop hosting]         │
│─────────────────────────────────────────────────│
│ STATUS                                          │
│ Construct ● Open · Free edition · My Platformer [Show]│
│ Addon     ● Working in this project             │
│ Room      ● Live · hosting "My game" · 3 people [Leave]│
└─────────────────────────────────────────────────┘
```
- Name is required before Join/Host (the field turns red and takes focus).
- Addresses come from the OS (Tailscale/Radmin/ZeroTier/LAN detected by adapter name or IP range), VPNs first.
- The in-editor room panel (§2) no longer has a connect form: offline it shows **Host or join a room** (opens this window); live it adds **Collab window** and **Leave room**, plus addon hints.

## 10. Collab plugin properties (inside Construct)
Shown in the properties bar when the "Construct Collab" object is selected in the project:
- Room ID (read-only), Server URL, Enable event sync ✓, Enable layout sync ✓, Image locks ✓, Show remote cursors ✓, Soft-lock rows while editing ✓, Cursor idle fade (s).

## 11. Accessibility
- Never rely on colour alone: initials on avatars, names on cursors and tags, icons (🔒 ✎ ⟳) on badges.
- Tooltips on every dot and badge; toasts are `role="status"`.
- Keyboard: `Esc` stops follow mode; `Alt+Shift+C` opens the collaborator dropdown.
