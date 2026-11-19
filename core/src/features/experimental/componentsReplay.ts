/** UNVERIFIED_UI — IMPLEMENTED, NOT LIVE TESTED.
 * Assumptions: dialog IDs/columns/footer/picker in UNVERIFIED_SEL, context menu labels
 * Delete/Rename/Move up, picker commit button Add/Insert/OK. See docs/UNVERIFIED-UI.md.
 * Failures retain the op in PropsReplay's FIFO/Retry queue; missing rows never report success.
 */
import type { CollabClient } from "../../client.js";
import type { ComponentDef, ComponentsOp } from "@cc/shared";
import { SEL, UNVERIFIED_SEL as U } from "../../selectors.js";
import { h, isShown, synthClick } from "../../dom.js";
import { propsSubject } from "../propsLock.js";
import { planComponents, sameComponents, validComponents } from "./componentModel.js";
import type { EditorAccess } from "./editorAccess.js";
import { button, closeOwnedDialog, menuAction, openDialog, until, waitOpen } from "./dialogTools.js";

type Kind = ComponentsOp["kind"];
const dialogSelector = (kind: Kind) => kind === "behavior" ? U.behaviorsDialog : U.effectsDialog;
const pickerSelector = (kind: Kind) => kind === "behavior" ? U.behaviorPicker : U.effectPicker;

function read(d: Element, kind: Kind): ComponentDef[] | null {
  const table = d.querySelector(U.componentTable);
  if (!table) return null;
  const defs = [...table.querySelectorAll(U.componentRows)].map((r) => ({
    name: r.querySelector(U.componentName)?.textContent?.trim() ?? "",
    addon: r.querySelector(kind === "behavior" ? U.behaviorAddon : U.effectAddon)?.textContent?.trim() ?? "",
  }));
  return validComponents(defs) ? defs : null;
}

export class UnverifiedComponentsReplay {
  private sessions = new Map<Kind, { dialog: Element; objectType: string; before: ComponentDef[]; latest: ComponentDef[] }>();

  constructor(private client: CollabClient, private access: EditorAccess) {}

  capture() {
    if (!this.client.live || this.access.replaying()) return;
    for (const kind of ["behavior", "effect"] as const) {
      const d = openDialog(dialogSelector(kind));
      const session = this.sessions.get(kind);
      if (d && isShown(d)) {
        const defs = read(d, kind);
        if (!defs) continue; // unknown DOM, NOT an empty definition list
        if (session) session.latest = defs;
        else {
          const caption = d.querySelector(SEL.dlgCaption)?.textContent?.trim() ?? "";
          const suffix = /\s+(?:behaviors|behaviours|effects)$/i;
          const objectType = suffix.test(caption) ? caption.replace(suffix, "") : propsSubject()?.objectType;
          if (objectType) this.sessions.set(kind, { dialog: d, objectType, before: defs, latest: defs });
        }
      } else if (session) {
        this.sessions.delete(kind);
        // Never re-read the closed dialog: Construct detaches it and empties its table (verified
        // for instance variables, r506.4), which would publish "remove everything".
        const defs = session.latest;
        if (!sameComponents(session.before, defs)) this.client.submit({ k: "type.components", objectType: session.objectType, kind, defs });
      }
    }
  }

  reset() { this.sessions.clear(); }

