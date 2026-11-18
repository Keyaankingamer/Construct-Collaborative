// Small DOM helpers: synthetic input, clipboard events, waiting, hashing.

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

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
export function synthClick(el: Element, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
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
    private tauMs = 45,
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
