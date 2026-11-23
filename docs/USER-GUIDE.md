# Construct Collab: user guide

Work on one Construct 3 project with up to 5 people at once, Roblox Team Create style: everyone gets a colour, a live cursor and presence dots, and event sheet changes appear on everyone's screen as they're made.

> Unofficial third-party tool, not affiliated with Scirra. Early version: keep backups of your project (or use Git) while you try it.

## What you need
- **Windows 10/11 or macOS 12+.** Install the **Construct Collab** app (one small installer, no admin rights needed on Windows).
- **A Construct 3 account.** You sign in inside the app's Construct window, the same as on the website. Guests can't join, and everyone in a room must have the **same account tier** (all free or all paid).
- **A way to reach the host's computer:** the same home/office network, or everyone on **Tailscale** or **Radmin VPN** (both free).
- **The same project** on every computer to start with (from a shared folder, cloud save or Git), opened before or after joining.

## 1. Install
- **Windows:** run `Construct Collab_<version>_x64-setup.exe`. It isn't code-signed yet, so Windows SmartScreen may warn: click **More info → Run anyway**.
- **macOS (12 or later, Apple Silicon or Intel):** open the `.dmg` and drag Construct Collab into Applications.
  - It isn't notarised yet, so the first time: on macOS 14 and earlier, right-click the app → **Open**. On macOS 15 and later, open it once, then go to System Settings → Privacy & Security and click **Open Anyway**.
  - When asked, allow **incoming connections** (needed to host) and **local network** access (needed to join by address on your network and to see Rooms on your network).

Open the app. The **Construct Collab** window asks for your name and colour (what teammates see, separate from your Construct account).

**The addon.** The first time Construct opens in the app, Construct asks to install the **Construct Collab** addon: click **Install**, then **Restart now**. Layout and image sync need it. Then, once per project, add the object: right-click a layout → **Insert new object → Construct Collab**, and save. Everyone who opens that project gets it automatically.

## 2. Host a room (one person)
In the Construct Collab window: **Host a room** → room name, password (recommended) → **Start hosting**. Construct opens.

The window lists your addresses, for example `100.101.102.103 (Tailscale)`, `26.1.2.3 (Radmin VPN)` or `192.168.1.20 (Same network)`. **Copy** the one your teammates can reach and send it to them with the password. Keep the app open while you work; you can close the Construct Collab window (it stays available from the **Collab** pill in Construct).

When Windows asks whether to let Construct Collab through the firewall, allow it on **private networks**.

The room is saved on your computer. If you stop hosting (or restart your PC), host again with the **same room name** and everyone carries on where they left off.

## 3. Join a room (everyone else)
In the Construct Collab window: **Join a room** → paste the host's address and the password → **Join room**. Construct opens and connects. Your recent addresses are remembered.

**Everyone works on the host's project.** When the host opens a project, you get a prompt: **Download & open** (shows size, a time estimate for big projects, then a progress bar with speed and time left), or **Open project manually** if you already have an identical copy. Your currently open project is closed without saving, so save it first if you need it. While you're in a room you can't open other projects (leave the room to do that). When the host adds or renames layouts, event sheets or object types, you'll be offered the updated project ("Get update").

## What you'll see
| Where | What |
|---|---|
| Top bar in Construct | Everyone's avatar in their colour, and the **Live · N** pill. Click an avatar to **follow** them (your view follows their tabs; press **Esc** to stop). Click the pill for the room panel: who's where, **Resync this sheet**, **Collab window**, **Leave room**. |
| Project bar and tabs | Coloured dots on the layouts and event sheets people have open (filled = looking at it now). A 🔒 badge on objects whose images someone is editing. |
| Event sheets | Live cursors and coloured highlights on the events others select. A "Sam is adding a condition •••" bubble while they're in the Add condition/action dialogs, with a live preview of the event they're building. Their changes appear on your sheet as soon as they're made, with a brief colour flash. |
| Layouts | Live cursors, coloured boxes around the objects others select, and their selection box while they drag one. Moved, resized and rotated objects update for everyone. New objects appear for everyone. |
| Images | Only one person at a time can edit an object's images. If someone else is, the editor closes with a banner; click **Notify me when free**. When they finish, the new images and animations are copied to everyone. |
| Construct Collab window | Your profile, hosting details, and a status card: is Construct open and signed in, is the addon working, and the room connection. |

## Things to know
**Object settings (0.3.4):** an object's settings sync live: its layer, tags, instance variables (adding, renaming, deleting, and each instance's values), behaviors and effects (adding and removing), and their settings. While someone edits an object's settings, the properties bar is locked in their colour for everyone else (you can still move the object). Changes apply invisibly in a moment; if one can't be applied, a yellow banner offers **Retry**. Deleting an object deletes it for everyone.

**0.4.7:**
- **Fixed:** adding an Array (and some other objects) or a family no longer shows collaborators a "couldn't be applied" banner.

