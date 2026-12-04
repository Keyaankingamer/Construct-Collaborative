# Changelog

## 0.4.7 (first public release)
- A full test pass on the release build.
- Fixed: families, and objects like Array, being mistaken for Project Bar folders (collaborators saw a "couldn't be applied" banner).

## 0.4.6
The gaps from the sync audit, fixed:
- custom eases and 3D models;
- folders in Scripts, Sounds and the other file folders;
- a file's own settings, and files up to 200 MB;
- the settings of objects like Array and Dictionary;
- the same object UIDs on every copy;
- third-party addons bundled with the host's project (paid plans);
- Project Bar menus in any editor language.

Animation folders inside a sprite still don't sync.

## 0.4.5
Project Bar folders sync: adding, renaming and deleting folders, and moving things between them.

## 0.4.4
- Everything that wasn't synced is now synced:
  - layouts, event sheets, timelines and flowcharts added, renamed or deleted by anyone;
  - timeline and flowchart contents;
  - hierarchy, meshes, lock and editor visibility.
- Same-line script edits merge.
- Room storage cleans itself up.
- Ctrl+Z warns before undoing a collaborator's change.

## 0.4.3
- When the host closes the project, everyone's closes.
- Project downloads are much faster:
  - the file moves between the editor and the app directly;
  - you only download what changed since a version you already have.
- Big images no longer drop the connection.

## 0.4.2
- Families' behaviors, effects and instance variables sync, and so do their values.
- A settings change that can't be applied no longer holds up the others.
- Fixed an editor crash when event changes arrived very fast.

## 0.4.1
macOS support in the code (not released yet).

## 0.4.0
- Join with an **invite code** (direct P2P over the internet, no setup).
- Manual codes when that fails.
- **UPnP** router opening for the host.
- **Rooms on your network** in the Join tab.

## 0.3.13
- Event sheet changes reach others in about 40 ms, with no pause between quick edits.
- Only one person at a time can edit an object's images (every image editor kind).
- **Sync entire project…** in the Collab panel.

## 0.3.12
- Layout changes reach others in about 10–30 ms; drags update as fast as the mouse moves.
- Fixed an editor crash with new Sprite types.

## 0.3.11
- New, renamed and deleted object types, families and containers sync live.
- So do Z elevation, 3D depth and rotation, origin, Z order and multi-selection edits.

## 0.3.10
- Exact selection boxes.
- Your selection is kept when others' changes arrive.
- Tilemaps sync while you paint.

## 0.3.9
Fixed the editor's "expected HTML element" crash when a project opens with someone connected.

## 0.3.8
Scripts (merged line by line), sub-layers and layer/layout effects sync live.

## 0.3.7
- Project, layout and layer settings sync live.
- So do layers, project files (sounds, music, icons…), and behavior/effect order and names.
- Tilemap strokes arrive in about half a second.

## 0.3.6
- Settings changes reach everyone in big layouts.
- Selection boxes line up on raised (Z elevation) objects.
- Guests can't open other projects.
- No false "preview didn't start".

## 0.3.5
- New objects reach layouts that have no objects yet.
- "Get update" no longer hangs after Construct asks about unsaved changes.

## 0.3.4
Tilemap painting syncs live: draw, erase and undo. Two people can paint different parts of a map at once.
