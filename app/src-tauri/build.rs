// Every app command must be listed here so capabilities/*.json can grant it (allow-<name>).
// The editor window loads a remote page (editor.construct.net), and Tauri enforces these ACLs
// for remote origins, so the editor only gets the commands in capabilities/editor.json.
const COMMANDS: &[&str] = &[
    "get_config", "set_config", "app_state", "set_room", "leave_room", "get_room", "editor_status",
    "get_editor_status", "show_home", "open_editor", "net_connect", "net_send", "net_close",
    "host_start", "host_send", "host_drop", "host_stop", "host_port", "room_load", "room_save",
    "room_forget", "local_addresses", "project_put", "project_take", "p2p_event", "project_chunk",
    "upnp_open", "upnp_close", "lan_announce", "lan_scan", "project_cached", "project_from_cache",
];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("failed to run tauri-build");
}
