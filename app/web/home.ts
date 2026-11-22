// Home window: profile, join/host, and status of the Construct window. Hosting itself runs in hub.ts.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { DEFAULT_PORT, PALETTE, textOn } from "@cc/shared";
import { Hub } from "./hub.js";
import { P2PGuest } from "./p2pguest.js";
import { makeInviteCode, manualKind, parseInviteCode } from "./p2putil.js";
import { NO_RTC, RTC_AVAILABLE } from "./rtc.js";
import { toWsUrl } from "./util.js";

interface Profile {
  userId: string;
  name: string;
  color?: string;
}
interface Config {
  profile?: Profile;
  recent?: string[];
  host?: { name?: string; port?: number; p2p?: boolean };
  /** invite code per room name, so a code keeps working when the host restarts the room (D65) */
  invites?: Record<string, string>;
  tab?: "join" | "host";
}
interface Room {
  url: string;
  password?: string;
  name?: string;
  hosting?: boolean;
}
interface EditorStatus {
  open?: boolean;
  signedIn?: boolean;
  edition?: string;
  addon?: "missing" | "installed" | "in-project";
  project?: string | null;
  connection?: string;
  color?: string | null;
  taken?: { color: string; name: string }[];
}
interface FoundRoom {
  name: string;
  ip: string;
  port: number;
  password: boolean;
}
interface Addr {
  ip: string;
  name: string;
  kind: "tailscale" | "radmin" | "zerotier" | "lan" | "other";
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KIND: Record<Addr["kind"], string> = { tailscale: "Tailscale", radmin: "Radmin VPN", zerotier: "ZeroTier", lan: "Same network (LAN)", other: "Other network" };

let cfg: Config = {};
let room: Room | null = null;
let status: EditorStatus = {};
let allowGuests = false;
let hostPassword = "";
const hub = new Hub();
const guest = new P2PGuest();
let upnp: { ip: string; port: number; reachable: boolean } | null = null;

function initials(name: string) {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "?") + (p[1]?.[0] ?? "")).toUpperCase();
}

async function save() {
  await invoke("set_config", { config: cfg });
}

function profileOk(): boolean {
  const n = $<HTMLInputElement>("name");
  const ok = !!cfg.profile?.name.trim();
  n.classList.toggle("bad", !ok);
  if (!ok) n.focus();
  return ok;
}

// ---------------------------------------------------------------- profile
function renderProfile() {
  const p = cfg.profile!;
  const av = $("avatar");
  // In a room, show the colour the room actually gave us.
  const shown = status.color ?? p.color ?? PALETTE[0];
  av.textContent = p.name ? initials(p.name) : "?";
  av.style.background = shown;
  av.style.color = textOn(shown);
  const note = $("color-note");
  const want = p.color?.toUpperCase();
  const clash = status.color && want && status.color.toUpperCase() !== want ? (status.taken ?? []).find((t) => t.color.toUpperCase() === want) : undefined;
  note.hidden = !status.color || !want || status.color.toUpperCase() === want;
  note.textContent = clash ? `${clash.name} already has that colour in this room, so you're shown in this one. Pick a free colour.` : "Your colour was taken in this room, so you got another. Pick a free colour.";
  const sw = $("swatches");
  sw.replaceChildren();
  const takenBy = new Map((status.taken ?? []).map((t) => [t.color.toUpperCase(), t.name]));
  for (const c of PALETTE) {
    const s = document.createElement("span");
    s.className = "swatch";
    s.setAttribute("role", "radio");
    s.setAttribute("aria-checked", String(c === p.color));
    const who = takenBy.get(c.toUpperCase());
    if (who) s.classList.add("taken");
    s.title = who ? `Taken by ${who} in this room` : c;
    s.style.background = c;
    s.onclick = () => {
      p.color = c;
      renderProfile();
      void save();
    };
    sw.append(s);
  }
}

// ---------------------------------------------------------------- tabs
function setTab(t: "join" | "host") {
  cfg.tab = t;
  if (t === "join") void scanLan();
  $("tab-join").setAttribute("aria-selected", String(t === "join"));
  $("tab-host").setAttribute("aria-selected", String(t === "host"));
  $("pane-join").hidden = t !== "join";
  $("pane-host").hidden = t !== "host";
}

