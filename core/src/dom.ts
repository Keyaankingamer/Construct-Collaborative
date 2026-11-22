// Small DOM helpers: synthetic input, clipboard events, waiting, hashing.

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Mac the way Construct decides it (user agent "Mac OS X", not a touch iPad; verified r506.4
 *  source). On a Mac, Construct reads Cmd (metaKey) where it reads Ctrl elsewhere. */
export const IS_MAC = typeof navigator !== "undefined" && /mac\s+os\s+x/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 2);
/** The add-to-selection modifier: Cmd on a Mac, Ctrl elsewhere. */
export const primaryMod = (): { ctrlKey?: boolean; metaKey?: boolean } => (IS_MAC ? { metaKey: true } : { ctrlKey: true });

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("data-") || k === "role" || k.startsWith("aria-")) el.setAttribute(k, String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  el.setAttribute("data-cc", "");
  for (const c of children) if (c) el.append(c);
  return el;
}

/** Synthetic mouse click sequence that Construct's event sheet accepts (verified r506.4). */
export function synthClick(el: Element, mods: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) {
  const r = el.getBoundingClientRect();
  const o: PointerEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
    clientX: r.x + Math.min(12, r.width / 2),
    clientY: r.y + r.height / 2,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    view: window,
    ...mods,
  };
  el.dispatchEvent(new PointerEvent("pointerdown", { ...o, buttons: 1 }));
  el.dispatchEvent(new MouseEvent("mousedown", { ...o, buttons: 1 }));
  el.dispatchEvent(new PointerEvent("pointerup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
  el.dispatchEvent(new MouseEvent("click", o));
}

export function synthKey(target: Element, key: string, code: string, keyCode: number, mods: KeyboardEventInit = {}) {
  for (const t of ["keydown", "keyup"] as const)
    target.dispatchEvent(new KeyboardEvent(t, { bubbles: true, cancelable: true, key, code, keyCode, which: keyCode, ...mods } as KeyboardEventInit));
}

/** Make editor UI we drive invisible until the returned function is called. Menus are click-through
 *  too. Modal dialogs (and their dimmed backdrop) only go invisible: a click-through modal leaves
 *  nothing but <html> under the mouse (the rest of the page is inert), and Construct's window-focus
 *  handler then throws "expected HTML element" (verified r506.4, owner crash report). */
export function hideUi(selectors: string): () => void {
  const list = selectors.split(",").map((s) => s.trim()).filter(Boolean);
  const dialogs = list.filter((s) => s.startsWith("dialog"));
  const others = list.filter((s) => !s.startsWith("dialog"));
  const style = document.createElement("style");
  style.textContent = [
    others.length ? `${others.join(", ")} { opacity: 0 !important; pointer-events: none !important; }` : "",
    dialogs.length ? `${[...dialogs, ...dialogs.map((s) => `${s}::backdrop`)].join(", ")} { opacity: 0 !important; }` : "",
  ].join("\n");
  document.head.append(style);
  return () => style.remove();
}

/** Dispatch a synthetic copy/cut and return the text Construct put on our private DataTransfer. */
export function synthCopy(target: Element, kind: "copy" | "cut" = "copy"): string {
  const dt = new DataTransfer();
  target.dispatchEvent(new ClipboardEvent(kind, { bubbles: true, cancelable: true, clipboardData: dt }));
  return dt.getData("text/plain");
}

/** Dispatch a synthetic paste with the given text. Returns true if Construct handled it. */
export function synthPaste(target: Element, text: string): boolean {
  const dt = new DataTransfer();
  dt.setData("text/plain", text);
  const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
  target.dispatchEvent(ev);
  return ev.defaultPrevented;
}

/** FNV-1a 32-bit hash → base36 string. */
export function hash(s: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h1 ^= s.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(36);
}

export function throttle<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastArgs: A | null = null;
  return (...a: A) => {
    lastArgs = a;
    const now = performance.now();
    const run = () => {
      last = performance.now();
      timer = null;
      fn(...(lastArgs as A));
    };
    if (now - last >= ms) run();
    else if (!timer) timer = setTimeout(run, ms - (now - last));
  };
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (...a: A) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...a), ms);
  };
}

