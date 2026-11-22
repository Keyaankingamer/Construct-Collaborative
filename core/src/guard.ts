// Crash guard (verified r506.4): Construct shows its "Oops! Something went wrong" crash dialog for
// ANY uncaught error or unhandled promise rejection on the page, including ones from our code.
// This keeps *our* errors away from Construct's handler: it recognises them by our script URL in
// the stack, stops the event before Construct's listener sees it, and logs a warning instead.
//
// The desktop app injects the core as an initialization script (runs before any page script), so
// our listeners are registered before Construct's and stopImmediatePropagation() wins. The build
// appends "//# sourceURL=cc://construct-collab/core.js" so our frames are recognisable in stacks.

/** URL prefix of the script that called this (our sourceURL, or a blob: URL in dev). */
function ownScriptPrefix(): string | null {
  const stack = new Error().stack ?? "";
  const m = /(cc:\/\/construct-collab\/|blob:https:\/\/[^\s)]+)/.exec(stack);
  if (m) return m[1];
  // WebKit (macOS) may name an injected script "user-script:<n>" instead of its sourceURL (assumed)
  const u = /user-script:\d+:/.exec(stack);
  return u ? u[0] : null;
}

export function installGuard(prefix = ownScriptPrefix()): void {
  const g = globalThis as { __ccGuard?: Set<string> };
  if (!prefix || g.__ccGuard?.has(prefix)) return;
  (g.__ccGuard ??= new Set()).add(prefix);
  const ours = (s: unknown) => typeof s === "string" && s.includes(prefix);
  window.addEventListener(
    "error",
    (e) => {
      if (!ours(e.filename) && !ours((e.error as Error | undefined)?.stack)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      console.warn("[CC] Construct Collab error (kept away from Construct's crash dialog):", e.error ?? e.message);
    },
    true,
  );
  window.addEventListener(
    "unhandledrejection",
    (e) => {
      if (!ours((e.reason as Error | undefined)?.stack)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      console.warn("[CC] Construct Collab async error (kept away from Construct's crash dialog):", e.reason);
    },
    true,
  );
}
