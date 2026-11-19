// UNVERIFIED_UI: shared helpers for the new dialog routes; selectors are kept in selectors.ts.
import { SEL } from "../../selectors.js";
import { sleep, synthClick, synthKey } from "../../dom.js";

export function openDialog(selector: string): Element | null {
  return [...document.querySelectorAll(selector)].find((d) => d.hasAttribute("open")) ?? null;
}
export async function waitOpen(selector: string, current: () => boolean, ms = 1800): Promise<Element | null> {
  const end = performance.now() + ms;
  while (current()) {
    const d = openDialog(selector);
    if (d) return d;
    if (performance.now() >= end) return null;
    await sleep(30);
  }
  return null;
}
export async function until(test: () => boolean, current: () => boolean, ms = 1500): Promise<boolean> {
  const end = performance.now() + ms;
  while (current()) {
    if (test()) return true;
    if (performance.now() >= end) return false;
    await sleep(30);
  }
  return false;
}
export function button(d: Element, label: RegExp): HTMLElement | null {
  return [...d.querySelectorAll(SEL.dialogButton)].find((b) => label.test(b.textContent?.trim() ?? "")) as HTMLElement | undefined ?? null;
}
export async function closeOwnedDialog(d: Element | null): Promise<boolean> {
  if (!d?.isConnected || !d.hasAttribute("open")) return true;
  const close = d.querySelector(SEL.dialogClose) as HTMLElement | null;
  if (close) close.click();
  else {
    const cancel = button(d, /^(cancel|close)$/i);
    if (cancel) cancel.click();
    else synthKey(d, "Escape", "Escape", 27);
  }
  return until(() => !d.isConnected || !d.hasAttribute("open"), () => true);
}
/** Drag a table row (a dialog's, never the layout view's) to just above another row, with a
 *  synthetic pointer sequence. Construct's ui-table reorders on it (verified r506.4: behaviors). */
export async function dragRowAbove(src: Element, dst: Element, where: "above" | "onto" = "above") {
  const a = src.getBoundingClientRect(), b = dst.getBoundingClientRect();
  // "onto" the middle of a Layers bar item nests the layer inside it (verified r506.4)
  const x = a.x + Math.min(100, a.width / 2), y1 = a.y + a.height / 2, y2 = where === "onto" ? b.y + b.height / 2 : b.y + 4;
  const o = (y: number, buttons: number) => ({ bubbles: true, cancelable: true, composed: true, button: 0, buttons, clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType: "mouse" });
  src.dispatchEvent(new PointerEvent("pointerdown", o(y1, 1)));
  src.dispatchEvent(new MouseEvent("mousedown", o(y1, 1)));
  for (let i = 1; i <= 10; i++) {
    const y = y1 + ((y2 - y1) * i) / 10;
    const t = document.elementFromPoint(x, y) ?? document.body;
    t.dispatchEvent(new PointerEvent("pointermove", o(y, 1)));
    t.dispatchEvent(new MouseEvent("mousemove", o(y, 1)));
    await sleep(25);
  }
  const t = document.elementFromPoint(x, y2) ?? document.body;
  t.dispatchEvent(new PointerEvent("pointerup", o(y2, 0)));
  t.dispatchEvent(new MouseEvent("mouseup", o(y2, 0)));
}
export async function menuAction(cell: Element, label: string, current: () => boolean): Promise<boolean> {
  if (!current()) return false;
  const r = cell.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, composed: true, button: 2, buttons: 2, clientX: r.x + 8, clientY: r.y + r.height / 2 };
  cell.dispatchEvent(new MouseEvent("contextmenu", init));
  let item: Element | undefined;
  if (!(await until(() => {
    item = [...document.querySelectorAll(SEL.menuItem)].find((m) =>
      m.querySelector(SEL.menuItemText)?.textContent?.trim() === label && (m as HTMLElement).offsetParent !== null);
    return !!item;
  }, current))) return false;
  await sleep(300);
  if (!current() || !item?.isConnected) return false;
  synthClick(item);
  return true;
}
