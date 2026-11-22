// Construct Collab desktop app (Tauri v2).
//
// Windows:
//   home   - local page (app/web): profile, host/join, status. While hosting, it also runs the room
//            authority (RoomCore, TypeScript) and uses the `host_*` commands below as its sockets.
//   editor - https://editor.construct.net with the collab core injected before any page script.
//            The editor's CSP forbids page WebSockets, so its connection lives here (`net_*`).
//
// Direct (P2P) connections (D65): WebRTC lives in the home window (webview); an editor joining a
// room by invite code connects to "p2p:<code>", which this side bridges to the home window
// (`cc://p2p` events out, `p2p_event` back in). Also: UPnP port opening and LAN room discovery.
//
// The native side is deliberately dumb: it moves text frames between WebSockets and the webviews.
// All collaboration logic stays in TypeScript (shared/, core/), the same code the tests cover.

use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tokio::net::TcpListener;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
use tauri::async_runtime::JoinHandle;
use tokio_tungstenite::tungstenite::Message;

/// The collab core + crash guard, bundled by tools/build.mjs.
const CORE_JS: &str = include_str!("../../dist/core.js");
const EDITOR_URL: &str = "https://editor.construct.net/";

// ------------------------------------------------------------------------------------------
// State
// ------------------------------------------------------------------------------------------

struct NetClient {
    tx: UnboundedSender<Message>,
    task: JoinHandle<()>,
}

struct Host {
    port: u16,
    conns: Arc<Mutex<HashMap<String, UnboundedSender<Message>>>>,
    tasks: Arc<Mutex<Vec<JoinHandle<()>>>>,
    accept: JoinHandle<()>,
}

/// A project download in progress on a guest: the payload (the file, or a delta against `base`).
struct Incoming {
    hash: String,
    total: u64,
    bytes: Vec<u8>,
    last: usize,
    base: Option<String>,
}

impl Incoming {
    fn from_begin(t: &str) -> Option<Incoming> {
        let v = serde_json::from_str::<Value>(t).ok()?;
        let hash = v.get("hash")?.as_str()?.to_string();
        let total = v.get("size").and_then(Value::as_u64).unwrap_or(0);
        let base = v.get("base").and_then(Value::as_str).filter(|b| transfer::is_hash(b)).map(String::from);
        Some(Incoming { hash, total, bytes: Vec::with_capacity(total as usize), last: 0, base })
    }
    /// Append a part; Some(progress) every 256 KiB and at the end.
    fn push(&mut self, b: &[u8]) -> Option<NetEvent> {
        self.bytes.extend_from_slice(b);
        if self.bytes.len() - self.last >= 256 * 1024 || self.bytes.len() as u64 >= self.total {
            self.last = self.bytes.len();
            return Some(NetEvent::Progress { received: self.bytes.len() as u64, total: self.total });
        }
        None
    }
    /// Done: rebuild (delta) and cache the file, keep it for the editor. size 0 = rebuilding failed
    /// (the editor asks for the whole file then).
    fn finish(self, cache: &std::path::Path, received: &Mutex<HashMap<String, Vec<u8>>>) -> NetEvent {
        let hash = self.hash.clone();
        match transfer::finish(cache, &self.hash, self.base.as_deref(), self.bytes) {
            Some(bytes) => {
                let size = bytes.len() as u64;
                let mut r = received.lock().unwrap();
                r.clear(); // keep only the latest download
                r.insert(hash.clone(), bytes);
                NetEvent::Project { hash, size }
            }
            None => NetEvent::Project { hash, size: 0 },
        }
    }
}

mod transfer;

/// A UPnP port mapping we made on the router (removed when hosting stops).
struct Upnp {
    gateway: igd_next::aio::Gateway<igd_next::aio::tokio::Tokio>,
    port: u16,
    renew: JoinHandle<()>,
}

#[derive(Default)]
struct AppState {
    /// the editor's direct connection: generation (stale events are dropped) and its event channel
    p2p: Mutex<Option<(u64, Channel<NetEvent>)>>,
    /// a project being downloaded over a direct connection
    p2p_in: Mutex<Option<Incoming>>,
    upnp: Mutex<Option<Upnp>>,
    /// LAN discovery responder while hosting
    lan: Mutex<Option<JoinHandle<()>>>,
    /// host side: the shared project, its earlier versions and deltas between them (D73)
    versions: Arc<Mutex<transfer::Versions>>,
    /// host side: chunks of a project being handed over by the editor (hash, bytes so far)
    upload: Mutex<Option<(String, Vec<u8>)>>,
    /// client side: projects downloaded from the host, waiting to be opened (hash -> bytes)
    received: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    /// the editor's loopback file endpoint (port, token), D73
    bulk: Mutex<Option<(u16, String)>>,
    config: Mutex<Value>,
    room: Mutex<Value>,
    editor_status: Mutex<Value>,
    clients: Mutex<HashMap<String, NetClient>>,
    host: Mutex<Option<Host>>,
    profile_dir: Mutex<Option<PathBuf>>,
    allow_guests: bool,
}

fn data_dir(app: &AppHandle) -> PathBuf {
    let st = app.state::<AppState>();
    let pd = st.profile_dir.lock().unwrap().clone();
    pd.unwrap_or_else(|| app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from(".")))
}

fn config_file(app: &AppHandle) -> PathBuf {
    data_dir(app).join("config.json")
}

// ------------------------------------------------------------------------------------------
// Profile / room / status (shared between the two windows)
// ------------------------------------------------------------------------------------------

#[tauri::command]
fn get_config(state: tauri::State<AppState>) -> Value {
    state.config.lock().unwrap().clone()
}

