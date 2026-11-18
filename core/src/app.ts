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
}
export type NetEvent = { kind: "open" } | { kind: "msg"; data: string } | { kind: "close"; reason: string };
/** What the editor tells the home window (shown on its status card). */
export interface EditorStatus {
  signedIn: boolean;
  edition: string;
  addon: "installed" | "missing" | "in-project";
  project: string | null;
  connection: string;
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
  onRoom: (cb: (room: RoomTarget | null) => void) => listen<RoomTarget | null>("cc://room", (e) => cb(e.payload)),
  onProfile: (cb: (p: Profile) => void) => listen<Profile>("cc://profile", (e) => cb(e.payload)),
};

export function app() {
  return api;
}
