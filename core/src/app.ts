// Bridge to the Construct Collab desktop app (Tauri). The app loads editor.construct.net in its
// own window and injects this core; its native side owns networking and hosting, and its home
// window owns the profile and which room to be in. Commands are listed in app/src-tauri/build.rs.
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface Profile {
  userId: string;
  name: string;
  color?: string;
}
/** Where the editor should be connected (null = not in a room). Set from the home window. */
export interface RoomTarget {
  url: string; // ws://host:port/ws
  password?: string;
  name?: string;
  hosting?: boolean;
}
export interface AppState {
  profile: Profile | null;
  room: RoomTarget | null;
  allowGuests: boolean;
  version: string;
  /** The app's loopback file endpoint for project files (D73); null if it couldn't start. */
  bulk?: { port: number; token: string } | null;
}
export type NetEvent =
  | { kind: "open" }
  | { kind: "msg"; data: string }
  | { kind: "close"; reason: string }
  | { kind: "progress"; received: number; total: number }
  | { kind: "project"; hash: string; size: number };
/** What the editor tells the home window (shown on its status card). */
export interface EditorStatus {
  signedIn: boolean;
  edition: string;
  addon: "installed" | "missing" | "in-project";
  project: string | null;
  connection: string;
  /** Colour the room gave us (may differ from the profile's if that was taken). */
  color: string | null;
  /** Colours other members use, so the home window can mark them taken. */
  taken: { color: string; name: string }[];
}

export function inApp(): boolean {
  return typeof (globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ === "object";
}

const api = {
  state: () => invoke<AppState>("app_state"),
  connect: (url: string, cb: (e: NetEvent) => void) => {
    const ch = new Channel<NetEvent>();
    ch.onmessage = cb;
    return invoke<void>("net_connect", { url, onEvent: ch });
  },
  send: (data: string) => invoke<void>("net_send", { data }),
  close: () => invoke<void>("net_close"),
  showHome: () => invoke<void>("show_home"),
  leaveRoom: () => invoke<void>("set_room", { room: null }),
  reportStatus: (status: EditorStatus) => invoke<void>("editor_status", { status }),
  /** Host: hand one base64 chunk of the project file to the app (index 0 starts, last finishes). */
  projectPut: (hash: string, index: number, last: boolean, data: string) => invoke<void>("project_put", { hash, index, last, data }),
  /** Client: project versions cached on this computer, newest first (D73). */
  projectCached: () => invoke<string[]>("project_cached"),
  /** Client: make a cached version ready to open (as if just downloaded); false if not cached. */
  projectFromCache: (hash: string) => invoke<boolean>("project_from_cache", { hash }),
  /** Client: one base64 chunk (1 MiB) of a downloaded project; null past the end. */
  projectTake: (hash: string, index: number) => invoke<string | null>("project_take", { hash, index }),
  onRoom: (cb: (room: RoomTarget | null) => void) => listen<RoomTarget | null>("cc://room", (e) => cb(e.payload)),
  onProfile: (cb: (p: Profile) => void) => listen<Profile>("cc://profile", (e) => cb(e.payload)),
};

export function app() {
  return api;
}