// ---------------------------------------------------------------- join
function renderRecent() {
  const box = $("recent");
  box.replaceChildren();
  for (const a of cfg.recent ?? []) {
    const b = document.createElement("button");
    b.className = "chip small";
    b.textContent = a;
    b.title = "Use this address";
    b.onclick = () => ($<HTMLInputElement>("j-addr").value = a);
    box.append(b);
  }
}

async function join(addrIn?: string) {
  const err = $("j-err");
  err.hidden = true;
  $("j-reply-box").hidden = true;
  if (!profileOk()) return;
  const input = addrIn ?? $<HTMLInputElement>("j-addr").value.trim();
  const fail = (m: string) => ((err.textContent = m), (err.hidden = false));
  const password = $<HTMLInputElement>("j-pw").value || undefined;
  // A manual code from the host (D65): make our reply, show it, and join; the connection opens
  // when the host pastes the reply.
  const mk = manualKind(input);
  if ((mk || parseInviteCode(input)) && !RTC_AVAILABLE) return fail(NO_RTC);
  if (mk === "answer") return fail("That's a reply code: it goes in the host's window, not here.");
  if (mk === "offer") {
    const r = await guest.acceptManualInvite(input);
    if (!r) return fail("That manual code is incomplete or damaged. Copy the whole code again.");
    $<HTMLTextAreaElement>("j-reply").value = r.reply;
    $("j-reply-box").hidden = false;
    await setRoom({ url: r.url, password, name: "a manual connection" });
    await invoke("open_editor");
    return;
  }
  const code = parseInviteCode(input);
  const url = code ? `p2p:${code}` : toWsUrl(input);
  if (!url) return fail("Enter an invite code (CC-XXXX-XXXX-XXXX-XXXX) or the host's address (e.g. 192.168.1.20).");
  const shown = code ?? input;
  cfg.recent = [shown, ...(cfg.recent ?? []).filter((x) => x !== shown)].slice(0, 5);
  await save();
  renderRecent();
  await setRoom({ url, password, name: code ? `invite ${code}` : input });
  await invoke("open_editor");
}

// ---------------------------------------------------------------- rooms on this network (D67)
let scanning = false;
async function scanLan() {
  if (scanning || cfg.tab !== "join" || hub.running) return;
  scanning = true;
  try {
    const found = await invoke<FoundRoom[]>("lan_scan").catch(() => [] as FoundRoom[]);
    const box = $("j-lan");
    box.replaceChildren();
    $("j-lan-box").hidden = !found.length;
    for (const f of found) {
      const row = document.createElement("div");
      row.className = "lan";
      const n = document.createElement("span");
      n.className = "n";
      n.textContent = `${f.password ? "🔒 " : ""}${f.name}`;
      const a = document.createElement("span");
      a.className = "a";
      const addr = f.port === DEFAULT_PORT ? f.ip : `${f.ip}:${f.port}`;
      a.textContent = addr;
      const b = document.createElement("button");
      b.className = "small primary";
      b.textContent = "Join";
      b.onclick = () => {
        $<HTMLInputElement>("j-addr").value = addr;
        if (f.password && !$<HTMLInputElement>("j-pw").value) {
          $("j-err").textContent = "This room has a password: enter it, then press Join.";
          $("j-err").hidden = false;
          $("j-pw").focus();
          return;
        }
        void join(addr);
      };
      row.append(n, a, b);
      box.append(row);
    }
  } finally {
    scanning = false;
  }
}

async function setRoom(r: Room | null) {
  room = r;
  await invoke("set_room", { room: r });
  renderStatus();
}