#[tauri::command]
fn set_config(app: AppHandle, state: tauri::State<AppState>, config: Value) -> Result<(), String> {
    let path = config_file(&app);
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    std::fs::write(&path, serde_json::to_vec_pretty(&config).unwrap_or_default()).map_err(|e| e.to_string())?;
    let profile = config.get("profile").cloned().unwrap_or(Value::Null);
    *state.config.lock().unwrap() = config;
    if !profile.is_null() {
        let _ = app.emit("cc://profile", profile);
    }
    Ok(())
}

#[tauri::command]
fn app_state(state: tauri::State<AppState>) -> Value {
    let cfg = state.config.lock().unwrap();
    json!({
        "profile": cfg.get("profile").cloned().unwrap_or(Value::Null),
        "room": state.room.lock().unwrap().clone(),
        "allowGuests": state.allow_guests,
        "version": env!("CARGO_PKG_VERSION"),
        "bulk": state.bulk.lock().unwrap().as_ref().map(|(port, token)| json!({ "port": port, "token": token })),
    })
}

fn set_room_inner(app: &AppHandle, room: Value) {
    *app.state::<AppState>().room.lock().unwrap() = room.clone();
    let _ = app.emit("cc://room", room);
}

/// Home window: join/host/leave. `room` = { url, password?, name?, hosting? } or null.
#[tauri::command]
fn set_room(app: AppHandle, room: Value) {
    set_room_inner(&app, room);
}

/// Editor window: the user clicked "Leave room".
#[tauri::command]
fn leave_room(app: AppHandle) {
    set_room_inner(&app, Value::Null);
}

#[tauri::command]
fn get_room(state: tauri::State<AppState>) -> Value {
    state.room.lock().unwrap().clone()
}

#[tauri::command]
fn editor_status(app: AppHandle, state: tauri::State<AppState>, status: Value) {
    let mut s = status;
    s["open"] = json!(true);
    *state.editor_status.lock().unwrap() = s.clone();
    let _ = app.emit_to("home", "cc://editor-status", s);
}

#[tauri::command]
fn get_editor_status(app: AppHandle, state: tauri::State<AppState>) -> Value {
    let open = app.get_webview_window("editor").is_some();
    let mut s = state.editor_status.lock().unwrap().clone();
    if !s.is_object() {
        s = json!({});
    }
    s["open"] = json!(open);
    s
}

#[tauri::command]
fn show_home(app: AppHandle) {
    if let Some(w) = app.get_webview_window("home") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
// async: creating a window from a synchronous command deadlocks on Windows.
async fn open_editor(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("editor") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    build_editor(&app).map(|_| ()).map_err(|e| e.to_string())
}

fn build_editor(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let url = WebviewUrl::External(EDITOR_URL.parse().expect("valid url"));
    let mut b = WebviewWindowBuilder::new(app, "editor", url)
        .title("Construct 3 · Construct Collab")
        .inner_size(1440.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .maximized(true)
        .initialization_script(CORE_JS);
    b = webview_setup(app, b);
    #[cfg(target_os = "macos")]
    {
        b = b.user_agent(safari_ua());
    }
    b = b.on_download(|_webview, _event| true);
    // Construct opens previews (and some sign-in/cloud dialogs) with window.open and talks to them
    // through the opener, so create real child windows instead of the platform default (which
    // on macOS opens nothing).
    let app_ = app.clone();
    b = b.on_new_window(move |url, features| {
        let n = POPUP_COUNTER.fetch_add(1, Ordering::Relaxed);
        // macOS: the popup shares the editor's script setup (WKWebView's opener configuration), so
        // POPUP_JS isn't added there, and core.js runs in it but exits (not the editor page).
        let pb = WebviewWindowBuilder::new(&app_, format!("popup-{n}"), WebviewUrl::External("about:blank".parse().expect("valid url")))
            .window_features(features)
            .initialization_script(POPUP_JS)
            .title(url.host_str().unwrap_or("Construct 3"))
            .on_document_title_changed(|w, title| {
                let _ = w.set_title(&title);
            });
        #[cfg(target_os = "macos")]
        let pb = pb.user_agent(safari_ua());
        let built = pb.build();
        match built {
            Ok(window) => tauri::webview::NewWindowResponse::Create { window },
            Err(_) => tauri::webview::NewWindowResponse::Allow,
        }
    });
    b.build()
}

static POPUP_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Settings every window of ours gets: per-profile browser storage (CC_PROFILE test copies) and
/// no background throttling. The home window runs the room while hidden, and the editor applies
/// others' edits while you're in another app. WebKit throttles or suspends a hidden/covered
/// webview by default; this turns that off on macOS 14+ (no-op elsewhere: WebView2 measured
/// full speed hidden, RESEARCH round 11).
fn webview_setup<'a, M: Manager<tauri::Wry>>(app: &AppHandle, b: WebviewWindowBuilder<'a, tauri::Wry, M>) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    let dir = app.state::<AppState>().profile_dir.lock().unwrap().clone();
    #[cfg(any(windows, target_os = "linux"))]
    let b = match dir {
        Some(dir) => b.data_directory(dir.join("webview")),
        None => b,
    };
    // WKWebView has no data folder; a named data store instead (macOS 14+, else the default store)
    #[cfg(target_os = "macos")]
    let b = match dir {
        Some(dir) => b.data_store_identifier(store_id(&dir.to_string_lossy())),
        None => b,
    };
    b.background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
}

/// A stable 16-byte id for a profile path (FNV-1a, two seeds).
#[cfg(target_os = "macos")]
fn store_id(s: &str) -> [u8; 16] {
    let h = |seed: u64| s.bytes().fold(seed, |h, c| (h ^ c as u64).wrapping_mul(0x0100_0000_01b3));
    let mut id = [0u8; 16];
    id[..8].copy_from_slice(&h(0xcbf2_9ce4_8422_2325).to_le_bytes());
    id[8..].copy_from_slice(&h(0x8422_2325_cbf2_9ce4).to_le_bytes());
    id
}

