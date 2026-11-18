// Samples the active Construct theme into --cc-* variables so our UI follows custom themes.
import { SEL } from "../selectors.js";

function pick(selector: string, prop: "backgroundColor" | "color" | "borderTopColor" | "fontFamily" | "fontSize"): string | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  const v = getComputedStyle(el)[prop];
  if (!v || v === "rgba(0, 0, 0, 0)" || v === "transparent") return null;
  return v;
}

export function sampleTheme(root: HTMLElement) {
  const vars: Record<string, string | null> = {
    "--cc-bg": pick(`${SEL.projectBar} ui-body`, "backgroundColor") ?? pick("ui-body", "backgroundColor") ?? pick("body", "backgroundColor"),
    "--cc-bg-raised": pick("ui-caption", "backgroundColor") ?? pick(SEL.mainTabbar, "backgroundColor"),
    "--cc-fg": pick(`${SEL.projectBar} ${SEL.treeItemName}`, "color") ?? pick("body", "color"),
    "--cc-fg-muted": pick(SEL.propName, "color"),
    "--cc-border": pick("ui-pane", "borderTopColor"),
    "--cc-font": pick("body", "fontFamily"),
  };
  for (const [k, v] of Object.entries(vars)) if (v) root.style.setProperty(k, v);
  // Light or dark theme? Used to tune name-tag contrast.
  const bg = vars["--cc-bg"];
  const m = bg && /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg);
  const lum = m ? (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255 : 0.2;
  root.dataset.ccTheme = lum > 0.55 ? "light" : "dark";
}

/** Re-sample when Construct swaps theme stylesheets. */
export function watchTheme(root: HTMLElement) {
  sampleTheme(root);
  let t: ReturnType<typeof setTimeout> | null = null;
  new MutationObserver(() => {
    if (t) clearTimeout(t);
    t = setTimeout(() => sampleTheme(root), 300);
  }).observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "disabled"] });
}
