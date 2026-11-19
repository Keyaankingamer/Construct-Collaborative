// Delete only a verified single selection, and report success only after the SDK confirms the
// instance is gone. The adapter uses the Instances Bar item's own context menu: a Delete *key*
// goes to whichever pane Construct considers active (it once asked to delete a whole layer).
export interface DeleteTarget { uid: number; layout: string; objectType: string }
export interface DeleteAdapter {
  find(uid: number): DeleteTarget | null;
  select(uid: number): boolean | Promise<boolean>;
  selected(): { uid?: number; objectType: string } | null;
  erase(uid: number): void | Promise<unknown>;
  wait(): Promise<void>;
}

export async function deleteThroughSelection(uid: number, layout: string, adapter: DeleteAdapter): Promise<boolean> {
  try {
    const target = adapter.find(uid);
    if (!target) return true; // idempotent: already deleted
    if (target.uid !== uid || target.layout !== layout || !(await adapter.select(uid))) return false;
    const selected = adapter.selected();
    if (selected?.uid !== uid || selected.objectType !== target.objectType) return false;
    const check = adapter.find(uid);
    if (check?.layout !== layout || check.objectType !== target.objectType) return false;
    await adapter.erase(uid);
    for (let i = 0; i < 5 && adapter.find(uid); i++) await adapter.wait();
    return !adapter.find(uid);
  } catch {
    return false;
  }
}