/// Safari's user agent (with this Mac's Safari version). An app's WKWebView reports itself
/// without "Version/… Safari/…", so Construct's browser check finds no known browser ("WebKit"
/// engine only) and skips its Safari handling; the engine IS Safari's (verified r506.4 source:
/// browser = "Safari" needs "safari/" in the user agent; Mac = "Mac OS X", which also switches
/// Ctrl shortcuts and multi-select to Cmd).
#[cfg(target_os = "macos")]
fn safari_ua() -> &'static str {
    static UA: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    UA.get_or_init(|| {
        let v = std::process::Command::new("/usr/bin/defaults")
            .args(["read", "/Applications/Safari.app/Contents/Info", "CFBundleShortVersionString"])
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| s.trim().to_string())
            .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == '.'))
            .unwrap_or_else(|| "17.0".into());
        format!("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{v} Safari/605.1.15")
    })
}

/// Popups (game previews) must not see WebView2's `chrome.webview` host bridge: Construct's runtime
/// takes it to mean "running inside Construct's own Windows desktop export", messages the host and
/// waits forever on "Please wait, loading…" (verified r506.4). Previews don't need our IPC anyway.
const POPUP_JS: &str = "try { if (window.chrome && window.chrome.webview) delete window.chrome.webview; } catch (e) {}";

// ------------------------------------------------------------------------------------------
// Editor connection: one WebSocket client per editor window
// ------------------------------------------------------------------------------------------

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum NetEvent {
    Open,
    Msg { data: String },
    Close { reason: String },
    /// project download from the host in progress
    Progress { received: u64, total: u64 },
    /// project download finished; fetch it with project_take
    Project { hash: String, size: u64 },
}

/// The "t" field of a project-sharing message ("project.begin", …), cheaply: only frames that
/// mention "project." are parsed (key order isn't fixed: serde_json writes keys sorted).
fn msg_type(t: &str) -> Option<&'static str> {
    if !t.contains("\"project.") {
        return None;
    }
    match json_str(t, "t")?.as_str() {
        "project.begin" => Some("project.begin"),
        "project.end" => Some("project.end"),
        "project.get" => Some("project.get"),
        _ => None,
    }
}

fn json_str(t: &str, key: &str) -> Option<String> {
    serde_json::from_str::<Value>(t).ok()?.get(key)?.as_str().map(String::from)
}

fn stop_client(state: &AppState, label: &str) {
    if let Some(c) = state.clients.lock().unwrap().remove(label) {
        let _ = c.tx.send(Message::Close(None));
        let task = c.task;
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            task.abort();
        });
    }
}

#[tauri::command]
fn net_connect(window: WebviewWindow, state: tauri::State<AppState>, url: String, on_event: Channel<NetEvent>) -> Result<(), String> {
    let received = state.received.clone();
    let cache = transfer::cache_dir(&data_dir(window.app_handle()));
    let label = window.label().to_string();
    stop_client(&state, &label);
    if url.starts_with("p2p:") {
        return p2p_connect(window, &state, url, on_event);
    }
    if !(url.starts_with("ws://") || url.starts_with("wss://")) {
        return Err("Room address must look like ws://<ip>:47800/ws".into());
    }
    let (tx, mut rx) = unbounded_channel::<Message>();
    let ch = on_event.clone();
    let task = tauri::async_runtime::spawn(async move {
        let conn = tokio::time::timeout(Duration::from_secs(8), tokio_tungstenite::connect_async_with_config(url.as_str(), Some(ws_config()), true)).await;
        let ws = match conn {
            Ok(Ok((ws, _))) => ws,
            Ok(Err(e)) => {
                let _ = ch.send(NetEvent::Close { reason: format!("Can't reach {}: {}", host_of(&url), e) });
                return;
            }
            Err(_) => {
                let _ = ch.send(NetEvent::Close { reason: format!("Can't reach {} (timed out). Is the host running, and are you on the same network/VPN?", host_of(&url)) });
                return;
            }
        };
        let _ = ch.send(NetEvent::Open);
        let (mut write, mut read) = ws.split();
        let mut ping = tokio::time::interval(Duration::from_secs(20));
        ping.tick().await;
        // project download in progress (the file, or a delta against a cached version, D73)
        let mut incoming_project: Option<Incoming> = None;
        let reason = loop {
            tokio::select! {
                incoming = read.next() => match incoming {
                    Some(Ok(Message::Text(t))) if msg_type(&t) == Some("project.begin") => {
                        if let Some(inc) = Incoming::from_begin(&t) {
                            let _ = ch.send(NetEvent::Progress { received: 0, total: inc.total });
                            incoming_project = Some(inc);
                        }
                    }
                    Some(Ok(Message::Text(t))) if msg_type(&t) == Some("project.end") => {
                        if let Some(inc) = incoming_project.take() {
                            let _ = ch.send(inc.finish(&cache, &received));
                        }
                    }
                    Some(Ok(Message::Binary(b))) => {
                        if let Some(ev) = incoming_project.as_mut().and_then(|inc| inc.push(&b)) {
                            let _ = ch.send(ev);
                        }
                    }
                    Some(Ok(Message::Text(t))) => { let _ = ch.send(NetEvent::Msg { data: t.to_string() }); }
                    Some(Ok(Message::Close(f))) => break f.map(|f| f.reason.to_string()).filter(|r| !r.is_empty()).unwrap_or_else(|| "Disconnected".into()),
                    Some(Ok(_)) => {}
                    Some(Err(e)) => break format!("Connection lost ({e})"),
                    None => break "Connection lost".into(),
                },
                out = rx.recv() => match out {
                    Some(m) => {
                        let closing = matches!(m, Message::Close(_));
                        if write.send(m).await.is_err() { break "Connection lost".into(); }
                        if closing { break "Disconnected".into(); }
                    }
                    None => break "Disconnected".into(),
                },
                _ = ping.tick() => { if write.send(Message::Ping(Vec::new().into())).await.is_err() { break "Connection lost".into(); } }
            }
        };
        let _ = ch.send(NetEvent::Close { reason });
    });
    state.clients.lock().unwrap().insert(label, NetClient { tx, task });
    Ok(())
}

