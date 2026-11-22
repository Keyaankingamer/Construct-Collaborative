// Guest side of direct connections (D65). The editor's room connection to "p2p:<invite code>" or
// "p2p:manual:<id>" is handed to this window by the app (cc://p2p events); this window holds the
// WebRTC connection and passes frames back with p2p_event. The data channel outlives the editor's
// connection: reconnecting (e.g. after the project reopens) is just "\u0002open" again.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { bytesToB64 } from "@cc/shared";
import { CTRL_CLOSE, CTRL_OPEN, decodeManual, encodeManual } from "./p2putil.js";
import { Pipe, gathered, newPeer, routeOf } from "./rtc.js";
import { Rendezvous, type SignalMsg } from "./signal.js";

type AppEvent = { kind: "connect"; gen: number; url: string } | { kind: "send"; gen: number; data: string } | { kind: "close"; gen: number };

const GIVE_UP_MS = 45_000;

export class P2PGuest {
  private gen = 0;
  private url = "";
  private pipe: Pipe | null = null;
  private rv: Rendezvous | null = null;
  private pc: RTCPeerConnection | null = null;
  private myId = "";
  private timers: ReturnType<typeof setTimeout>[] = [];
  private manual: { id: string; pc: RTCPeerConnection; pipe: Pipe | null } | null = null;
  /** shown in the home window: "Connecting directly… (3 relays)", "direct over the internet"… */
  state = "";
  onStatus: () => void = () => {};

  async init() {
    await listen<AppEvent>("cc://p2p", (e) => this.onApp(e.payload));
  }

  /** why the last attempt failed, shown until one succeeds (the editor retries at once) */
  private lastFail = "";

  private set(s: string) {
    this.state = s && this.lastFail && !s.startsWith("Connected") ? `${s} Last try: ${this.lastFail}` : s;
    this.onStatus();
  }

  /** Events reach the app one after another, in order (a project's parts before its end). */
  private evChain: Promise<unknown> = Promise.resolve();
  private ev(kind: string, extra: { data?: string; hash?: string; total?: number; base?: string | null } = {}) {
    if (kind !== "project_data") this.flushParts();
    const args = { gen: this.gen, kind, data: extra.data ?? null, hash: extra.hash ?? null, total: extra.total ?? null, base: extra.base ?? null };
    this.evChain = this.evChain.then(() => invoke("p2p_event", args)).catch(() => {});
  }
  /** Project parts arrive in 64 KB messages: handed to the app 1 MB at a time (one call each, D73). */
  private parts: Uint8Array[] = [];
  private partBytes = 0;
  private addPart(b: ArrayBuffer) {
    this.parts.push(new Uint8Array(b));
    this.partBytes += b.byteLength;
    if (this.partBytes >= 1024 * 1024) this.flushParts();
  }
  private flushParts() {
    if (!this.parts.length) return;
    const all = new Uint8Array(this.partBytes);
    let o = 0;
    for (const p of this.parts) {
      all.set(p, o);
      o += p.length;
    }
    this.parts = [];
    this.partBytes = 0;
    this.ev("project_data", { data: bytesToB64(all) });
  }

  private onApp(p: AppEvent) {
    if (p.kind === "connect") {
      this.gen = p.gen;
      this.connect(p.url);
      return;
    }
    if (p.gen !== this.gen) return;
    if (p.kind === "send") this.pipe?.sendText(p.data);
    else {
      // the editor left (or reconnects): the host drops its session, the channel stays up
      this.pipe?.sendText(CTRL_CLOSE);
      this.stopSignal();
    }
  }

