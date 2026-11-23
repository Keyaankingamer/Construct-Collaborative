// Wire protocol shared by the extension core, the relay server and RoomCore.
// See docs/ARCHITECTURE.md §12. Bump PROTOCOL_VERSION on any breaking change.
import type { SheetDigest } from "./digest.js";

export const PROTOCOL_VERSION = 1;
export const CORE_VERSION = "0.4.6";
export const DEFAULT_MAX_MEMBERS = 5;
export const DEFAULT_PORT = 47800;

/** Construct 3 account tier as detected from the editor UI. */
export type C3Edition = "guest" | "free" | "paid" | "unknown";

/** A collab identity. Deliberately NOT tied to the Construct account (owner decision). */
export interface UserProfile {
  id: string;
  name: string;
  /** Requested colour (hex). Server may assign a different one if taken. */
  color?: string;
}

export interface ClientInfo {
  c3Release: string; // e.g. "r506.4"
  edition: C3Edition;
  coreVersion: string;
  caps: string[]; // enabled feature flags, e.g. ["presence", "events", "layout", "images"]
}

/** Tree path of an event row inside a sheet: index among siblings at each nesting level. */
export type Path = number[];

export type DocKind = "layout" | "eventsheet" | "other";
export interface DocRef {
  kind: DocKind;
  name: string;
}

export type Cursor =
  | { space: "layout"; layout: string; x: number; y: number }
  | { space: "eventsheet"; sheet: string; path: Path | null; fx: number; fy: number }
  | null;

export interface TypingState {
  sheet: string;
  anchor: Path | null;
  mode: "condition" | "action" | "edit" | "other";
  stage: "object" | "ace" | "params" | "edit";
  /** stage "edit": what is being edited, e.g. "group", "global variable", "comment" */
  what?: string;
  objectName?: string;
  aceName?: string;
  params?: string[];
}

export interface Presence {
  doc?: DocRef | null;
  openDocs?: DocRef[];
  cursor?: Cursor;
  /** quads: per selected instance, [tlx,tly,trx,try,brx,bry,blx,bly] in layout coordinates;
   *  zs: each instance's total Z elevation (it's drawn in perspective; older clients omit it). */
  selLayout?: { layout: string; uids: number[]; quads?: number[][]; zs?: number[]; layers?: string[] } | null;
  /** Object settings being edited (properties bar / its dialogs): others' properties bar is locked. */
  editingProps?: { objectType: string; uid: number | null } | null;
  /** Event rows being dragged to a new place in an event sheet (shown to others while it lasts). */
  evDrag?: { sheet: string; paths: Path[] } | null;
  /** Box selection being dragged on a layout (two corners, layout coordinates). */
  marquee?: { layout: string; x1: number; y1: number; x2: number; y2: number } | null;
  selEvents?: { sheet: string; paths: Path[] } | null;
  typing?: TypingState | null;
  editingImagesOf?: string | null;
  /** Digest of the event sheet this member has open (drift detection, see digest.ts). */
  sheetDigest?: SheetDigest | null;
  /** Digest of the layout this member has open (D17): hash of its instances at server seq `seq`. */
  layoutDigest?: { layout: string; seq: number; hash: string; count: number } | null;
  idle?: boolean | null;
  /** Sync-before-preview: id of this member's open request. Everyone else pushes their unsent
   *  changes, then answers with `syncAck` = that id (core/src/features/previewSync.ts). */
  syncReq?: string | null;
  syncAck?: string | null;
}

export interface Transform {
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  opacity?: number;
  /** own Z elevation (owner round 8: dragged in 3D or typed in the Position row) */
  z?: number;
  /** 3D shapes' depth */
  depth?: number;
  /** 3D rotation as a quaternion (3D objects; 2D objects follow `angle`) */
  qx?: number;
  qy?: number;
  qz?: number;
  qw?: number;
  /** origin (fraction of the size) for objects whose origin is per instance */
  ox?: number;
  oy?: number;
}

export interface FrameData {
  blob: string; // sha-256 hash of PNG, fetched via blob.get
  duration: number;
  originX: number;
  originY: number;
  imagePoints: { name: string; x: number; y: number }[];
  collisionPoly: number[] | null; // flat [x0,y0,x1,y1,...] normalised, null = default
}
export interface AnimData {
  name: string;
  speed: number;
  loop: boolean;
  pingPong: boolean;
  repeatCount: number;
  repeatTo: number;
  frames: FrameData[];
}

/** C3 clipboard items ({"is-c3-clipboard-data":true,"type":"events","items":[...]}). Opaque to us. */
export type EventItems = unknown[];