static P2P_GEN: AtomicU64 = AtomicU64::new(1);

/// The editor joins over a direct connection held by the home window: hand its frames over.
fn p2p_connect(window: WebviewWindow, state: &AppState, url: String, on_event: Channel<NetEvent>) -> Result<(), String> {
    let app = window.app_handle().clone();
    if app.get_webview_window("home").is_none() {
        return Err("The Construct Collab window is closed".into());
    }
    let gen = P2P_GEN.fetch_add(1, Ordering::Relaxed);
    *state.p2p.lock().unwrap() = Some((gen, on_event));
    let (tx, mut rx) = unbounded_channel::<Message>();
    let _ = app.emit_to("home", "cc://p2p", json!({ "kind": "connect", "gen": gen, "url": url }));
    let task = tauri::async_runtime::spawn(async move {
        while let Some(m) = rx.recv().await {
            match m {
                Message::Text(t) => {
                    let _ = app.emit_to("home", "cc://p2p", json!({ "kind": "send", "gen": gen, "data": t.to_string() }));
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
        let _ = app.emit_to("home", "cc://p2p", json!({ "kind": "close", "gen": gen }));
    });
    state.clients.lock().unwrap().insert(window.label().to_string(), NetClient { tx, task });
    Ok(())
}

/// Home window → the editor's direct connection: open / msg / close, and project download frames.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn p2p_event(app: AppHandle, state: tauri::State<AppState>, gen: u64, kind: String, data: Option<String>, hash: Option<String>, total: Option<u64>, base: Option<String>) {
    let guard = state.p2p.lock().unwrap();
    let Some((g, ch)) = guard.as_ref() else { return };
    if *g != gen {
        return; // an older connection's event
    }
    match kind.as_str() {
        "open" => {
            let _ = ch.send(NetEvent::Open);
        }
        "msg" => {
            if let Some(d) = data {
                let _ = ch.send(NetEvent::Msg { data: d });
            }
        }
        "close" => {
            let _ = ch.send(NetEvent::Close { reason: data.unwrap_or_else(|| "Connection lost".into()) });
        }
        "project_begin" => {
            if let Some(h) = hash {
                let t = total.unwrap_or(0);
                let base = base.filter(|b| transfer::is_hash(b));
                *state.p2p_in.lock().unwrap() = Some(Incoming { hash: h, total: t, bytes: Vec::with_capacity(t as usize), last: 0, base });
                let _ = ch.send(NetEvent::Progress { received: 0, total: t });
            }
        }
        "project_data" => {
            use base64::Engine;
            let Some(d) = data else { return };
            let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(d) else { return };
            if let Some(ev) = state.p2p_in.lock().unwrap().as_mut().and_then(|inc| inc.push(&bytes)) {
                let _ = ch.send(ev);
            }
        }
        "project_end" => {
            if let Some(inc) = state.p2p_in.lock().unwrap().take() {
                let _ = ch.send(inc.finish(&transfer::cache_dir(&data_dir(&app)), &state.received));
            }
        }
        _ => {}
    }
}

fn host_of(url: &str) -> String {
    url.trim_start_matches("ws://").trim_start_matches("wss://").trim_end_matches("/ws").to_string()
}

#[tauri::command]
fn net_send(window: WebviewWindow, state: tauri::State<AppState>, data: String) {
    if let Some(c) = state.clients.lock().unwrap().get(window.label()) {
        let _ = c.tx.send(Message::text(data));
    }
}

#[tauri::command]
fn net_close(window: WebviewWindow, state: tauri::State<AppState>) {
    stop_client(&state, window.label());
}

// ------------------------------------------------------------------------------------------
// Hosting: a WebSocket server whose connections are relayed to the home window's RoomCore
// ------------------------------------------------------------------------------------------

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum HostEvent {
    Open { id: String, local: bool },
    Msg { id: String, data: String },
    Close { id: String },
}

static CONN_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Room connections carry whole images (a big Sprite frame is one blob.put message, base64). The
/// library's defaults (16 MiB frames) closed the connection on a 14 MB image, and edits sent meanwhile
/// were lost (owner round 13, live test). Same limit both ways, well above the room's blob limits.
fn ws_config() -> tokio_tungstenite::tungstenite::protocol::WebSocketConfig {
    tokio_tungstenite::tungstenite::protocol::WebSocketConfig::default()
        .max_message_size(Some(512 << 20))
        .max_frame_size(Some(512 << 20))
}

#[tauri::command]
async fn host_start(state: tauri::State<'_, AppState>, port: u16, on_event: Channel<HostEvent>) -> Result<u16, String> {
    if let Some(h) = state.host.lock().unwrap().take() {
        stop_host(h);
    }
    let listener = TcpListener::bind(("0.0.0.0", port)).await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::AddrInUse {
            format!("Port {port} is already in use. Is another host (or Construct Collab) already running on this computer? Close it or pick another port.")
        } else {
            format!("Couldn't start hosting on port {port}: {e}")
        }
    })?;
    let actual = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    let conns: Arc<Mutex<HashMap<String, UnboundedSender<Message>>>> = Arc::default();
    let tasks: Arc<Mutex<Vec<JoinHandle<()>>>> = Arc::default();
    let (c2, t2) = (conns.clone(), tasks.clone());
    let shared = state.versions.clone();
    let accept = tauri::async_runtime::spawn(async move {
        loop {
            let Ok((stream, addr)) = listener.accept().await else { continue };
            let _ = stream.set_nodelay(true);
            let local = addr.ip().is_loopback();
            let ch = on_event.clone();
            let conns = c2.clone();
            let shared = shared.clone();
            let task = tauri::async_runtime::spawn(async move {
                let Ok(Ok(ws)) = tokio::time::timeout(Duration::from_secs(10), tokio_tungstenite::accept_async_with_config(stream, Some(ws_config()))).await else { return };
                let id = format!("c{}", CONN_COUNTER.fetch_add(1, Ordering::Relaxed));
                let (tx, mut rx) = unbounded_channel::<Message>();
                conns.lock().unwrap().insert(id.clone(), tx);
                let _ = ch.send(HostEvent::Open { id: id.clone(), local });
                let (mut write, mut read) = ws.split();
                let mut ping = tokio::time::interval(Duration::from_secs(20));
                ping.tick().await;
                loop {
                    tokio::select! {
                        incoming = read.next() => match incoming {
                            // Project download: served here, straight from memory (not via the room).
                            Some(Ok(Message::Text(t))) if msg_type(&t) == Some("project.get") => {
                                let want = json_str(&t, "hash");
                                let have = have_list(&t);
                                // computing a delta takes a moment on big projects: off the async threads
                                let payload = match want.clone() {
                                    Some(w) => { let shared = shared.clone(); tokio::task::spawn_blocking(move || shared.lock().unwrap().payload(&w, &have)).await.ok().flatten() }
                                    None => None,
                                };
                                let ok = match (&want, payload) {
                                    (Some(h), Some(p)) => send_project(&mut write, h, &p).await.is_ok(),
                                    _ => write.send(Message::text(json!({ "t": "project.missing", "hash": want }).to_string())).await.is_ok(),
                                };
                                if !ok { break; }
                            }
                            Some(Ok(Message::Text(t))) => { let _ = ch.send(HostEvent::Msg { id: id.clone(), data: t.to_string() }); }
                            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                            Some(Ok(_)) => {}
                        },
                        out = rx.recv() => match out {
                            Some(m) => {
                                let closing = matches!(m, Message::Close(_));
                                if write.send(m).await.is_err() || closing { break; }
                            }
                            None => break,
                        },
                        _ = ping.tick() => { if write.send(Message::Ping(Vec::new().into())).await.is_err() { break; } }
                    }
                }
                conns.lock().unwrap().remove(&id);
                let _ = ch.send(HostEvent::Close { id });
            });
            let mut ts = t2.lock().unwrap();
            ts.retain(|t| !t.inner().is_finished());
            ts.push(task);
        }
    });
    *state.host.lock().unwrap() = Some(Host { port: actual, conns, tasks, accept });
    Ok(actual)
}

