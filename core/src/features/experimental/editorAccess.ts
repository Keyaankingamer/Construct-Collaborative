// UNVERIFIED_UI adapter boundary: proven selection helpers are reused; the new dialogs and
// tilemap copy/paste routes must be verified separately. See docs/UNVERIFIED-UI.md.
export interface EditorAccess {
  replaying(): boolean;
  idle(): boolean;
  selectObjectType(name: string): boolean;
  selectInstance(uid: number): boolean;
  instancesBar(): Element | null;
  setLayer(uid: number, layout: string, layer: string): boolean;
}