export function isVisible(el: Element | null | undefined): boolean {
  if (!el) return false;
  const r = (el as HTMLElement).getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/**
 * Really on screen: has size, not hidden, not faded out. Construct fades dialogs out and keeps
 * [open]; in background tabs the fade can stall at opacity 0 (verified r506.4).
 */
export function isShown(el: Element | null | undefined): boolean {
  if (!isVisible(el)) return false;
  const cs = getComputedStyle(el as Element);
  return cs.display !== "none" && cs.visibility !== "hidden" && parseFloat(cs.opacity) > 0.05;
}

export const uuid = () => crypto.randomUUID();

export function log(...a: unknown[]) {
  if ((globalThis as { __ccDebug?: boolean }).__ccDebug) console.debug("[CC]", ...a);
}

/**
 * Eases remote cursors toward their latest reported position, so 20 Hz presence updates look
 * smooth at 60 fps. Jumps (new document, far moves) snap instead of gliding across the screen.
 */
export class Smoother {
  private pts = new Map<string, { x: number; y: number; t: number }>();
  constructor(
    private tauMs = 30,
    private snapPx = 600,
  ) {}
  step(key: string, x: number, y: number, now = performance.now()): { x: number; y: number } {
    const p = this.pts.get(key);
    if (!p || Math.hypot(x - p.x, y - p.y) > this.snapPx || now - p.t > 500) {
      this.pts.set(key, { x, y, t: now });
      return { x, y };
    }
    const k = 1 - Math.exp(-(now - p.t) / this.tauMs);
    p.x += (x - p.x) * k;
    p.y += (y - p.y) * k;
    p.t = now;
    return { x: p.x, y: p.y };
  }
}

/** Run a promise without awaiting it; failures are logged, never left unhandled (Construct would crash-dialog). */
export function quiet(p: Promise<unknown> | undefined | null): void {
  p?.catch((e) => console.warn("[CC] async error:", e));
}

/** setInterval whose callback can't throw into the page (Construct treats page errors as crashes). */
export function every(ms: number, fn: () => unknown): ReturnType<typeof setInterval> {
  return setInterval(() => {
    try {
      const r = fn();
      if (r instanceof Promise) quiet(r);
    } catch (e) {
      console.warn("[CC] timer error:", e);
    }
  }, ms);
}

/** Set while Construct Collab itself drives the editor (replaying a collaborator's settings edit):
 *  features that watch the user's activity (locks, typing) ignore what happens meanwhile. */
export const drivingEditor = { active: false };

// ---- Construct's downloads and file pickers, caught in memory ------------------------------------
// Construct saves a file by creating a blob: URL and calling click() on an <a download> (verified
// r506.4: project "Download a copy", Tilemap bar "Save tilemap to ZIP file"), and asks for a file by
// calling click() on a hidden <input type=file> (Load Tilemap dialog). Both are patched once; while a
// catcher is waiting, the file goes to it instead of the user's Downloads / a native file picker.
const downloadCatchers: { ext: string; got: Blob | null }[] = [];
let fileCatcher: ((input: HTMLInputElement) => void) | null = null;
let patchedFiles = false;
function patchFiles() {
  if (patchedFiles) return;
  patchedFiles = true;
  const blobs = new Map<string, Blob>();
  const origURL = URL.createObjectURL;
  URL.createObjectURL = function (obj: Blob | MediaSource) {
    const url = origURL.call(URL, obj);
    if (downloadCatchers.length && obj instanceof Blob) {
      blobs.set(url, obj);
      setTimeout(() => blobs.delete(url), 60_000);
    }
    return url;
  };
  const origAnchor = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const name = this.download?.toLowerCase() ?? "";
    // Newest waiting catcher first; finished or expired ones (kept a few seconds) swallow late or
    // duplicate files so they never reach the user's Downloads.
    const mine = (x: { ext: string }) => !!name && name.endsWith(x.ext);
    const c = downloadCatchers.findLast((x) => !x.got && mine(x)) ?? downloadCatchers.findLast(mine);
    const blob = c && blobs.get(this.href);
    if (c && blob) {
      c.got ??= blob;
      return; // don't save it to the user's Downloads
    }
    return origAnchor.call(this);
  };
  const origInput = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    if (this.type === "file" && fileCatcher) return fileCatcher(this);
    return origInput.call(this);
  };
}

/** Run `trigger` (which makes Construct download a file ending in `ext`) and return that file's blob
 *  instead of saving it. With `retryAfter`, `trigger` runs again whenever nothing has arrived for that
 *  long (one catcher for all tries: a slow first export is still taken). Null if nothing arrived within
 *  `ms`; a file that still arrives in the next few seconds is swallowed, so it never lands in the
 *  user's Downloads. */
export async function catchDownload(ext: string, trigger: () => boolean | Promise<boolean>, ms: number, retryAfter = Infinity): Promise<Blob | null> {
  patchFiles();
  const c = { ext: ext.toLowerCase(), got: null as Blob | null };
  downloadCatchers.push(c);
  try {
    const end = performance.now() + ms;
    while (!c.got && performance.now() < end) {
      if (!(await trigger())) return null;
      for (const next = Math.min(end, performance.now() + retryAfter); !c.got && performance.now() < next; ) await sleep(20);
    }
    return c.got;
  } finally {
    setTimeout(() => { const i = downloadCatchers.indexOf(c); if (i >= 0) downloadCatchers.splice(i, 1); }, 5000);
  }
}

/** Run `open` (which makes Construct ask for a file) and answer with `file` instead of a file picker. */
export async function provideFile(open: () => void, file: File, ms = 1500): Promise<boolean> {
  patchFiles();
  let input: HTMLInputElement | null = null;
  fileCatcher = (i) => void (input = i);
  try {
    open();
    for (const end = performance.now() + ms; !input && performance.now() < end; ) await sleep(20);
  } finally {
    fileCatcher = null;
  }
  const target = input as HTMLInputElement | null;
  if (!target) return false;
  const dt = new DataTransfer();
  dt.items.add(file);
  target.files = dt.files;
  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}