**0.4.6:**
- **Also syncs now:** custom eases (Timelines → Eases), 3D models, folders inside Scripts, Sounds, Music and the other file folders, and a file's own settings (like a script's Purpose).
- **Files** up to 200 MB sync live (was 25 MB).
- **Objects without a layout instance:** objects like Array, Dictionary and JSON get their settings to everyone.
- **Same UIDs everywhere:** objects keep the same UID on everyone's copy, so "Pick by UID" and timelines point at the same objects.
- **Third-party addons:** if the host has a paid plan, the host's project carries its third-party addons. If you're missing one, a message names it.
- **Not synced:** folders inside a sprite's Animations editor.

**0.4.5:** Project Bar folders sync. Adding, renaming and deleting folders, and dragging layouts, event sheets, timelines, flowcharts, object types or families between them, reaches everyone. Something new made inside a folder appears in the same folder for everyone. (Subfolders need a paid Construct plan.)

**0.4.4:** everything syncs live now.
- **Project structure:** anyone can add, rename or delete layouts, event sheets, timelines and flowcharts. Everyone gets the change, with its contents, without re-downloading the project.
- **Timelines and flowcharts:** edits reach everyone. You keep your own playhead and zoom. A flowchart you have open updates when you close its tab.
- **Objects:** hierarchy (parent and child), meshes, lock and "visible in editor" sync.
- **Scripts:** two people editing the same line in different places both keep their edits.
- **Undo:** if the last change on your screen was a collaborator's, Ctrl+Z (Cmd+Z on a Mac) first tells you it would undo their change for everyone; press it again to undo anyway.

**0.4.3:**
- **Closing together:** when the host closes the project, it closes for everyone in the room.
- **Faster downloads:** projects open several times faster. Your app keeps the last few versions you downloaded, so getting an update or the same project again only downloads what changed (often a few KB).
- **Fixed:** sharing a very big image (around 14 MB or more) could disconnect the host for a moment and lose edits made at that moment.

**0.4.2:**
- **Families sync:** a family's behaviors, effects and instance variables, and their values. Edit them with the family selected in the Project Bar or on any of its objects.
- **One stuck change no longer holds up the rest:** if a change can't be applied on your copy, the yellow banner names it and offers **Retry**, and other changes keep arriving.
- **Fixed:** the editor could crash when a collaborator changed events very quickly.

**0.4.1:** the macOS app.
- Everything works as on Windows, with Cmd where Windows uses Ctrl.
- Macs and Windows PCs can share a room.
- If you host on macOS 12 or 13, keep the Collab window open while you work; it can sit behind other windows. macOS 14 and later keep the room at full speed even when that window is closed.

**0.4.0:** more ways to connect.
- **Invite code (easiest):** when you host, the Collab window shows a code like CC-7KQ3-M9XD-2F8H-VB4N. Teammates paste it into Join a room and press Join. It works over the internet with no VPN or router setup. Your apps find each other through public relays (the messages are encrypted with the code), then connect directly.
- **Rooms on your network:** on the same Wi-Fi or office network, the room appears under Join a room. Click Join.
- **Address:** still works as before over the same network or a VPN (Tailscale, Radmin VPN). As the host, **Open my router to the internet (UPnP)** gives you an internet address, if your router allows it.
- **Connect someone by hand:** if invite codes can't connect (e.g. relays blocked), the host clicks **Make a code** under "Connect someone by hand" and sends it. The guest pastes it into Join and sends back the reply code it shows, which the host pastes in.
- Some strict networks (some mobile and office networks) block direct connections. Then use an address over a VPN.

**0.3.13:**
- Event sheet edits reach everyone in about 40 ms, even several in a row.
- Only one person at a time can edit an object's images (sprites, 9-patches, tiled backgrounds…). If someone else is in it, your editor closes and you can ask to be told when it's free.
- If copies ever look different, open the Collab panel (the Live button) and click **Sync entire project…** at the bottom. As the host, it sends your project to everyone. Otherwise, it asks the host for a fresh copy that reopens in your editor.

**0.3.12:** moving, nudging, selecting and editing objects reaches everyone almost instantly (about 10–30 ms on a fast network; drags follow the mouse).

