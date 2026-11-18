# Editor integration: verification status

Code marked `UNVERIFIED_UI` was written before it could be tested in a live Construct editor. Don't remove the marker because TypeScript, unit tests or a build pass: only a live two-copy test counts.

## Status (2026-11-19, Construct r506.4, two app copies)

| Feature | Implementation | Status |
|---|---|---|
| Behavior/effect add/remove | `core/src/features/experimental/componentsReplay.ts` | ✅ **Verified live** after fixing selectors from the real DOM (header row, see RESEARCH "Round 3 live verification"). Not yet tested: custom aliases (Rename), effect reordering (the row menu has no "Move up"; find how Construct reorders effects), a missing addon |
| Dialog selectors | `UNVERIFIED_SEL` in `core/src/selectors.ts` | ✅ Behaviors/Effects dialogs, pickers, rows, footer and Add button match the live DOM. `nameInput` (rename prompt) is still unverified |
| Tilemap clipboard replacement | `experimental/tilemapModel.ts`, `tilemapReplay.ts` | ❌ **Cannot work**: a selected tilemap puts nothing on the layout clipboard, and clipboard items have no UID. Capture is switched off (HANDOFF D34). Next route: the Tilemap bar's "Save tilemap to ZIP file" / "Load tilemap from TMX file" |

## Still to test for behaviors/effects
1. Rename a behavior/effect (alias) on one copy: the receiver adds then renames through the generic input dialog (`SEL.inputDialog`, `UNVERIFIED_SEL.nameInput`).
2. Effect order: add in the middle or reorder on one copy; check the other copy's order. The replay currently fails (pauses with Retry) when an effect has to move up.
3. Missing addon on the receiver; cancelled picker; simultaneous edits through the settings lock.