export type EventOp =
  | { k: "ev.insert"; sheet: string; path: Path; items: EventItems }
  | { k: "ev.delete"; sheet: string; path: Path; count: number }
  /** headerOnly: only the row itself changed (a group's title/description, a variable), not its
   *  children; items then carry no children and receivers edit the row in place (D27). */
  | { k: "ev.replace"; sheet: string; path: Path; items: EventItems; headerOnly?: boolean }
  | { k: "ev.sheetReplace"; sheet: string; items: EventItems };

export type InstanceOp =
  | { k: "inst.transform"; layout: string; gid: string; t: Partial<Transform> }
  | { k: "inst.layer"; layout: string; gid: string; layer: string }
  | { k: "inst.props"; layout: string; gid: string; props: Record<string, unknown> }
  | { k: "inst.create"; layout: string; layer: string; gid: string; objectType: string; t: Transform; props?: Record<string, unknown> }
  | { k: "inst.delete"; layout: string; gid: string }
  /** a layer's instances, bottom → top, after someone changed their Z order (owner round 8) */
  | { k: "inst.zorder"; layout: string; layer: string; gids: string[] }
  /** Host's full view of a layout, sent when copies differ (late join / drift, D17). */
  | { k: "inst.snapshot"; layout: string; insts: SnapshotInst[] };

/** An instance's settings only the layout view could change (owner round 14, D77): its place in the
 *  hierarchy (scene graph; instance references as gids), mesh, editor visibility, lock and its entry
 *  in the instance tree, as Construct saves them. Absent fields are "none". */
export interface InstanceExtras {
  sceneGraph?: unknown;
  mesh?: unknown;
  folder?: unknown;
  showing: boolean;
  locked: boolean;
}
export type ExtrasOp = { k: "extras.set"; layout: string; gid: string; extras: InstanceExtras };

export interface SnapshotInst {
  gid: string;
  objectType: string;
  layer: string;
  t: Transform;
  props?: Record<string, unknown>;
}

export type ImageOp = { k: "img.replace"; objectType: string; animations: AnimData[] };

/** Object types and families live (owner round 8, D56). */
export type TypeOp =
  | { k: "type.create"; name: string; pluginId: string; /** objects with no layout instances (Array, Dictionary…; single-global plugins): their one instance's UID (sync audit) */ instanceUid?: number }
  | { k: "type.delete"; name: string }
  | { k: "type.rename"; from: string; to: string }
  | { k: "type.family"; name: string; members: string[] };
/** Every container (its object types, sorted, and select mode) after one changed. */
export interface ContainersOp { k: "type.containers"; containers: { members: string[]; selectMode: string }[] }

export type NoticeOp = { k: "struct.notice"; what: string };

/** Project items live (owner round 14, D75/D76): layouts, event sheets, timelines, flowcharts.
 *  `data` is the item as Construct's own Project Bar Copy writes it (clipboard JSON); `json` a
 *  timeline's or flowchart's contents as saved in the project, without one person's view fields. */
export type ItemOp =
  | { k: "item.add"; kind: "layout" | "eventSheet" | "timeline" | "flowchart" | "model3d"; name: string; data: string; /** the sender's folder for it ("" or absent = the root) */ folder?: string }
  | { k: "item.rename"; kind: "layout" | "eventSheet" | "timeline" | "flowchart" | "model3d"; from: string; to: string }
  | { k: "item.delete"; kind: "layout" | "eventSheet" | "timeline" | "flowchart" | "model3d"; name: string }
  | { k: "item.content"; kind: "timeline" | "flowchart" | "ease"; name: string; json: unknown }
  /** Project Bar folders (D80); paths below the kind's root folder, "/"-separated ("" = the root). */
  | { k: "item.folderAdd"; kind: FolderKind; path: string }
  | { k: "item.folderRename"; kind: FolderKind; from: string; to: string }
  | { k: "item.folderDelete"; kind: FolderKind; path: string }
  | { k: "item.move"; kind: FolderKind; name: string; folder: string };
export type FolderKind = "layout" | "eventSheet" | "timeline" | "flowchart" | "objectType" | "family" | "script" | "sound" | "music" | "video" | "font" | "icon" | "general" | "model3d";

/** A properties-bar edit replayed on everyone's editor (D30): row = section title + label + nth
 *  occurrence; target = an instance (layout + gid) or, with gid null, the object type itself. */
/** Settings that aren't an object's: the project's, a layout's or a layer's (owner round 5). */
/** "file": a project file's own settings (e.g. a script's Purpose); then `layout` is the file's name and
 *  `layer` its kind (sync audit). */