fn stop_host(h: Host) {
    h.accept.abort();
    for (_, tx) in h.conns.lock().unwrap().drain() {
        let _ = tx.send(Message::Close(None));
    }
    let tasks: Vec<_> = h.tasks.lock().unwrap().drain(..).collect();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        for t in tasks {
            t.abort();
        }
    });
}

/// Send one text frame to several connections (the room routes each message to its targets).
#[tauri::command]
fn host_send(state: tauri::State<AppState>, ids: Vec<String>, data: String) {
    let host = state.host.lock().unwrap();
    let Some(h) = host.as_ref() else { return };
    let conns = h.conns.lock().unwrap();
    let msg = Message::text(data);
    for id in ids {
        if let Some(tx) = conns.get(&id) {
            let _ = tx.send(msg.clone());
        }
    }
}

#[tauri::command]
fn host_drop(state: tauri::State<AppState>, id: String) {
    if let Some(h) = state.host.lock().unwrap().as_ref() {
        if let Some(tx) = h.conns.lock().unwrap().remove(&id) {
            let _ = tx.send(Message::Close(None));
        }
    }
}

#[tauri::command]
async fn host_stop(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let h = state.host.lock().unwrap().take();
    if let Some(h) = h {
        stop_host(h);
    }
    lan_stop(&state);
    upnp_stop(&state).await;
    Ok(())
}

#[tauri::command]
fn host_port(state: tauri::State<AppState>) -> Option<u16> {
    state.host.lock().unwrap().as_ref().map(|h| h.port)
}

// ------------------------------------------------------------------------------------------
// Project sharing: the host's editor hands its .c3p to the app (the loopback endpoint, or base64
// chunks over the editor page's IPC fallback); collaborators download it over their room
// connection, as a delta against a version they have when that's smaller (D73).
// ------------------------------------------------------------------------------------------

const PROJECT_CHUNK: usize = 1024 * 1024;

/// The "have" list of a project.get: hashes the guest has cached, newest first (at most 4).
fn have_list(t: &str) -> Vec<String> {
    serde_json::from_str::<Value>(t)
        .ok()
        .and_then(|v| v.get("have")?.as_array().cloned())
        .unwrap_or_default()
        .iter()
        .filter_map(|h| h.as_str().filter(|h| transfer::is_hash(h)).map(String::from))
        .take(4)
        .collect()
}

async fn send_project<S>(w: &mut S, hash: &str, p: &transfer::Payload) -> Result<(), S::Error>
where
    S: futures_util::Sink<Message> + Unpin,
{
    w.send(Message::text(json!({ "t": "project.begin", "hash": hash, "size": p.bytes.len(), "base": p.base, "full": p.full }).to_string())).await?;
    for chunk in p.bytes.chunks(PROJECT_CHUNK) {
        w.send(Message::Binary(chunk.to_vec().into())).await?;
    }
    w.send(Message::text(json!({ "t": "project.end", "hash": hash }).to_string())).await
}