  private connect(url: string) {
    const target = url.slice(4);
    if (this.pipe && !this.pipe.closed && this.url === url) {
      this.pipe.sendText(CTRL_OPEN);
      this.ev("open");
      return;
    }
    this.pipe?.close();
    this.pipe = null;
    this.stopSignal();
    this.url = url;
    if (target.startsWith("manual:")) {
      const m = this.manual;
      if (!m || m.id !== target.slice(7) || m.pc.connectionState === "closed" || m.pc.connectionState === "failed")
        return this.ev("close", { data: "That manual code has been used up. Ask the host for a new one." });
      if (m.pipe && !m.pipe.closed) return this.adopt(m.pipe);
      this.set("Waiting for the host to enter your reply code…");
      this.later(() => this.ev("close", { data: "The host didn't enter your reply code in time. Ask them for a new code." }), 15 * 60_000);
      return;
    }
    // invite code: find the host through the relays
    this.myId = crypto.randomUUID().slice(0, 12);
    const rv = (this.rv = new Rendezvous(target));
    rv.onstatus = (n) => this.set(n ? `Looking for the host (${n} relay${n === 1 ? "" : "s"})…` : "Reaching the relays…");
    rv.onmessage = (m) => void this.onSignal(m).catch((e) => console.warn("[CC] p2p signal", e));
    rv.start();
    this.set("Reaching the relays…");
    const hello = () => {
      if (this.rv !== rv || this.pc) return;
      void rv.send({ t: "hello", from: this.myId });
      this.later(hello, 2500);
    };
    this.later(hello, 400);
    this.later(() => {
      if (this.pipe) return;
      const why = !rv.relaysUp
        ? "Couldn't reach the relays that connect you to the host (internet down, or blocked here). Join by address instead."
        : this.pc
          ? "Found the host, but couldn't connect directly (a strict network on one side). Try the host's address (UPnP or a VPN like Tailscale)."
          : "No host answered this invite code. Check the code, and that the host has the room running.";
      this.stopSignal();
      this.lastFail = why;
      this.set("");
      this.ev("close", { data: why });
    }, GIVE_UP_MS);
  }

  private later(fn: () => void, ms: number) {
    this.timers.push(setTimeout(fn, ms));
  }

  private stopSignal() {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.rv?.stop();
    this.rv = null;
    if (this.pc && (!this.pipe || this.pipe.pc !== this.pc)) this.pc.close();
    this.pc = null;
  }

  private async onSignal(m: SignalMsg) {
    if (m.t !== "offer" || m.to !== this.myId || !this.rv) return;
    if (this.pc) {
      if (this.pc.remoteDescription?.sdp === m.sdp) return; // the same offer again
      this.pc.close();
    }
    this.set("Connecting directly…");
    const pc = (this.pc = newPeer());
    this.watchChannel(pc, (pipe) => this.adopt(pipe));
    await pc.setRemoteDescription({ type: "offer", sdp: m.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    const sdp = await gathered(pc);
    await this.rv?.send({ t: "answer", from: this.myId, to: m.from, sdp });
  }

  private watchChannel(pc: RTCPeerConnection, ready: (p: Pipe) => void) {
    pc.ondatachannel = (e) => {
      const dc = e.channel;
      const go = () => ready(new Pipe(dc, pc));
      if (dc.readyState === "open") go();
      else dc.addEventListener("open", go, { once: true });
    };
  }

  private adopt(pipe: Pipe) {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.rv?.stop();
    this.rv = null;
    this.pc = null;
    this.lastFail = "";
    this.pipe = pipe;
    pipe.onText = (s) => this.fromHost(s);
    pipe.onBinary = (b) => this.addPart(b);
    pipe.onClose = (why) => {
      if (this.pipe !== pipe) return;
      this.pipe = null;
      this.set("");
      this.ev("close", { data: `${why}. Reconnecting…` });
    };
    pipe.sendText(CTRL_OPEN);
    this.ev("open");
    void routeOf(pipe.pc).then((r) => this.set(`Connected (${r})`));
  }

  private fromHost(s: string) {
    if (s.startsWith('{"t":"project.begin"') || s.startsWith('{"t":"project.end"')) {
      try {
        const m = JSON.parse(s) as { t: string; hash?: string; size?: number; base?: string | null };
        if (m.t === "project.begin") return this.ev("project_begin", { hash: m.hash, total: m.size ?? 0, base: m.base ?? null });
        if (m.t === "project.end") return this.ev("project_end", { hash: m.hash });
      } catch {
        /* fall through */
      }
    }
    this.ev("msg", { data: s });
  }

  // ---------------------------------------------------------------- manual codes
  /** The host's code → our reply code (to send back), and the room URL to join. */
  async acceptManualInvite(code: string): Promise<{ reply: string; url: string } | null> {
    const o = await decodeManual(code, "offer");
    if (!o) return null;
    this.manual?.pc.close();
    const pc = newPeer();
    const m = (this.manual = { id: o.id, pc, pipe: null as Pipe | null });
    this.watchChannel(pc, (pipe) => {
      m.pipe = pipe;
      if (this.url === `p2p:manual:${o.id}`) this.adopt(pipe);
    });
    await pc.setRemoteDescription({ type: "offer", sdp: o.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    const reply = await encodeManual("answer", { id: o.id, sdp: await gathered(pc) });
    return { reply, url: `p2p:manual:${o.id}` };
  }
}