export type SettingScope = "project" | "layout" | "layer" | "file";

export interface PropsSetOp {
  k: "props.set";
  /** "" for scoped settings */
  objectType: string;
  /** set for project / layout / layer settings; then `layout` (layout, layer) and `layer` say which */
  scope?: SettingScope;
  layer?: string | null;
  layout: string | null;
  gid: string | null;
  section: string;
  label: string;
  nth: number;
  value: string | boolean;
}

/** An object type's instance variable definitions after someone edited them (full list, D31). */
export interface IvarDef {
  name: string;
  type: string; // "Number" | "String" | "Boolean" (as the dialog shows it)
  initial: string;
  show: boolean;
  description: string;
}
export interface IvarsOp {
  k: "type.ivars";
  objectType: string;
  defs: IvarDef[];
  /** Observed, committed name edits, in order. Never infer these from a list diff. */
  renames?: IvarRename[];
}
export interface IvarRename { from: string; to: string }

/** UNVERIFIED_UI: ordered behavior/effect definitions captured from their editor dialogs. */
export interface ComponentDef { name: string; addon: string }
export interface ComponentsOp {
  k: "type.components";
  objectType: string;
  kind: "behavior" | "effect";
  defs: ComponentDef[];
  /** renames made in the dialog (Rename keeps a behavior's settings; delete + add wouldn't) */
  renames?: { from: string; to: string }[];
  /** a layer's or layout's effects (owner round 6): then objectType is "" */
  scope?: "layer" | "layout";
  layout?: string;
  layer?: string;
}
/** Tiles painted on one tilemap instance (HANDOFF D37). Tile values are TMX gids as Construct's
 *  "Save tilemap to ZIP file" writes them: 0 = empty, else tile index + 1, plus flip/rotate flag bits. */
export interface TilemapOp {
  k: "inst.tilemap";
  objectType: string;
  layout: string;
  gid: string;
  /** the sender's map size in tiles; indexes below are y * w + x */
  w: number;
  h: number;
  /** changed cells, flat [index, tile, index, tile…] */
  cells?: number[];
  /** the whole map (row-major, w * h values), sent when the sender has nothing to diff against */
  tiles?: number[];
}
/** Largest tilemap (in cells) that is synced. */
export const TILEMAP_MAX_CELLS = 1 << 20;

/** Project file folders synced live (owner round 5): the AddOrReplaceProjectFile kinds. */
export type FileKind = "general" | "sound" | "music" | "video" | "font" | "icon" | "script";
export const FILE_KINDS: readonly FileKind[] = ["general", "sound", "music", "video", "font", "icon", "script"];
/** A project file added / replaced (content in the blob store under `hash`) or deleted. */
export type FileOp =
  | { k: "file.put"; kind: FileKind; name: string; path: string; hash: string; size: number; mime: string }
  | { k: "file.delete"; kind: FileKind; name: string };

/** A layout's layers changed (owner round 5). `layers` is the full list afterwards, bottom → top
 *  (ILayout.GetAllLayers order); the rest says what changed, so concurrent additions elsewhere survive. */
export interface LayersOp {
  k: "layout.layers";
  layout: string;
  layers: string[];
  added: string[];
  deleted: string[];
  renames: { from: string; to: string }[];
  /** sub-layer nesting afterwards: layer → parent (top-level layers absent); omitted when unknown */
  parents?: Record<string, string>;
}

export type Op = EventOp | InstanceOp | ExtrasOp | ImageOp | NoticeOp | ItemOp | PropsSetOp | IvarsOp | ComponentsOp | TilemapOp | FileOp | LayersOp | TypeOp | ContainersOp;

export interface MemberState {
  sessionId: string;
  user: UserProfile & { color: string };
  role: "host" | "editor";
  client: ClientInfo;
  presence: Presence;
}