/// The editor's loopback file endpoint (D73): uploads of the host's project, and downloaded
/// projects for the editor to open, as raw bytes instead of base64 over IPC.
fn start_bulk(app: &AppHandle) {
    let (h1, h2) = (app.clone(), app.clone());
    let bulk = Arc::new(transfer::Bulk {
        token: transfer::token(),
        on_put: Box::new(move |hash, bytes| set_shared(&h1.state::<AppState>(), hash, bytes)),
        take: Box::new(move |hash| h2.state::<AppState>().received.lock().unwrap().remove(hash)),
    });
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let token = bulk.token.clone();
        if let Some(port) = transfer::serve(bulk).await {
            *app.state::<AppState>().bulk.lock().unwrap() = Some((port, token));
        }
    });
}

/// The host's editor finished handing over a project: it becomes the one served.
fn set_shared(state: &AppState, hash: String, bytes: Vec<u8>) {
    state.versions.lock().unwrap().set_current(transfer::Version { hash, bytes: Arc::new(bytes) });
}

/// Host's editor: one base64 chunk of the project (index 0 starts a new upload; `last` finishes it).
/// The fallback when the loopback endpoint can't be reached.
#[tauri::command]
fn project_put(state: tauri::State<AppState>, hash: String, index: u32, last: bool, data: String) -> Result<(), String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?;
    let mut up = state.upload.lock().unwrap();
    if index == 0 {
        *up = Some((hash.clone(), Vec::new()));
    }
    let Some((h, buf)) = up.as_mut() else { return Err("upload not started".into()) };
    if *h != hash {
        return Err("upload interrupted".into());
    }
    buf.extend_from_slice(&bytes);
    if last {
        let (hash, bytes) = up.take().unwrap();
        drop(up);
        set_shared(&state, hash, bytes);
    }
    Ok(())
}

/// Host's home window: one base64 chunk (1 MiB) of what a collaborator on a direct connection
/// (D65) downloads: the project, or a delta against a version in `have` (D73). Null if that project
/// isn't the shared one or the index is past the end. Async: the first call may compute a delta.
#[tauri::command]
async fn project_chunk(state: tauri::State<'_, AppState>, hash: String, index: u32, have: Option<Vec<String>>) -> Result<Option<Value>, String> {
    use base64::Engine;
    let versions = state.versions.clone();
    let have: Vec<String> = have.unwrap_or_default().into_iter().filter(|h| transfer::is_hash(h)).take(4).collect();
    let p = tokio::task::spawn_blocking(move || versions.lock().unwrap().payload(&hash, &have)).await.map_err(|e| e.to_string())?;
    let Some(p) = p else { return Ok(None) };
    let start = index as usize * PROJECT_CHUNK;
    if start >= p.bytes.len() && !(start == 0 && p.bytes.is_empty()) {
        return Ok(None);
    }
    let end = (start + PROJECT_CHUNK).min(p.bytes.len());
    Ok(Some(json!({ "size": p.bytes.len(), "base": p.base, "full": p.full, "data": base64::engine::general_purpose::STANDARD.encode(&p.bytes[start..end]) })))
}

/// Client's editor: one base64 chunk (1 MiB) of a downloaded project; None when past the end.
/// The fallback when the loopback endpoint can't be reached.
#[tauri::command]
fn project_take(state: tauri::State<AppState>, hash: String, index: u32) -> Option<String> {
    use base64::Engine;
    const CHUNK: usize = 1024 * 1024;
    let mut r = state.received.lock().unwrap();
    let bytes = r.get(&hash)?;
    let start = index as usize * CHUNK;
    if start >= bytes.len() {
        r.remove(&hash);
        return None;
    }
    let end = (start + CHUNK).min(bytes.len());
    Some(base64::engine::general_purpose::STANDARD.encode(&bytes[start..end]))
}

/// Client's editor: the project versions this computer has cached, newest first (D73).
#[tauri::command]
fn project_cached(app: AppHandle) -> Vec<String> {
    transfer::cached(&transfer::cache_dir(&data_dir(&app)))
}

/// Client's editor: open a cached version without downloading it; false if it isn't cached.
#[tauri::command]
fn project_from_cache(app: AppHandle, state: tauri::State<AppState>, hash: String) -> bool {
    let Some(bytes) = transfer::cache_read(&transfer::cache_dir(&data_dir(&app)), &hash) else { return false };
    let mut r = state.received.lock().unwrap();
    r.clear();
    r.insert(hash, bytes);
    true
}

// ------------------------------------------------------------------------------------------
// Room persistence (room.json + content-addressed blobs), so a restarted host resumes
// ------------------------------------------------------------------------------------------

fn room_dir(app: &AppHandle, slug: &str) -> Result<PathBuf, String> {
    let ok = !slug.is_empty() && slug.len() <= 64 && slug.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if !ok {
        return Err("bad room id".into());
    }
    Ok(data_dir(app).join("rooms").join(slug))
}

fn is_hash(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

#[derive(Serialize)]
struct SavedRoom {
    state: String,
    blobs: Vec<(String, String)>,
}

#[tauri::command]
fn room_load(app: AppHandle, slug: String) -> Result<Option<SavedRoom>, String> {
    let dir = room_dir(&app, &slug)?;
    let Ok(state) = std::fs::read_to_string(dir.join("room.json")) else { return Ok(None) };
    let mut blobs = Vec::new();
    if let Ok(rd) = std::fs::read_dir(dir.join("blobs")) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Some(hash) = name.strip_suffix(".json") else { continue };
            if !is_hash(hash) {
                continue;
            }
            if let Ok(s) = std::fs::read_to_string(e.path()) {
                blobs.push((hash.to_string(), s));
            }
        }
    }
    Ok(Some(SavedRoom { state, blobs }))
}

