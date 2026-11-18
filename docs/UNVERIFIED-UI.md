# Untested editor integration — start here

Every implementation marked `UNVERIFIED_UI` is **implemented but not verified in a live Construct editor**. Unit fixtures are assumptions, not clipboard captures or DOM observations. Do not remove this marker merely because TypeScript, unit tests or a binary build pass.

The owner explicitly requested implementation ahead of live testing on November 18, 2026. These paths are wired into normal sync; they are not disabled behind a hidden flag. A failed adapter pauses the existing settings queue with Retry.

| Feature | Implementation | Current evidence |
|---|---|---|
| Behavior/effect add/remove | `core/src/features/experimental/componentsReplay.ts` | Typecheck and 4 model/protocol tests pass; **no live UI test** |
| Dialog assumptions | `UNVERIFIED_SEL` in `core/src/selectors.ts` | All new dialog IDs/columns/picker controls are assumed |
| Tilemap clipboard replacement | In progress | No real tilemap clipboard captured |

## Behavior/effect test procedure

1. Use two copies, the bridge addon in the project, and a shared Sprite or Text type. Enable `[CC]` debug logging. Capture actual dialog outerHTML/column names and fix `UNVERIFIED_SEL` before interpreting failures.
2. Add Solid and 8 Direction to the first copy; close the Behaviors dialog. Check exactly one of each in the other copy. Repeat in reverse direction and with custom aliases. Verify existing per-instance behavior values survive adding/removing unrelated behaviors.
3. Remove one behavior, then remove all. Repeat with effects (e.g. Tint and Grayscale), including adding in the middle and reordering. Compare exact name/addon/order, not just row counts.
4. Cancel the picker and alias prompt. Test a missing addon, incompatible object type, an ignored Delete, and an unchanged dialog. Expect no false success and no repeated destructive actions. Resolve a failure and press Retry.
5. Keep a different instance selected in the receiver; confirm selection/focus restoration. Repeat with receiver on an event sheet, a closed layout, and while editing another control. Test simultaneous attempts through the settings lock.
6. Check that property edits following a new behavior/effect wait behind its definition op, Preview applies the queue, and project replacement discards old work.

## Assumptions to validate

- Management dialogs contain a `ui-table` with non-filler rows and `name` plus `behavior`/`effect` (or `type`) columns.
- Footer opens the relevant Add picker; icon labels equal the captured addon display name; a unique Add/Insert/OK button commits it.
- Table context actions are named Delete, Rename, and Move up. Rename opens the generic input dialog. Deletion does not require an extra confirmation (an unexpected confirmation currently causes a visible failure).
- Management table rows are all present, including when scrolled. If virtualized, read the full table before publishing a complete list.
- Aliasing an existing component is currently reconciled as delete + add, which can reset its settings. Add/remove is the requested scope; preserving an existing component's identity across renames needs separate observed rename metadata.

## Live verification blocker

The current desktop inventory contains no controllable Construct window; earlier localhost CDP access returned EACCES. A fresh inventory check in this continuation still exposed no editor. **No live UI verification has been completed here.**
