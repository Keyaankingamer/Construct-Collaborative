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