  async apply(op: ComponentsOp, current: () => boolean): Promise<boolean> {
    if (!validComponents(op.defs) || !current()) return false;
    const before = propsSubject();
    const focus = document.activeElement as HTMLElement | null;
    const owned = new Set<Element>();
    const hide = h("style", {}, `${dialogSelector(op.kind)}, ${pickerSelector(op.kind)}, ${SEL.inputDialog}, ${SEL.menuRoot} { opacity: 0 !important; }`);
    document.head.append(hide);
    let ok = false;
    let cleaned = true;
    try {
      if ((propsSubject()?.objectType !== op.objectType && !this.access.selectObjectType(op.objectType)) ||
        propsSubject()?.objectType !== op.objectType) return false;
      const link = document.querySelector(`${SEL.propertiesBar} ${op.kind === "behavior" ? U.behaviorsLink : U.effectsLink}`) as HTMLElement | null;
      if (!link) return false;
      link.click();
      const d = await waitOpen(dialogSelector(op.kind), current);
      if (!d) return false;
      owned.add(d);
      const have = read(d, op.kind);
      if (!have) return false;
      const cell = (name: string) => [...d.querySelectorAll(U.componentRows)]
        .find((r) => r.querySelector(U.componentName)?.textContent?.trim() === name)?.querySelector(U.componentName) ?? null;
      const plan = planComponents(have, op.defs);
      for (const old of plan.remove) {
        const target = cell(old.name);
        if (!target || !(await menuAction(target, "Delete", current)) ||
          !(await until(() => { const list = read(d, op.kind); return !!list && !list.some((x) => x.name === old.name); }, current))) return false;
      }
      for (const def of plan.add) {
        if (!current()) return false;
        const prior = read(d, op.kind);
        if (!prior) return false;
        const add = d.querySelector(U.componentAdd) as HTMLElement | null;
        if (!add) return false;
        add.click();
        const picker = await waitOpen(pickerSelector(op.kind), current);
        if (!picker) return false;
        owned.add(picker);
        const searches = picker.querySelectorAll(U.pickerSearch);
        if (searches.length === 1) {
          const input = searches[0] as HTMLInputElement;
          input.value = def.addon;
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        let choice: Element | undefined;
        if (!(await until(() => {
          const matches = [...picker.querySelectorAll(U.pickerItem)].filter((i) => i.querySelector(U.pickerItemText)?.textContent?.trim() === def.addon);
          choice = matches.length === 1 ? matches[0] : undefined;
          return !!choice;
        }, current))) return false;
        synthClick(choice!);
        const commit = button(picker, /^(add|insert|ok)$/i);
        if (!commit || !current()) return false;
        commit.click();
        if (!(await until(() => !picker.hasAttribute("open") || !picker.isConnected, current))) return false;
        let added: ComponentDef | undefined;
        if (!(await until(() => {
          const list = read(d, op.kind);
          const fresh = list?.filter((x) => !prior.some((y) => y.name === x.name));
          added = fresh?.length === 1 && fresh[0].addon === def.addon ? fresh[0] : undefined;
          return !!added;
        }, current))) return false;
        if (added!.name !== def.name) {
          const target = cell(added!.name);
          if (!target || !(await menuAction(target, "Rename", current))) return false;
          const prompt = await waitOpen(SEL.inputDialog, current);
          if (!prompt) return false;
          owned.add(prompt);
          const inputs = prompt.querySelectorAll(U.nameInput);
          if (inputs.length !== 1) return false;
          const input = inputs[0] as HTMLInputElement;
          input.value = def.name;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          const accept = button(prompt, /^ok$/i);
          if (!accept || !current()) return false;
          accept.click();
          if (!(await until(() => !!cell(def.name), current))) return false;
        }
      }
      // Effects are ordered: adding in the middle must not silently change the effect pipeline.
      for (let to = 0; to < op.defs.length; to++) {
        let list = read(d, op.kind);
        if (!list) return false;
        let from = list.findIndex((x) => x.name === op.defs[to].name);
        if (from < to) return false;
        while (from > to) {
          const target = cell(op.defs[to].name);
          const oldIndex = from;
          if (!target || !(await menuAction(target, "Move up", current)) || !(await until(() => {
            list = read(d, op.kind);
            return !!list && list.findIndex((x) => x.name === op.defs[to].name) === oldIndex - 1;
          }, current))) return false;
          from--;
        }
      }
      const final = read(d, op.kind);
      ok = current() && !!final && sameComponents(final, op.defs);
    } finally {
      for (const d of [...owned].reverse()) if (!(await closeOwnedDialog(d))) cleaned = false;
      hide.remove();
      if (current()) {
        if (before?.uid !== undefined) await this.access.selectInstance(before.uid);
        else if (before) this.access.selectObjectType(before.objectType);
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      }
    }
    return ok && cleaned;
  }
}