// ---------- client → server ----------
export type ClientMsg =
  | { t: "hello"; proto: number; secret?: string; user: UserProfile; client: ClientInfo; lastSeq?: number; /** room id lastSeq refers to */ roomId?: string }
  | { t: "presence"; patch: Presence }
  /** Change name/colour without leaving the room (the room keeps colours unique). */
  | { t: "profile"; name: string; color?: string }
  /** What this copy can sync changed while in the room (e.g. the Construct Collab object was just
   *  added to the project, D75): the room updates the member and tells everyone. */
  | { t: "caps"; caps: string[] }
  | { t: "op"; clientOpId: string; baseSeq: number; op: Op }
  | { t: "lock.acquire"; key: string; ttlMs?: number }
  | { t: "lock.release"; key: string }
  | { t: "blob.put"; hash: string; mime: string; data: string }
  | { t: "blob.get"; hash: string }
  | { t: "ping"; ts: number }
  /** App host only (handled by the app's hub, not RoomCore): the host opened/shared a project. */
  | { t: "project.share"; info: { name: string; size: number; hash: string; by: string; sync?: string } }
  /** App host only: the host closed the room's project; everyone closes theirs (owner round 13, D72). */
  | { t: "project.close" }
  /** App host only: ask the host to share a fresh copy of the whole project (D64, "Sync entire project"). */
  | { t: "project.sync"; by: string }
  /** Handled by the host app's socket server: stream the shared project file (binary frames).
   *  `have`: versions this guest has cached, newest first; the host may send a delta against one
   *  (project.begin then carries `base` and the full size in `full`, D73). */
  | { t: "project.get"; hash: string; have?: string[] };

/** The project the room's host has open (project sharing, D23). */
export interface ProjectInfo {
  name: string;
  size: number;
  /** SHA-256 of the .c3p, hex */
  hash: string;
  /** name of the person who shared it */
  by: string;
  /** room head when it was captured: changes after this are replayed to whoever opens it */
  seq: number;
  at: number;
  /** A full project sync (D64): "all" = everyone opens this copy right away (the host asked), or the
   *  session that asked for it. Only on the announcement itself, never on the stored info. */
  sync?: string;
}

// ---------- server → client ----------
export type RejectReason =
  | "protocol"
  | "secret"
  | "full"
  | "guest"
  | "edition-mismatch"
  | "version-mismatch"
  | "bad-message";

export type ServerMsg =
  | {
      t: "welcome";
      sessionId: string;
      you: { color: string; role: "host" | "editor" };
      room: { id: string; name: string; edition: C3Edition | null; maxMembers: number; coreVersion: string | null };
      members: MemberState[];
      head: number;
      locks: Record<string, string>;
    }
  | { t: "reject"; reason: RejectReason; message: string }
  | { t: "join"; member: MemberState }
  | { t: "leave"; sessionId: string }
  /** A member changed name/colour (also sent to that member: their colour may differ from the one asked for). */
  | { t: "member"; member: MemberState }
  | { t: "presence"; sessionId: string; patch: Presence }
  | { t: "op"; seq: number; sessionId: string; clientOpId?: string; op: Op }
  | { t: "op.reject"; clientOpId: string; reason: string }
  | { t: "lock"; key: string; holder: string | null }
  | { t: "lock.denied"; key: string; holder: string }
  | { t: "blob"; hash: string; mime: string; data: string }
  | { t: "blob.missing"; hash: string }
  | { t: "resync"; reason: string }
  | { t: "notice"; level: "info" | "warn" | "error"; text: string }
  | { t: "pong"; ts: number }
  | { t: "project"; info: ProjectInfo | null }
  | { t: "project.missing"; hash: string | null }
  /** Someone asked for a full project sync: the host's editor shares a fresh copy (D64). */
  | { t: "project.syncRequest"; by: string; from: string };

export function isEventOp(op: Op): op is EventOp {
  return op.k.startsWith("ev.");
}

/** Minimal structural validation of an inbound client message (untrusted input). */
function validTilemapOp(op: Record<string, unknown>): boolean {
  const str = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 300;
  const int = (v: unknown, max: number) => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max;
  const tile = (v: unknown) => int(v, 0xffffffff);
  if (!str(op.objectType) || !str(op.layout) || !str(op.gid) || !int(op.w, TILEMAP_MAX_CELLS) || !int(op.h, TILEMAP_MAX_CELLS)) return false;
  const n = (op.w as number) * (op.h as number);
  if (n < 1 || n > TILEMAP_MAX_CELLS || (op.cells === undefined) === (op.tiles === undefined)) return false;
  if (op.tiles !== undefined) return Array.isArray(op.tiles) && op.tiles.length === n && op.tiles.every(tile);
  const c = op.cells;
  return Array.isArray(c) && c.length > 0 && c.length % 2 === 0 && c.length <= 2 * n && c.every((v, i) => (i % 2 ? tile(v) : int(v, n - 1)));
}