// ---------------------------------------------------------------- host
async function startHosting() {
  const err = $("h-err");
  err.hidden = true;
  if (!profileOk()) return;
  const name = $<HTMLInputElement>("h-name").value.trim() || "My game";
  const portIn = $<HTMLInputElement>("h-port").value.trim();
  const port = portIn ? Number(portIn) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    err.textContent = "Port must be a number between 1024 and 65535 (or leave it empty).";
    err.hidden = false;
    return;
  }
  hostPassword = $<HTMLInputElement>("h-pw").value;
  const p2p = RTC_AVAILABLE && $<HTMLInputElement>("h-p2p").checked;
  const invites = (cfg.invites ??= {});
  const inviteCode = p2p ? (invites[name] ??= makeInviteCode()) : undefined;
  const btn = $<HTMLButtonElement>("h-go");
  btn.disabled = true;
  btn.textContent = "Starting…";
  try {
    const actual = await hub.start({ name, password: hostPassword || undefined, port, allowGuests, inviteCode });
    cfg.host = { name, port: portIn ? port : undefined, p2p };
    await save();
    await setRoom({ url: `ws://127.0.0.1:${actual}/ws`, password: hostPassword || undefined, name, hosting: true });
    await renderHosting();
    await invoke("open_editor");
  } catch (e) {
    err.textContent = String((e as Error)?.message ?? e);
    err.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = "Start hosting";
  }
}

async function stopHosting() {
  await hub.stop();
  upnp = null;
  $("hl-upnp-out").hidden = true;
  if (room?.hosting) await setRoom(null);
  await renderHosting();
}

async function renderHosting() {
  $("host-form").hidden = hub.running;
  $("host-live").hidden = !hub.running;
  if (!hub.running) return;
  const n = hub.members;
  const direct = hub.directCount;
  $("hl-title").textContent = `"${hub.name}" is live · ${n} ${n === 1 ? "person" : "people"} connected${direct ? ` (${direct} directly)` : ""}`;
  for (const el of document.querySelectorAll(".hl-pw")) el.textContent = hostPassword ? " and the room password" : "";
  $("hl-invite").hidden = !hub.inviteCode;
  $("hl-addr-t").firstChild!.textContent = hub.inviteCode ? "Or one of these addresses" : "Send teammates one of these addresses";
  if (hub.inviteCode) {
    $("hl-code").textContent = hub.inviteCode;
    const up = hub.p2p.relaysUp;
    $("hl-code-st").textContent = up ? `ready · ${up} relay${up === 1 ? "" : "s"}` : "reaching relays…";
  }
  renderUpnp();
  const addrs = await invoke<Addr[]>("local_addresses").catch(() => [] as Addr[]);
  const box = $("hl-addrs");
  box.replaceChildren();
  const portSuffix = hub.port === DEFAULT_PORT ? "" : `:${hub.port}`;
  if (!addrs.length) {
    const d = document.createElement("div");
    d.className = "hint";
    d.textContent = "No network found. Connect to your network or VPN (Tailscale, Radmin VPN) first.";
    box.append(d);
  }
  for (const a of addrs) {
    const row = document.createElement("div");
    row.className = "addr";
    const code = document.createElement("code");
    code.textContent = a.ip + portSuffix;
    const kind = document.createElement("span");
    kind.className = "kind";
    kind.textContent = KIND[a.kind];
    kind.title = a.name;
    const copy = document.createElement("button");
    copy.className = "small";
    copy.textContent = "Copy";
    copy.onclick = () =>
      navigator.clipboard.writeText(a.ip + portSuffix).then(
        () => ((copy.textContent = "Copied"), setTimeout(() => (copy.textContent = "Copy"), 1500)),
        () => (copy.textContent = "Select it"),
      );
    row.append(code, kind, copy);
    box.append(row);
  }
}

function copyButton(btn: HTMLElement, text: () => string) {
  btn.onclick = () =>
    navigator.clipboard.writeText(text()).then(
      () => ((btn.textContent = "Copied"), setTimeout(() => (btn.textContent = "Copy"), 1500)),
      () => (btn.textContent = "Select it"),
    );
}

