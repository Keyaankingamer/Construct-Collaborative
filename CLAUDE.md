# Construct Collab — agent instructions

Live, Roblox Team Create-style collaboration for the Construct 3 editor: a Tauri desktop app (`app/`) that opens the editor with the collab core (`core/`) injected, plus a thin C3 addon (`addon/`).

**Before doing anything, read `docs/HANDOFF.md`.** It has the project overview, status board, decisions, phase checklists and handoff log. Then read whichever of these your task touches:
- `docs/RESEARCH.md`: what Construct 3 allows (verified vs assumed), DOM selectors, CSP, clipboard format
- `docs/ARCHITECTURE.md`: components, sync design, wire protocol
- `docs/UI-SPEC.md`: how the UI looks and behaves

Rules:
- Before ending a session, update the Status board, tick checklist items and append to the Handoff log in `docs/HANDOFF.md`.
- Record any new finding about Construct internals in `docs/RESEARCH.md`, tagged ✅ verified / 📘 documented / 🧪 assumed.
- All editor DOM selectors go in the SelectorRegistry (`core/src/selectors.ts`), never inline.
- Never dispatch synthetic mouse events on Construct's layout view: it crashes the editor.
- Build: `npm run build`. Tests: `npx vitest run`. Typecheck: `npx tsc -p tsconfig.json --noEmit`. Lint: `npm run lint`. App: `npm run app:dev` / `npm run app:build` (needs Rust; cargo is in `~/.cargo/bin`). Drive the running app's webviews with `tools/cdp.mjs` (see its header). Node lives at `C:\Program Files\nodejs` (Git Bash: `export PATH="/c/Program Files/nodejs:$PATH"`).
- Never create windows from synchronous Tauri commands (deadlocks on Windows): make them `async`.
- Never reverse a decision in the HANDOFF decisions log silently; add a superseding entry instead.
