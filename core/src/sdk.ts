// Access to Construct's editor SDK through the "Construct Collab" bridge addon (addon/).
// The addon's editor script publishes the project's IProject on globalThis.__constructCollabSDK.
// Without the addon, layout and image sync are unavailable (presence + event sync still work).

export interface SdkQuad {
  getTlx(): number; getTly(): number; getTrx(): number; getTry(): number;
  getBrx(): number; getBry(): number; getBlx(): number; getBly(): number;
}
export interface SdkWorldInstance {
  GetUID(): number;
  GetX(): number; GetY(): number; SetXY(x: number, y: number): void;
  GetWidth(): number; GetHeight(): number; SetSize(w: number, h: number): void;
  GetAngle(): number; SetAngle(a: number): void;
  GetOpacity?(): number; SetOpacity?(o: number): void;
  GetZ?(): number; SetZ?(z: number): void;
  GetDepth?(): number; SetDepth?(d: number): void;
  GetQuaternion?(): ArrayLike<number>; SetQuaternion?(x: number, y: number, z: number, w: number): void;
  GetOriginX?(): number; GetOriginY?(): number; SetOrigin?(x: number, y: number): void;
  GetQuad(): SdkQuad;
  /** own + layer Z elevation (verified r506.4) */
  GetTotalZElevation?(): number;
  GetPropertyValue?(id: string): unknown;
  SetPropertyValue?(id: string, v: unknown): void;
  GetLayout(): SdkLayout | null;
  GetLayer?(): SdkLayer | null;
  GetObjectType(): SdkObjectType;
}
export interface SdkLayer {
  GetName(): string;
}
export interface SdkLayout {
  GetName(): string;
  GetAllLayers(): SdkLayer[];
}
export interface SdkAnimationFrame {
  GetBlob(): Promise<Blob> | Blob;
  ReplaceBlobAndDecode(b: Blob): Promise<void>;
  GetDuration(): number; SetDuration(d: number): void;
  GetOriginX(): number; SetOriginX(v: number): void;
  GetOriginY(): number; SetOriginY(v: number): void;
  GetImagePoints(): { GetName(): string; GetX(): number; GetY(): number }[];
  AddImagePoint?(name: string, x: number, y: number): unknown;
  GetCollisionPoly(): { IsDefault(): boolean; GetPoints(): number[]; SetPoints(p: number[]): void; Reset(): void };
  Delete(): void;
}
export interface SdkAnimation {
  GetName(): string;
  GetFrames(): SdkAnimationFrame[];
  AddFrame(blob: Blob, w?: number, h?: number): Promise<SdkAnimationFrame>;
  GetSpeed(): number; SetSpeed(v: number): void;
  IsLooping(): boolean; SetLooping(v: boolean): void;
  IsPingPong(): boolean; SetPingPong(v: boolean): void;
  GetRepeatCount(): number; SetRepeatCount(v: number): void;
  GetRepeatTo(): number; SetRepeatTo(v: number): void;
  Delete(): void;
}
export interface SdkContainer {
  GetMembers(): SdkObjectType[];
  GetSelectMode(): string; SetSelectMode(m: string): void;
  RemoveObjectType(t: SdkObjectType): void;
}
export interface SdkObjectClass {
  GetName(): string;
  Delete(): void;
}
export interface SdkFamily extends SdkObjectClass {
  GetMembers(): SdkObjectType[];
  SetMembers(m: SdkObjectType[]): void;
}
export interface SdkObjectType {
  GetName(): string;
  IsInContainer?(): boolean | null;
  GetContainer?(): SdkContainer | null;
  /** all its members, this type included (at least 2, verified r506.4) */
  CreateContainer?(types: SdkObjectType[]): SdkContainer;
  GetAllInstances(): unknown[];
  CreateWorldInstance?(layer: SdkLayer): unknown;
  GetAnimations?(): SdkAnimation[] | null;
  AddAnimation?(name: string, blob: Blob, w?: number, h?: number): Promise<SdkAnimation>;
  GetImage?(): SdkAnimationFrame | null;
}
export interface SdkProjectFile {
  GetName(): string;
  /** e.g. "icons/icon-16.png", "media/jump.webm", "fonts/x.woff2", "readme.txt" (r506.4) */
  GetPath(): string;
  GetBlob(): Promise<Blob> | Blob;
}
export interface SdkProject {
  GetName(): string;
  GetProjectFileByName(name: string): SdkProjectFile | null;
  /** kind: general | sound | music | video | font | icon | script; path relative to the kind's root */
  AddOrReplaceProjectFile(blob: Blob, path: string, kind?: string): void;
  GetObjectTypeByName(n: string): SdkObjectType | null;
  GetFamilyByName?(n: string): SdkFamily | null;
  GetObjectClassByName?(n: string): SdkObjectClass | null;
  CreateObjectType?(pluginId: string, name: string): Promise<SdkObjectType>;
  CreateFamily?(name: string, members: SdkObjectType[]): SdkFamily;
  GetInstanceByUID(uid: number): unknown;
}

export interface SdkBridge {
  project: SdkProject;
  version: string;
}

/** Object types still being created through IProject.CreateObjectType. Construct can already find
 *  them by name, but an instance made before it finishes (its default image loads first) crashes
 *  the editor ("object type has no animations" / "animation frame has no content", verified r506.4). */
const creatingTypes = new Set<string>();
export function typeCreating(name: string, on: boolean) {
  if (on) creatingTypes.add(name);
  else creatingTypes.delete(name);
}
/** The type exists and is safe to make instances of / give images to. */
export function typeReady(name: string): boolean {
  return !creatingTypes.has(name) && !!getSdk()?.project.GetObjectTypeByName(name);
}

export function getSdk(): SdkBridge | null {
  const b = (globalThis as { __constructCollabSDK?: SdkBridge }).__constructCollabSDK;
  return b?.project ? b : null;
}