**0.3.11:**
- adding, renaming or deleting an object type or family, family members and containers reach everyone live: no project re-download (as long as everyone's project has the Construct Collab object);
- Z elevation, 3D depth and rotation, origin and Z order (send to top / bottom) sync;
- changing a property with several objects selected changes it on all of them for everyone.
- Not synced live: hierarchy links, meshes, locking / hiding single objects.

**0.3.10:**
- others' selection boxes sit exactly on the object at any zoom or scroll;
- when someone else's change arrives, what you had selected stays selected, and nothing gets selected if you had nothing selected;
- tilemap painting is sent while the stroke is still being painted.

**Also live (0.3.8):**
- scripts: edits from two people are merged line by line, and your cursor stays where it was. If you both change the same lines, you keep yours and get a message;
- sub-layers;
- effects on layers and layouts.

**Also live (0.3.7):**
- the project's settings, each layout's and layer's settings;
- layers (adding, deleting, renaming, reordering);
- files you add or replace (sounds, music, videos, fonts, icons, other files; not scripts);
- the order and names of behaviors and effects.

Per-person editor preferences (grid, snapping, which layers you hide or lock in the editor) stay yours. Selection boxes now line up exactly on raised (Z elevation) objects and parallax layers.

**Only the host opens projects:** while you're a guest in a room, a project you open that isn't the room's is closed again straight away (with a message). Leave the room to work on something else.

**Empty layouts (0.3.5):** objects a teammate adds to a layout appear in your copy as soon as you have that layout open, even if it has no objects yet. Until then, a banner says how many are waiting.

**Getting an update:** if your copy has changes that aren't saved (synced edits count), Construct asks whether to save before closing it. Choose *Save & close* or *Don't save*, and the update then opens.

**Tilemaps (0.3.4):** painting, erasing and undo on a tilemap reach everyone about a second after you pause. Two people can paint different parts of the same tilemap at once; if both paint the very same tile, the last one wins. On the receiving side the Tilemap tab flicks over for a moment while the tiles are applied, then your tab and selection come back. Changing the tileset image still goes through the image lock like other images.

- **Event changes to sheets you don't have open** wait and are applied when you open that sheet (a banner tells you).
- **Previewing syncs everyone first.** When you press **F5**, the **Preview** button, or choose **Menu → Project → Preview** while in a room, Construct Collab collects everyone's latest changes, applies them (briefly opening sheets that had changes waiting), puts you back where you were, then starts the preview. It takes a second or two; if someone doesn't answer in time you'll see a note.
- **Out-of-sync sheets fix themselves:** if your copy of a sheet differs from others', the host's copy is sent to everyone within a few seconds. You can also click **Resync this sheet** in the room panel.
- **Deleting objects in a layout:** the app attempts the deletion when that layout is open and you're idle. If it can't confirm the deletion, the red **✕ Deleted by …** box stays and a note tells you to select the object and press **Delete** yourself.
- **Adding, renaming or deleting layouts, event sheets, object types, families, timelines or flowcharts:** when the **host** does it, everyone is offered the updated project automatically. When someone else does it, it can't reach the others: ask the host to make that change.
- **Rows someone else is editing are locked**: events in the Add condition/action dialogs, and groups, variables, functions and comments being edited. The row is hatched in their colour ("Sam is editing this group") and you can't click, edit or delete it until they're done. When someone drags events to a new place, you see the rows outlined in their colour.
- **Object settings are locked while someone edits them.** When a teammate changes an object's settings, your properties bar for that object is hatched in their colour until they're done. You can still move its instances around. Plugin values (e.g. Text font and size) sync through the addon. Other properties and variable definitions replay when you're idle; instance edits wait until their layout is open. A banner shows waiting changes; if a change fails, **Retry** keeps its place in the queue. Preview includes these queued settings and reports anything it could not apply. See the testing status above for remaining limits.
- **Two people dragging the same object:** the last change wins, and you'll see a note when it happens.
- **Undo** only undoes your own last change on your own machine. If you undo, others will see the result as a new change.
- **Saving:** save the project from Construct as usual (to a folder, a file, or a download). Cloud saves that need a Google sign-in may not work inside the app; save to a local folder (synced with Dropbox/OneDrive/Git if you like) instead.
- **You can still use Construct in your normal browser** for solo work. Collaboration happens in the app's Construct window.
- Construct updates can change the editor. If something Construct Collab relies on changes, that feature turns itself off with a red banner instead of misbehaving: update the app.

## Advanced: a host that's always on
To run a room on a server or an always-on PC without the app: `npx construct-collab host --name "My game" --password "…"` (Node.js 20+). Teammates join its address from the app as usual.

## Troubleshooting
| Message or problem | Fix |
|---|---|
| "Sign in to your Construct 3 account" | Sign in (top right in the app's Construct window). Guests can't join. |
| "Everyone in this room uses a free/paid account" | Everyone needs the same tier. |
| "Room is full" | Max 5 people. |
| "Wrong room password" | Ask the host for the password. |
| "Can't reach … (timed out)" | Check the host is still hosting (their Construct Collab window says "is live"), that you used an address you can reach (try pinging it), and that their firewall allowed Construct Collab. On Tailscale/Radmin, both computers must be connected. |
| "Port 47800 is already in use" | Another host is already running on this computer (maybe a second copy of the app, or `npx construct-collab`). Close it or enter another port, and tell teammates to add `:port` to the address. |
| Layouts or images don't sync | Make sure everyone is on the host's project (accept the download offer). The status card says if the addon is missing or the Construct Collab object isn't in the project. |
| "… needs addons you don't have" | The host's project uses addons you haven't installed. Install them (Construct Collab's own addon installs with one click), then download again. |
| "Your colour is taken" | Someone else in the room already uses it; pick a free one in the Collab window (taken colours are greyed out). |
| Event sheets look different | Click **Resync this sheet** in the room panel (sends your copy to everyone). |
| A red "… is turned off" banner | Construct changed something the app relies on. Update Construct Collab. |