export function parseClientMsg(raw: unknown): ClientMsg | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const str = (v: unknown) => typeof v === "string";
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  switch (m.t) {
    case "hello": {
      const u = m.user as Record<string, unknown> | undefined;
      const c = m.client as Record<string, unknown> | undefined;
      if (!num(m.proto) || !u || !str(u.id) || !str(u.name) || !c || !str(c.edition) || !Array.isArray(c.caps)) return null;
      if ((u.name as string).length > 40 || (u.id as string).length > 80) return null;
      return m as unknown as ClientMsg;
    }
    case "presence":
      return m.patch && typeof m.patch === "object" ? (m as unknown as ClientMsg) : null;
    case "caps":
      return Array.isArray(m.caps) && m.caps.length <= 32 && m.caps.every((c) => str(c) && (c as string).length <= 32) ? (m as unknown as ClientMsg) : null;
    case "profile":
      return str(m.name) && (m.name as string).length <= 40 && (m.color === undefined || str(m.color)) ? (m as unknown as ClientMsg) : null;
    case "op": {
      const op = m.op as Record<string, unknown> | undefined;
      if (!str(m.clientOpId) || !num(m.baseSeq) || !op || !str(op.k)) return null;
      if (op.k === "type.components") {
        if (!str(op.objectType) || !["behavior", "effect"].includes(String(op.kind)) || !Array.isArray(op.defs) || op.defs.length > 128) return null;
        const names = new Set<string>();
        for (const rawDef of op.defs) {
          if (!rawDef || typeof rawDef !== "object") return null;
          const d = rawDef as Record<string, unknown>;
          if (!str(d.name) || !str(d.addon) || !(d.name as string).trim() || !(d.addon as string).trim() ||
            (d.name as string).length > 160 || (d.addon as string).length > 160 || names.has(d.name as string)) return null;
          names.add(d.name as string);
        }
        if (op.renames !== undefined && (!Array.isArray(op.renames) || op.renames.length > 128 ||
          !op.renames.every((r) => r && typeof r === "object" && str((r as Record<string, unknown>).from) && str((r as Record<string, unknown>).to)))) return null;
      }
      if (op.k === "inst.tilemap" && !validTilemapOp(op)) return null;
      {
        const name = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 200;
        const names = (v: unknown) => Array.isArray(v) && v.length <= 500 && v.every(name);
        if (op.k === "type.create" && (!name(op.name) || !name(op.pluginId))) return null;
        if (op.k === "type.delete" && !name(op.name)) return null;
        if (op.k === "type.rename" && (!name(op.from) || !name(op.to))) return null;
        if (op.k === "type.family" && (!name(op.name) || !names(op.members))) return null;
        if (op.k === "type.containers" && (!Array.isArray(op.containers) || op.containers.length > 500 ||
          !op.containers.every((c) => c && typeof c === "object" && names((c as Record<string, unknown>).members) && name((c as Record<string, unknown>).selectMode)))) return null;
      }
      if (op.k === "inst.zorder" && (!str(op.layout) || !str(op.layer) || !Array.isArray(op.gids) || op.gids.length > 100_000 ||
        !op.gids.every((g) => typeof g === "string" && g.length > 0 && g.length <= 200))) return null;
      if (op.k === "layout.layers") {
        const names = (v: unknown) => Array.isArray(v) && v.length <= 200 && v.every((n) => typeof n === "string" && n.length > 0 && n.length <= 200);
        if (typeof op.layout !== "string" || !op.layout || !names(op.layers) || !names(op.added) || !names(op.deleted) || !Array.isArray(op.renames) ||
          !op.renames.every((r) => r && typeof r === "object" && typeof (r as Record<string, unknown>).from === "string" && typeof (r as Record<string, unknown>).to === "string")) return null;
        if (op.parents !== undefined && (!op.parents || typeof op.parents !== "object" || Array.isArray(op.parents) ||
          !Object.values(op.parents as Record<string, unknown>).every((p) => typeof p === "string"))) return null;
      }
      if (op.k === "file.put" || op.k === "file.delete") {
        const s = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
        if (!FILE_KINDS.includes(op.kind as FileKind) || !s(op.name, 300)) return null;
        if (op.k === "file.put" && (!s(op.path, 600) || !s(op.hash, 128) || typeof op.mime !== "string" || !Number.isSafeInteger(op.size))) return null;
      }
      return m as unknown as ClientMsg;
    }
    case "lock.acquire":
    case "lock.release":
      return str(m.key) ? (m as unknown as ClientMsg) : null;
    case "blob.put":
      return str(m.hash) && str(m.mime) && str(m.data) ? (m as unknown as ClientMsg) : null;
    case "blob.get":
      return str(m.hash) ? (m as unknown as ClientMsg) : null;
    case "ping":
      return num(m.ts) ? (m as unknown as ClientMsg) : null;
    default:
      return null;
  }
}