#[tauri::command]
fn room_save(app: AppHandle, slug: String, state: String, blobs: Vec<(String, String)>) -> Result<(), String> {
    let dir = room_dir(&app, &slug)?;
    std::fs::create_dir_all(dir.join("blobs")).map_err(|e| e.to_string())?;
    for (hash, data) in blobs {
        if !is_hash(&hash) {
            continue;
        }
        let p = dir.join("blobs").join(format!("{hash}.json"));
        if !p.exists() {
            std::fs::write(p, data).map_err(|e| e.to_string())?;
        }
    }
    let tmp = dir.join("room.json.tmp");
    std::fs::write(&tmp, state).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join("room.json")).map_err(|e| e.to_string())
}

#[tauri::command]
fn room_forget(app: AppHandle, slug: String) -> Result<(), String> {
    let dir = room_dir(&app, &slug)?;
    if dir.exists() {
        std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ------------------------------------------------------------------------------------------
// Addresses teammates can use to reach this computer
// ------------------------------------------------------------------------------------------

#[derive(Serialize)]
struct Addr {
    ip: String,
    name: String,
    kind: &'static str,
}

#[tauri::command]
fn local_addresses() -> Vec<Addr> {
    let mut out = Vec::new();
    for i in if_addrs::get_if_addrs().unwrap_or_default() {
        let std::net::IpAddr::V4(v4) = i.ip() else { continue };
        if v4.is_loopback() || v4.is_link_local() || v4.is_unspecified() {
            continue;
        }
        let o = v4.octets();
        let lname = i.name.to_lowercase();
        let kind = if lname.contains("tailscale") || (o[0] == 100 && (64..128).contains(&o[1])) {
            "tailscale"
        } else if lname.contains("radmin") || o[0] == 26 {
            "radmin"
        } else if lname.contains("zerotier") || lname.starts_with("zt") {
            "zerotier"
        } else if v4.is_private() {
            "lan"
        } else {
            "other"
        };
        out.push(Addr { ip: v4.to_string(), name: i.name.clone(), kind });
    }
    let rank = |k: &str| match k {
        "tailscale" => 0,
        "radmin" => 1,
        "zerotier" => 2,
        "lan" => 3,
        _ => 4,
    };
    out.sort_by_key(|a| rank(a.kind));
    out
}

// ------------------------------------------------------------------------------------------
// UPnP: ask the router to forward the hosting port (D66), so people can join by internet address
// ------------------------------------------------------------------------------------------

const UPNP_LEASE: u32 = 2 * 60 * 60; // renewed hourly; expires on its own if the app dies

/// True for addresses that aren't reachable from the internet (the router is behind another NAT).
fn not_public(ip: &std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_private() || v4.is_loopback() || v4.is_link_local() || v4.is_unspecified() || (o[0] == 100 && (64..128).contains(&o[1]))
        }
        std::net::IpAddr::V6(_) => false,
    }
}

#[tauri::command]
async fn upnp_open(state: tauri::State<'_, AppState>, port: u16) -> Result<Value, String> {
    upnp_stop(&state).await;
    let mut opts = igd_next::SearchOptions::default();
    opts.timeout = Some(Duration::from_secs(4));
    opts.single_search_timeout = Some(Duration::from_secs(3));
    let gw = igd_next::aio::tokio::search_gateway(opts)
        .await
        .map_err(|_| "Your router didn't answer. It may not support UPnP, or UPnP is turned off in its settings.".to_string())?;
    // our address on the router's network
    let probe = std::net::UdpSocket::bind("0.0.0.0:0").map_err(|e| e.to_string())?;
    probe.connect(gw.addr).map_err(|e| e.to_string())?;
    let local_ip = probe.local_addr().map_err(|e| e.to_string())?.ip();
    let local = std::net::SocketAddr::new(local_ip, port);
    gw.add_port(igd_next::PortMappingProtocol::TCP, port, local, UPNP_LEASE, "Construct Collab")
        .await
        .map_err(|e| format!("Your router refused to open port {port}: {e}. Another computer may already use it; try another port."))?;
    let external = gw.get_external_ip().await.map_err(|e| format!("Port opened, but the router didn't say its internet address: {e}"))?;
    let g2 = gw.clone();
    let renew = tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60 * 60)).await;
            let _ = g2.add_port(igd_next::PortMappingProtocol::TCP, port, local, UPNP_LEASE, "Construct Collab").await;
        }
    });
    *state.upnp.lock().unwrap() = Some(Upnp { gateway: gw, port, renew });
    Ok(json!({ "ip": external.to_string(), "port": port, "reachable": !not_public(&external) }))
}

async fn upnp_stop(state: &AppState) {
    let u = state.upnp.lock().unwrap().take();
    if let Some(u) = u {
        u.renew.abort();
        let _ = tokio::time::timeout(Duration::from_secs(3), u.gateway.remove_port(igd_next::PortMappingProtocol::TCP, u.port)).await;
    }
}

#[tauri::command]
async fn upnp_close(state: tauri::State<'_, AppState>) -> Result<(), String> {
    upnp_stop(&state).await;
    Ok(())
}

// ------------------------------------------------------------------------------------------
// LAN discovery (D67): the host answers "CCDISCOVER1" broadcasts on UDP 47801 with its room
// ------------------------------------------------------------------------------------------

const LAN_PORT: u16 = 47801;
const LAN_ASK: &[u8] = b"CCDISCOVER1";

#[tauri::command]
async fn lan_announce(state: tauri::State<'_, AppState>, name: String, port: u16, password: bool) -> Result<(), String> {
    if let Some(t) = state.lan.lock().unwrap().take() {
        t.abort();
    }
    let sock = tokio::net::UdpSocket::bind(("0.0.0.0", LAN_PORT)).await.map_err(|e| format!("LAN discovery unavailable: {e}"))?;
    let reply = json!({ "cc": 1, "name": name.chars().take(60).collect::<String>(), "port": port, "pw": password }).to_string();
    let task = tauri::async_runtime::spawn(async move {
        let mut buf = [0u8; 64];
        loop {
            let Ok((n, from)) = sock.recv_from(&mut buf).await else { continue };
            if &buf[..n] == LAN_ASK {
                let _ = sock.send_to(reply.as_bytes(), from).await;
            }
        }
    });
    *state.lan.lock().unwrap() = Some(task);
    Ok(())
}

