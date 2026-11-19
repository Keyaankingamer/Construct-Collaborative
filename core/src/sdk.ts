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
export interface SdkObjectType {
  GetName(): string;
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
  GetInstanceByUID(uid: number): unknown;
}

export interface SdkBridge {
  project: SdkProject;
  version: string;
}

export function getSdk(): SdkBridge | null {
  const b = (globalThis as { __constructCollabSDK?: SdkBridge }).__constructCollabSDK;
  return b?.project ? b : null;
}
