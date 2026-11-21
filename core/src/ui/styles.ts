// All Construct Collab CSS. Uses --cc-* variables sampled from the active theme (theme.ts).
export const CSS = /* css */ `
:root {
  --cc-bg: #2b2b2b; --cc-bg-raised: #3a3a3a; --cc-fg: #ddd; --cc-fg-muted: #aaa; --cc-border: #555;
  --cc-font: system-ui, sans-serif;
}
#cc-root {
  position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; font-family: var(--cc-font); font-size: 12px;
}
#cc-root * { box-sizing: border-box; }
#cc-root .cc-interactive, #cc-root .cc-interactive * { pointer-events: auto; }

/* ---------- collaborator strip (in the main tab bar) ---------- */
.cc-strip { display: inline-flex; align-items: center; gap: 4px; margin: 0 8px; height: 100%; font-family: var(--cc-font); font-size: 12px; }
.cc-avatar { width: 22px; height: 22px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
  font-size: 10px; font-weight: 700; border: 2px solid var(--c); background: color-mix(in srgb, var(--c) 35%, var(--cc-bg)); color: var(--cc-fg);
  cursor: pointer; position: relative; user-select: none; flex: none; }
.cc-avatar.me { outline: 1px dashed var(--cc-fg-muted); outline-offset: 1px; }
.cc-avatar .cc-badge { position: absolute; right: -4px; bottom: -4px; font-size: 9px; line-height: 1; }
.cc-avatar + .cc-avatar { margin-left: -6px; }
.cc-more { font-size: 11px; color: var(--cc-fg-muted); margin-left: 2px; }
.cc-status { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 10px; cursor: pointer;
  border: 1px solid var(--cc-border); color: var(--cc-fg); background: var(--cc-bg); white-space: nowrap; user-select: none; }
.cc-status::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--dot, #888); }
.cc-status[data-s="live"] { --dot: #46A758; }
.cc-status[data-s="connecting"] { --dot: #FFC53D; }
.cc-status[data-s="error"], .cc-status[data-s="rejected"] { --dot: #E5484D; }

/* ---------- panel (dropdown) ---------- */
.cc-panel { position: fixed; min-width: 300px; max-width: 360px; background: var(--cc-bg); color: var(--cc-fg); border: 1px solid var(--cc-border);
  border-radius: 6px; box-shadow: 0 8px 24px rgba(0,0,0,.4); padding: 8px 0; pointer-events: auto; }
.cc-panel h4 { margin: 0; padding: 4px 12px 8px; font-size: 12px; font-weight: 600; display: flex; justify-content: space-between; gap: 8px; }
.cc-panel .cc-row { display: flex; align-items: center; gap: 8px; padding: 5px 12px; }
.cc-panel .cc-row .cc-where { color: var(--cc-fg-muted); font-size: 11px; margin-left: auto; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 150px; }
.cc-panel hr { border: 0; border-top: 1px solid var(--cc-border); margin: 6px 0; }
.cc-panel label { display: flex; flex-direction: column; gap: 3px; padding: 4px 12px; color: var(--cc-fg-muted); font-size: 11px; }
.cc-panel input { background: var(--cc-bg-raised); color: var(--cc-fg); border: 1px solid var(--cc-border); border-radius: 3px; padding: 4px 6px; font: inherit; }
.cc-panel textarea { background: var(--cc-bg-raised); color: var(--cc-fg); border: 1px solid var(--cc-border); border-radius: 3px; padding: 4px 6px; font: 11px/1.3 ui-monospace, monospace; resize: vertical; min-height: 54px; word-break: break-all; }
.cc-panel h5 { margin: 4px 12px 2px; font-size: 11px; font-weight: 600; }
.cc-panel .cc-err { color: #E5484D; }
.cc-panel .cc-btns { display: flex; gap: 6px; padding: 6px 12px 2px; flex-wrap: wrap; }
.cc-btn { background: var(--cc-bg-raised); color: var(--cc-fg); border: 1px solid var(--cc-border); border-radius: 3px; padding: 4px 10px; cursor: pointer; font: inherit; }
.cc-btn:hover { filter: brightness(1.15); }
.cc-btn.primary { background: #0090FF; border-color: #0090FF; color: #fff; }
.cc-swatches { display: flex; gap: 4px; flex-wrap: wrap; padding: 2px 12px 6px; }
.cc-swatch { width: 16px; height: 16px; border-radius: 50%; cursor: pointer; border: 2px solid transparent; }
.cc-swatch[aria-checked="true"] { border-color: var(--cc-fg); }
.cc-hint { padding: 2px 12px; color: var(--cc-fg-muted); font-size: 11px; }
.cc-sync { padding: 6px 0 2px; }
.cc-textlink { background: none; border: 0; padding: 0 12px; color: var(--cc-fg-muted); font: inherit; font-size: 11px; text-decoration: underline; cursor: pointer; }
.cc-textlink:hover { color: var(--cc-fg); }

/* ---------- toasts ---------- */
.cc-toasts { position: fixed; top: 44px; right: 12px; display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
.cc-toast { pointer-events: auto; max-width: 340px; background: var(--cc-bg); color: var(--cc-fg); border: 1px solid var(--cc-border);
  border-left: 4px solid var(--c, #0090FF); border-radius: 4px; padding: 8px 12px; box-shadow: 0 4px 14px rgba(0,0,0,.35);
  animation: cc-in .18s ease-out; }
.cc-toast b { font-weight: 600; }
@keyframes cc-in { from { transform: translateY(-6px); opacity: 0; } }

/* ---------- banner ---------- */
.cc-banner { position: fixed; left: 50%; top: 36px; transform: translateX(-50%); pointer-events: auto; background: var(--cc-bg-raised);
  color: var(--cc-fg); border: 1px solid var(--c, var(--cc-border)); border-radius: 4px; padding: 5px 12px; display: flex; gap: 10px; align-items: center; }

/* ---------- presence dots (project bar + tabs) ---------- */
.cc-dots { display: inline-flex; gap: 2px; margin-left: 6px; vertical-align: middle; align-items: center; }
.cc-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--c); flex: none; }
.cc-dot.bg { background: transparent; box-shadow: inset 0 0 0 1.5px var(--c); }
.cc-dot-more { font-size: 9px; color: var(--cc-fg-muted, #aaa); }
.cc-lockbadge { margin-left: 4px; font-size: 10px; color: var(--c); }
.cc-typingbadge { margin-left: 3px; font-size: 10px; color: var(--c); }

/* ---------- cursors ---------- */
.cc-layer { position: fixed; overflow: hidden; pointer-events: none; }
.cc-cursor { position: absolute; left: 0; top: 0; will-change: transform; transition: transform 60ms linear, opacity .4s; }
.cc-cursor svg { display: block; filter: drop-shadow(0 1px 1px rgba(0,0,0,.5)); }
.cc-cursor .cc-tag, .cc-seltag { position: absolute; left: 14px; top: 14px; white-space: nowrap; font-size: 11px; padding: 1px 6px; border-radius: 8px; background: var(--c); color: var(--tc, #fff); }
.cc-cursor.idle { opacity: .25; }
.cc-selbox { position: absolute; border: 2px solid var(--c); border-radius: 2px; transform-origin: 0 0; }
.cc-selbox .cc-seltag { left: -2px; top: -18px; border-radius: 3px 3px 3px 0; }
.cc-card { position: fixed; left: 50%; top: 72px; transform: translateX(-50%); width: min(440px, calc(100vw - 32px)); background: var(--cc-bg, #2b2b2b); color: var(--cc-fg, #eee); border: 1px solid var(--cc-border, #444); border-radius: 8px; box-shadow: 0 12px 40px rgba(0,0,0,.45); padding: 14px 16px; pointer-events: auto; z-index: 2147483002; font: 13px/1.45 system-ui, sans-serif; }
.cc-card h4 { margin: 0 0 8px; font-size: 14px; }
.cc-card-body { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; }
.cc-warn { color: #FFC53D; font-size: 12px; }
.cc-progress { height: 8px; border-radius: 4px; background: rgba(127,127,127,.25); overflow: hidden; }
.cc-progress-fill { height: 100%; width: 0; background: #0090FF; transition: width .2s; }
.cc-marquee { position: absolute; border: 1px dashed var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); }
.cc-delmark { position: absolute; border: 2px dashed #E5484D; background: repeating-linear-gradient(135deg, rgba(229,72,77,.18) 0 6px, transparent 6px 12px); border-radius: 2px; }
.cc-delmark .cc-seltag { left: -2px; top: -18px; --c: #E5484D; --tc: #fff; border-radius: 3px 3px 3px 0; }

/* ---------- event sheet overlays ---------- */
.cc-rowsel { position: absolute; border-left: 3px solid var(--c); background: color-mix(in srgb, var(--c) 11%, transparent); pointer-events: none; }
.cc-rowsel .cc-seltag { left: auto; right: 2px; top: 1px; font-size: 10px; opacity: .9; }
.cc-propslock { position: fixed; pointer-events: none; z-index: 2147483000; border: 2px solid var(--c); border-radius: 4px; background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--c) 22%, transparent) 0 8px, color-mix(in srgb, var(--c) 6%, transparent) 8px 16px); }
.cc-propslock .cc-seltag { position: absolute; left: 8px; top: 8px; right: 8px; white-space: normal; border-radius: 4px; padding: 4px 8px; }
.cc-evdrag { position: absolute; border: 2px dashed var(--c); border-radius: 3px; background: color-mix(in srgb, var(--c) 10%, transparent); pointer-events: none; }
.cc-evdrag .cc-seltag { left: -2px; top: -18px; border-radius: 3px 3px 3px 0; }
.cc-rowlock { position: absolute; background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--c) 14%, transparent) 0 6px, transparent 6px 12px); pointer-events: none; }
.cc-flash { position: absolute; background: var(--c); opacity: .2; pointer-events: none; animation: cc-flash .8s ease-out forwards; }
@keyframes cc-flash { to { opacity: 0; } }
.cc-typing { position: absolute; display: flex; align-items: center; gap: 6px; padding: 3px 10px 3px 4px; border-radius: 12px;
  background: var(--cc-bg-raised); color: var(--cc-fg); border: 1px solid var(--c); box-shadow: 0 2px 8px rgba(0,0,0,.3); white-space: nowrap; max-width: 70%;
  overflow: hidden; text-overflow: ellipsis; }
.cc-typing .cc-avatar { width: 18px; height: 18px; font-size: 9px; cursor: default; }
.cc-typing .cc-preview { font-family: ui-monospace, Consolas, monospace; font-size: 11px; overflow: hidden; text-overflow: ellipsis; }
.cc-dots-anim { display: inline-flex; gap: 3px; }
.cc-dots-anim i { width: 5px; height: 5px; border-radius: 50%; background: var(--c); animation: cc-bounce 1.2s infinite ease-in-out; }
.cc-dots-anim i:nth-child(2) { animation-delay: .15s; } .cc-dots-anim i:nth-child(3) { animation-delay: .3s; }
@keyframes cc-bounce { 0%, 60%, 100% { transform: translateY(0); opacity: .5; } 30% { transform: translateY(-4px); opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .cc-dots-anim i, .cc-toast, .cc-flash { animation: none; } .cc-cursor { transition: none; } }
`;
