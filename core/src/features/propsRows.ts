// Properties bar rows: find a row by (section, label, nth), read and set its control. Shared by the
// settings replays (propsReplay.ts) and layer sync (layers.ts).
import { SEL } from "../selectors.js";

export type RowRef = { section: string; label: string; nth: number };

/** Find the properties-bar row (section title, label, nth occurrence) and its control. */
export function findRow(ref: RowRef): HTMLElement | null {
  const bar = document.querySelector(SEL.propertiesBar);
  if (!bar) return null;
  let section = "";
  let n = 0;
  for (const row of bar.querySelectorAll(SEL.propRow)) {
    if (row.classList.contains("propertyGroup")) {
      section = sectionTitle(row);
      n = 0;
      continue;
    }
    if (section !== ref.section || rowLabel(row) !== ref.label) continue;
    if (n++ === ref.nth) return row as HTMLElement;
  }
  return null;
}

export function sectionTitle(row: Element): string {
  return (row.querySelector(SEL.propName)?.textContent || row.textContent || "").trim();
}
export function rowLabel(row: Element): string {
  return row.querySelector(SEL.propName)?.textContent?.trim() ?? "";
}

/** Which row (section, label, nth) an element inside the properties bar belongs to. */
export function rowRefOf(el: Element): RowRef | null {
  const row = el.closest(SEL.propRow);
  const bar = el.closest(SEL.propertiesBar);
  if (!row || !bar || row.classList.contains("propertyGroup")) return null;
  let section = "";
  let n = 0;
  for (const r of bar.querySelectorAll(SEL.propRow)) {
    if (r.classList.contains("propertyGroup")) {
      section = sectionTitle(r);
      n = 0;
      continue;
    }
    if (r === row) return { section, label: rowLabel(row), nth: n };
    if (rowLabel(r) === rowLabel(row)) n++;
  }
  return null;
}


export function controlValue(c: Element): string | boolean | null {
  if (c instanceof HTMLInputElement) return c.type === "checkbox" ? c.checked : c.value;
  if (c instanceof HTMLSelectElement || c instanceof HTMLTextAreaElement) return c.value;
  return null;
}

export function setControl(c: Element, v: string | boolean): boolean {
  if (c instanceof HTMLInputElement && c.type === "checkbox") {
    if (c.checked !== !!v) c.click();
    return true;
  }
  if (c instanceof HTMLInputElement || c instanceof HTMLSelectElement || c instanceof HTMLTextAreaElement) {
    if (c instanceof HTMLSelectElement && ![...c.options].some((o) => o.value === String(v))) return false;
    c.value = String(v);
    c.dispatchEvent(new Event("input", { bubbles: true }));
    c.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  return false;
}