// ---------------------------------------------------------------- UPnP (D66)
function renderUpnp() {
  const out = $("hl-upnp-out");
  const btn = $<HTMLButtonElement>("hl-upnp");
  btn.textContent = upnp ? "Close the router port" : "Open my router to the internet (UPnP)";
  if (!upnp) return;
  out.hidden = false;
  out.replaceChildren();
  const row = document.createElement("div");
  row.className = "addr";
  const code = document.createElement("code");
  const addr = upnp.port === DEFAULT_PORT ? upnp.ip : `${upnp.ip}:${upnp.port}`;
  code.textContent = addr;
  const kind = document.createElement("span");
  kind.className = "kind";
  kind.textContent = "Internet (router port open)";
  const copy = document.createElement("button");
  copy.className = "small";
  copy.textContent = "Copy";
  copyButton(copy, () => addr);
  row.append(code, kind, copy);
  out.append(row);
  if (!upnp.reachable) {
    const w = document.createElement("div");
    w.className = "err";
    w.textContent = "Your router is itself behind your provider's network, so this address won't work from outside. Use the invite code or a VPN instead.";
    out.append(w);
  }
}

async function toggleUpnp() {
  const btn = $<HTMLButtonElement>("hl-upnp");
  const out = $("hl-upnp-out");
  btn.disabled = true;
  try {
    if (upnp) {
      await invoke("upnp_close");
      upnp = null;
      out.hidden = true;
    } else {
      btn.textContent = "Asking your router…";
      upnp = await invoke<{ ip: string; port: number; reachable: boolean }>("upnp_open", { port: hub.port });
    }
  } catch (e) {
    out.hidden = false;
    out.replaceChildren();
    const d = document.createElement("div");
    d.className = "err";
    d.textContent = String((e as Error)?.message ?? e);
    out.append(d);
  } finally {
    btn.disabled = false;
    renderUpnp();
  }
}

// ---------------------------------------------------------------- manual codes, host side (D65)
async function makeManual() {
  const b = $<HTMLButtonElement>("hl-mk");
  b.disabled = true;
  b.textContent = "Making a code…";
  try {
    $<HTMLTextAreaElement>("hl-mcode").value = await hub.p2p.manualInvite();
    $<HTMLTextAreaElement>("hl-mreply").value = "";
    $("hl-mst").textContent = "";
    $("hl-m").hidden = false;
  } finally {
    b.disabled = false;
    b.textContent = "Make another code";
  }
}

async function acceptManual() {
  const st = $("hl-mst");
  const r = await hub.p2p.manualReply($<HTMLTextAreaElement>("hl-mreply").value);
  st.textContent =
    r === "ok"
      ? "Connecting… they appear in the room in a moment."
      : r === "bad"
        ? "That isn't a reply code (it starts with CCA1). Ask them to copy all of it."
        : "That reply is for an older code, or was already used. Make a new code.";
}

// ---------------------------------------------------------------- status
function setDot(id: string, cls: "" | "ok" | "warn" | "err") {
  $(id).className = `dot ${cls}`.trim();
}

function renderStatus() {
  const open = !!status.open;
  if (!open) {
    $("st-c").textContent = "Not open";
    setDot("st-c-dot", "");
  } else if (status.signedIn === false) {
    $("st-c").textContent = "Open · not signed in (sign in at the top right)";
    setDot("st-c-dot", "warn");
  } else {
    $("st-c").textContent = `Open · ${status.edition ?? "signed in"}${status.project ? ` · ${status.project}` : ""}`;
    setDot("st-c-dot", "ok");
  }
  $("st-open").textContent = open ? "Show" : "Open";

  const a = status.addon;
  $("st-a").textContent = !open
    ? "Checked when Construct opens"
    : a === "in-project"
      ? "Working in this project"
      : a === "installed"
        ? "Installed · add it to the project for layout sync"
        : "Not installed · Construct will offer to install it";
  setDot("st-a-dot", !open ? "" : a === "in-project" ? "ok" : "warn");

  const conn = status.connection ?? "";
  let r = "Not in a room";
  let dot: "" | "ok" | "warn" | "err" = "";
  if (room) {
    const where = room.hosting ? `hosting "${room.name}"` : room.name ?? room.url;
    if (!open) r = `Joining ${where} when Construct opens`;
    else if (conn.startsWith("live:")) {
      const n = Number(conn.slice(5));
      r = `Live · ${where} · ${n} ${n === 1 ? "person" : "people"}${room.url.startsWith("p2p:") && guest.state.startsWith("Connected (") ? ` · ${guest.state.slice(11, -1)}` : ""}`;
      dot = "ok";
    } else if (conn === "rejected" || conn === "error") {
      r = conn === "rejected" ? `Not let in to ${where} (see Construct)` : `Can't reach ${where}, retrying…`;
      dot = "err";
    } else {
      r = room.url.startsWith("p2p:") && guest.state ? `${where}: ${guest.state}` : `Connecting to ${where}…`;
      dot = "warn";
    }
  }
  $("st-r").textContent = r;
  setDot("st-r-dot", dot);
  $("st-leave").hidden = !room;
}