fn lan_stop(state: &AppState) {
    if let Some(t) = state.lan.lock().unwrap().take() {
        t.abort();
    }
}

#[derive(Serialize)]
struct FoundRoom {
    name: String,
    ip: String,
    port: u16,
    password: bool,
}

/// Rooms hosted on this network (each answering host, once), within ~0.8 s.
#[tauri::command]
async fn lan_scan() -> Result<Vec<FoundRoom>, String> {
    let sock = tokio::net::UdpSocket::bind("0.0.0.0:0").await.map_err(|e| e.to_string())?;
    sock.set_broadcast(true).map_err(|e| e.to_string())?;
    let mut targets: Vec<std::net::Ipv4Addr> = vec![std::net::Ipv4Addr::BROADCAST, std::net::Ipv4Addr::LOCALHOST];
    for i in if_addrs::get_if_addrs().unwrap_or_default() {
        if let if_addrs::IfAddr::V4(v4) = &i.addr {
            if let Some(b) = v4.broadcast {
                if !targets.contains(&b) {
                    targets.push(b);
                }
            }
        }
    }
    for t in &targets {
        let _ = sock.send_to(LAN_ASK, (*t, LAN_PORT)).await;
    }
    let mut found: Vec<FoundRoom> = Vec::new();
    let deadline = tokio::time::Instant::now() + Duration::from_millis(800);
    let mut buf = [0u8; 512];
    while let Ok(Ok((n, from))) = tokio::time::timeout_at(deadline, sock.recv_from(&mut buf)).await {
        let Ok(v) = serde_json::from_slice::<Value>(&buf[..n]) else { continue };
        if v.get("cc").and_then(|c| c.as_u64()) != Some(1) {
            continue;
        }
        let ip = if from.ip().is_loopback() { "127.0.0.1".to_string() } else { from.ip().to_string() };
        let port = v.get("port").and_then(|p| p.as_u64()).unwrap_or(0) as u16;
        let name = v.get("name").and_then(|n| n.as_str()).unwrap_or("Room").to_string();
        let password = v.get("pw").and_then(|p| p.as_bool()).unwrap_or(false);
        // the same host can answer on several addresses (loopback, VPN, LAN): prefer LAN, then
        // anything over loopback
        let rank = |s: &str| match s.parse::<std::net::Ipv4Addr>() {
            Ok(a) if a.is_loopback() => 0,
            Ok(a) if a.is_private() => 2,
            _ => 1,
        };
        if let Some(f) = found.iter_mut().find(|f| f.port == port && f.name == name) {
            if rank(&ip) > rank(&f.ip) {
                f.ip = ip;
            }
            continue;
        }
        found.push(FoundRoom { name, ip, port, password });
    }
    Ok(found)
}

// ------------------------------------------------------------------------------------------
// App
// ------------------------------------------------------------------------------------------

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let state = AppState { allow_guests: std::env::var("CC_ALLOW_GUESTS").is_ok_and(|v| v == "1"), ..Default::default() };
    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            get_config, set_config, app_state, set_room, leave_room, get_room, editor_status, get_editor_status,
            show_home, open_editor, net_connect, net_send, net_close, host_start, host_send, host_drop, host_stop,
            host_port, room_load, room_save, room_forget, local_addresses, project_put, project_take,
            p2p_event, project_chunk, upnp_open, upnp_close, lan_announce, lan_scan, project_cached, project_from_cache
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            start_bulk(&handle);
            // CC_PROFILE=<name>: a separate profile (config, rooms and Construct sign-in), so two
            // copies of the app can run side by side for testing.
            if let Ok(p) = std::env::var("CC_PROFILE") {
                let safe: String = p.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
                if !safe.is_empty() {
                    let base = handle.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
                    *handle.state::<AppState>().profile_dir.lock().unwrap() = Some(base.join("profiles").join(safe));
                }
            }
            if let Ok(s) = std::fs::read_to_string(config_file(&handle)) {
                if let Ok(v) = serde_json::from_str::<Value>(&s) {
                    *handle.state::<AppState>().config.lock().unwrap() = v;
                }
            }
            let b = WebviewWindowBuilder::new(app, "home", WebviewUrl::App("index.html".into()))
                .title("Construct Collab")
                .inner_size(460.0, 760.0)
                .min_inner_size(400.0, 560.0)
                .resizable(true);
            webview_setup(&handle, b).build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            match (window.label(), event) {
                // Closing home while Construct is open just hides it (reopen it from the Collab panel).
                ("home", WindowEvent::CloseRequested { api, .. }) if app.get_webview_window("editor").is_some() => {
                    api.prevent_close();
                    let _ = window.hide();
                }
                ("editor", WindowEvent::Destroyed) => {
                    let st = app.state::<AppState>();
                    stop_client(&st, "editor");
                    *st.editor_status.lock().unwrap() = Value::Null;
                    let _ = app.emit_to("home", "cc://editor-status", json!({ "open": false }));
                    match app.get_webview_window("home") {
                        Some(home) if home.is_visible().unwrap_or(false) || st.host.lock().unwrap().is_some() => {
                            let _ = home.show();
                            let _ = home.set_focus();
                        }
                        _ => app.exit(0),
                    }
                }
                _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Construct Collab")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = event {
                show_home(app.clone());
            }
            if let RunEvent::Exit = event {
                let st = app.state::<AppState>();
                if let Some(h) = st.host.lock().unwrap().take() {
                    stop_host(h);
                }
                lan_stop(&st);
                // remove the router mapping now (it would expire within 2 h anyway)
                tauri::async_runtime::block_on(upnp_stop(&st));
            }
        });
}
