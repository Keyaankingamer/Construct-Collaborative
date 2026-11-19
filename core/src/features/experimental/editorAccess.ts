// UNVERIFIED_UI adapter boundary: proven selection helpers are reused; the new dialogs and
// dialog routes must be verified live separately. See docs/UNVERIFIED-UI.md.
export interface EditorAccess {
  replaying(): boolean;
  idle(): boolean;
  selectObjectType(name: string): boolean;
  selectInstance(uid: number): Promise<boolean>;
  instancesBar(): Element | null;
  setLayer(uid: number, layout: string, layer: string): Promise<boolean>;
  /** Delete one (already selected) instance through its Instances Bar context menu. */
  eraseInstance(uid: number): Promise<boolean>;
}