// ---------------------------------------------------------------- boot
async function boot() {
  const state = await invoke<{ allowGuests: boolean; version: string }>("app_state");
  allowGuests = state.allowGuests;
  $("ver").textContent = `v${state.version}`;
  cfg = ((await invoke("get_config")) as Config) ?? {};
  if (!cfg || typeof cfg !== "object") cfg = {};
  if (!cfg.profile) {
    cfg.profile = { userId: crypto.randomUUID(), name: "", color: PALETTE[Math.floor(Math.random() * PALETTE.length)] };
    await save();
  }
  room = (await invoke<Room | null>("get_room")) ?? null;
  status = await invoke<EditorStatus>("get_editor_status");

  const name = $<HTMLInputElement>("name");
  name.value = cfg.profile.name;
  let t: ReturnType<typeof setTimeout> | null = null;
  name.oninput = () => {
    cfg.profile!.name = name.value.trim();
    name.classList.remove("bad");
    renderProfile();
    if (t) clearTimeout(t);
    t = setTimeout(() => void save(), 400);
  };
  renderProfile();

  $("tab-join").onclick = () => (setTab("join"), void save());
  $("tab-host").onclick = () => (setTab("host"), void save());
  setTab(cfg.tab ?? "join");
  renderRecent();
  if (cfg.recent?.[0]) $<HTMLInputElement>("j-addr").value = cfg.recent[0];
  $("j-go").onclick = () => void join();
  for (const id of ["j-addr", "j-pw"]) $(id).onkeydown = (e) => e.key === "Enter" && void join();

  $<HTMLInputElement>("h-name").value = cfg.host?.name ?? "";
  $<HTMLInputElement>("h-port").value = cfg.host?.port ? String(cfg.host.port) : "";
  $<HTMLInputElement>("h-p2p").checked = RTC_AVAILABLE && cfg.host?.p2p !== false;
  if (!RTC_AVAILABLE) {
    $<HTMLInputElement>("h-p2p").disabled = true;
    $("h-p2p").parentElement!.title = NO_RTC;
    $<HTMLButtonElement>("hl-mk").disabled = true;
    $("hl-mk").title = NO_RTC;
  }
  $("h-go").onclick = () => void startHosting();
  copyButton($("hl-code-copy"), () => hub.inviteCode);
  $("hl-upnp").onclick = () => void toggleUpnp();
  $("hl-mk").onclick = () => void makeManual();
  copyButton($("hl-mcopy"), () => $<HTMLTextAreaElement>("hl-mcode").value);
  $("hl-mgo").onclick = () => void acceptManual();
  copyButton($("j-reply-copy"), () => $<HTMLTextAreaElement>("j-reply").value);
  await guest.init();
  guest.onStatus = () => renderStatus();
  setInterval(() => void scanLan(), 5000);
  $("hl-stop").onclick = () => void stopHosting();
  $("hl-open").onclick = () => void invoke("open_editor");
  $("st-open").onclick = () => void invoke("open_editor");
  $("st-leave").onclick = () => void (room?.hosting ? stopHosting() : setRoom(null));

  hub.onChange = () => void renderHosting();
  await listen<EditorStatus>("cc://editor-status", (e) => {
    status = e.payload ?? {};
    renderStatus();
    renderProfile();
  });
  await listen<Room | null>("cc://room", (e) => {
    room = e.payload;
    renderStatus();
  });
  renderStatus();
  if (!cfg.profile.name) name.focus();
}

// debug/test handle (tools/e2e-*.sh): the hosting hub and the direct-connection guest
(window as unknown as { __cc: unknown }).__cc = { hub, guest };

boot().catch((e) => {
  document.body.textContent = `Construct Collab couldn't start: ${String((e as Error)?.message ?? e)}`;
});
