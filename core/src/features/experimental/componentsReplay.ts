/** UNVERIFIED_UI — IMPLEMENTED, NOT LIVE TESTED.
 * Assumptions: dialog IDs/columns/footer/picker in UNVERIFIED_SEL, context menu labels
 * Delete/Rename/Move up, picker commit button Add/Insert/OK. See docs/UNVERIFIED-UI.md.
 * Failures retain the op in PropsReplay's FIFO/Retry queue; missing rows never report success.
 */
import type { CollabClient } from "../../client.js";
import type { ComponentDef, ComponentsOp } from "@cc/shared";
import { SEL, UNVERIFIED_SEL as U } from "../../selectors.js";
import { h, isShown, synthClick } from "../../dom.js";
import { captionSubject, propsSubject } from "../propsLock.js";
import { planComponents, sameComponents, validComponents } from "./componentModel.js";
import type { EditorAccess } from "./editorAccess.js";
import { sameScope, selectScope, settingsScope, type ScopeSubject } from "../settingsScope.js";
import { button, closeOwnedDialog, dragRowAbove, menuAction, openDialog, until, waitOpen } from "./dialogTools.js";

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
  private sessions = new Map<Kind, {
    dialog: Element; objectType: string; before: ComponentDef[]; latest: ComponentDef[];
    /** a layer's or layout's effects instead of an object type's */
    scope?: ScopeSubject;
    renames: { from: string; to: string }[];
    /** a Rename prompt open in this dialog: the name it started with and the table at that moment */
    prompt: { el: Element; from: string; table: ComponentDef[] } | null;
  }>();

  constructor(private client: CollabClient, private access: EditorAccess) {}

  capture() {
    if (!this.client.live || this.access.replaying()) return;
    for (const kind of ["behavior", "effect"] as const) {
      const d = openDialog(dialogSelector(kind));
      const session = this.sessions.get(kind);
      if (d && isShown(d)) {
        const defs = read(d, kind);
        // While a name is being edited in place its cell is empty, so the table doesn't read: still
        // watch the rename, keep the last good list.
        if (session) this.watchRename(session, d, defs);
        if (!defs) continue; // unknown DOM, NOT an empty definition list
        if (session) session.latest = defs;
        else {
          const caption = d.querySelector(SEL.dlgCaption)?.textContent?.trim() ?? "";
          const suffix = /\s+(?:behaviors|behaviours|effects)$/i;
          const objectType = suffix.test(caption) ? captionSubject(caption.replace(suffix, "")) : propsSubject()?.objectType;
          // Only an object type's dialog: a layer's or layout's Effects dialog has the same caption
          // form ("Layer 0 effects") and would be replayed as an object type that doesn't exist.
          if (objectType && propsSubject()?.objectType === objectType) this.sessions.set(kind, { dialog: d, objectType, before: defs, latest: defs, renames: [], prompt: null });
          else if (kind === "effect") {
            // A layer's or layout's Effects dialog ("Layer 0 effects", "Layout 1 effects").
            const sc = settingsScope();
            const name = sc?.scope === "layer" ? sc.layer : sc?.scope === "layout" ? sc.layout : null;
            if (sc && name && caption === `${name} effects`) this.sessions.set(kind, { dialog: d, objectType: "", scope: sc, before: defs, latest: defs, renames: [], prompt: null });
          }
        }
      } else if (session) {
        this.sessions.delete(kind);
        // Never re-read the closed dialog: Construct detaches it and empties its table (verified
        // for instance variables, r506.4), which would publish "remove everything".
        const defs = session.latest;
        const renames = session.renames.filter((r) => defs.some((d) => d.name === r.to));
        if (!sameComponents(session.before, defs) || renames.length)
          this.client.submit({
            k: "type.components", objectType: session.objectType, kind, defs, ...(renames.length ? { renames } : {}),
            ...(session.scope ? { scope: session.scope.scope as "layer" | "layout", layout: session.scope.layout ?? undefined, layer: session.scope.layer ?? undefined } : {}),
          });
      }
    }
  }

  reset() { this.sessions.clear(); }

  /** Rename (row menu → Rename edits the name cell in place, verified r506.4): note the old name
   *  while the editor is open; once it's gone, a table with that name gone and exactly one new name
   *  is a rename. */
  private watchRename(session: NonNullable<ReturnType<UnverifiedComponentsReplay["sessions"]["get"]>>, d: Element, defs: ComponentDef[] | null) {
    const editor = d.querySelector(U.tableEditInput) as HTMLInputElement | null;
    if (editor && !session.prompt) {
      if (session.latest.some((x) => x.name === editor.value)) session.prompt = { el: editor, from: editor.value, table: session.latest };
    } else if (session.prompt && !defs) {
      return; // still editing (or between states): wait for a readable table
    } else if (session.prompt && defs && (!editor || editor !== session.prompt.el)) {
      const { from, table } = session.prompt;
      session.prompt = null;
      const fresh = defs.filter((d) => !table.some((t) => t.name === d.name));
      if (!defs.some((d) => d.name === from) && fresh.length === 1) {
        // a later rename of the same row continues the chain (A → B → C is A → C)
        const prev = session.renames.find((r) => r.to === from);
        if (prev) prev.to = fresh[0].name;
        else session.renames.push({ from, to: fresh[0].name });
      }
    }
  }

  async apply(op: ComponentsOp, current: () => boolean): Promise<boolean> {
    if (!validComponents(op.defs) || !current()) return false;
    const before = propsSubject();
    const beforeScope = before ? null : settingsScope();
    const focus = document.activeElement as HTMLElement | null;
    const owned = new Set<Element>();
    const hide = h("style", {}, `${dialogSelector(op.kind)}, ${pickerSelector(op.kind)}, ${SEL.inputDialog}, ${SEL.menuRoot} { opacity: 0 !important; }`);
    document.head.append(hide);
    let ok = false;
    let cleaned = true;
    try {
      if (op.scope) {
        if (!(await selectScope({ scope: op.scope, layout: op.layout ?? null, layer: op.layer ?? null }))) return false;
      } else if ((propsSubject()?.objectType !== op.objectType && !this.access.selectObjectType(op.objectType)) ||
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
      const rename = async (from: string, to: string) => {
        const target = cell(from);
        if (!target || !(await menuAction(target, "Rename", current))) return false;
        // The name cell turns into an input (in place); Enter commits.
        let input: HTMLInputElement | null = null;
        if (!(await until(() => !!(input = d.querySelector(U.tableEditInput) as HTMLInputElement | null), current))) return false;
        input!.value = to;
        input!.dispatchEvent(new Event("input", { bubbles: true }));
        for (const t of ["keydown", "keypress", "keyup"])
          input!.dispatchEvent(new KeyboardEvent(t, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        return until(() => !!cell(to) && !d.querySelector(U.tableEditInput), current);
      };
      // Renames first, in place: deleting and re-adding would lose the behavior's settings.
      for (const r of op.renames ?? []) {
        const list = read(d, op.kind);
        if (!list) return false;
        if (!list.some((x) => x.name === r.from) || list.some((x) => x.name === r.to)) continue;
        if (!(await rename(r.from, r.to))) return false;
      }
      const renamed = read(d, op.kind);
      if (!renamed) return false;
      const plan = planComponents(renamed, op.defs);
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
        if (added!.name !== def.name && !(await rename(added!.name, def.name))) return false;
      }
      // Order matters (effects are a pipeline; behaviors run in order). Construct reorders rows by
      // dragging them (there is no Move up item): drag each row into place, top to bottom.
      for (let to = 0; to < op.defs.length; to++) {
        const list = read(d, op.kind);
        if (!list) return false;
        const from = list.findIndex((x) => x.name === op.defs[to].name);
        if (from === to) continue;
        if (from < to) return false;
        const rows = [...d.querySelectorAll(U.componentRows)];
        if (!rows[from] || !rows[to] || !current()) return false;
        await dragRowAbove(rows[from], rows[to]);
        if (!(await until(() => read(d, op.kind)?.findIndex((x) => x.name === op.defs[to].name) === to, current))) return false;
      }
      const final = read(d, op.kind);
      ok = current() && !!final && sameComponents(final, op.defs);
    } finally {
      for (const d of [...owned].reverse()) if (!(await closeOwnedDialog(d))) cleaned = false;
      hide.remove();
      if (current()) {
        if (before?.uid !== undefined) await this.access.selectInstance(before.uid);
        else if (before) this.access.selectObjectType(before.objectType);
        else if (beforeScope && !sameScope(settingsScope(), beforeScope)) await selectScope(beforeScope);
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      }
    }
    return ok && cleaned;
  }
}
