// WebRTC plumbing for direct connections (D65): one RTCPeerConnection per guest, one ordered data
// channel ("cc") carrying the same room messages as the WebSocket, framed (p2putil.ts), with
// back-pressure so big transfers (project files, images) don't overflow the channel.
import { Unframer, frame } from "./p2putil.js";

/** Public STUN servers: they only tell each side its internet address (for hole punching). */
export const ICE_SERVERS: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];

/** Direct connections need WebRTC in this webview (WebView2 has it; WKWebView should on macOS 12+,
 *  not verified). Without it, invite and manual codes are switched off and addresses still work. */
export const RTC_AVAILABLE = typeof RTCPeerConnection !== "undefined";
export const NO_RTC = "Direct connections (invite and manual codes) aren't available on this computer. Join by the host's address instead.";

export function newPeer(): RTCPeerConnection {
  return new RTCPeerConnection({ iceServers: ICE_SERVERS });
}

/** The local description once ICE gathering is done (or after `ms`), with every candidate in it:
 *  one message each way is then enough to connect (no trickle). */
export async function gathered(pc: RTCPeerConnection, ms = 2500): Promise<string> {
  if (pc.iceGatheringState !== "complete") {
    await new Promise<void>((resolve) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      }
      function check() {
        if (pc.iceGatheringState === "complete") done();
      }
      pc.addEventListener("icegatheringstatechange", check);
    });
  }
  return pc.localDescription?.sdp ?? "";
}

/** How the connection got through, for the UI: "direct (same network)", "direct (internet)"… */
export async function routeOf(pc: RTCPeerConnection): Promise<string> {
  try {
    const stats = await pc.getStats();
    let pair: { localCandidateId?: string; remoteCandidateId?: string } | null = null;
    stats.forEach((s) => {
      if (s.type === "transport" && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
    });
    if (!pair) stats.forEach((s) => { if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s; });
    const p = pair as { localCandidateId?: string; remoteCandidateId?: string } | null;
    const local = p?.localCandidateId ? stats.get(p.localCandidateId) : null;
    const remote = p?.remoteCandidateId ? stats.get(p.remoteCandidateId) : null;
    const types = [local?.candidateType, remote?.candidateType];
    if (types.includes("relay")) return "relayed";
    if (types.every((t) => t === "host")) return "direct, same network";
    return "direct over the internet";
  } catch {
    return "direct";
  }
}

type Item = string | ArrayBuffer;

/** A framed, back-pressured data channel. */
export class Pipe {
  private queue: Item[] = [];
  private pumping = false;
  private nextId = 1;
  private unframer = new Unframer();
  closed = false;
  onText: (s: string) => void = () => {};
  onBinary: (b: ArrayBuffer) => void = () => {};
  onClose: (reason: string) => void = () => {};

  constructor(
    readonly dc: RTCDataChannel,
    readonly pc: RTCPeerConnection,
  ) {
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = 2 * 1024 * 1024;
    dc.onmessage = (e) => {
      if (typeof e.data === "string") {
        const whole = this.unframer.feed(e.data);
        if (whole !== null) this.onText(whole);
      } else this.onBinary(e.data as ArrayBuffer);
    };
    const gone = (why: string) => {
      if (this.closed) return;
      this.closed = true;
      this.queue = [];
      for (const r of this.idle.splice(0)) r();
      this.onClose(why);
    };
    dc.onclose = () => gone("The direct connection closed");
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed" || pc.connectionState === "closed") gone("The direct connection was lost");
    });
  }

  sendText(s: string) {
    if (this.closed) return;
    this.queue.push(...frame(s, this.nextId++));
    void this.pump();
  }

  sendBinary(b: ArrayBuffer) {
    if (this.closed) return;
    this.queue.push(b);
    void this.pump();
  }

  private idle: (() => void)[] = [];
  /** Resolves when everything queued so far has been handed to the channel. Event-driven, not
   *  polled: timers crawl in a hidden window (the Collab window usually is). */
  drained(): Promise<void> {
    if (this.closed || (!this.queue.length && !this.pumping)) return Promise.resolve();
    return new Promise((r) => this.idle.push(r));
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length && !this.closed && this.dc.readyState === "open") {
        // Chrome closes a channel whose buffer passes 16 MB; below 8 MB nothing waits (a 2.6 MB image
        // took 3 s when this paused at 1 MB: the low-buffer event didn't fire reliably, live test)
        if (this.dc.bufferedAmount > 8 * 1024 * 1024) {
          await new Promise<void>((r) => {
            const t = setTimeout(r, 15); // in case the event never fires
            this.dc.addEventListener("bufferedamountlow", () => (clearTimeout(t), r()), { once: true });
          });
          continue;
        }
        const it = this.queue.shift()!;
        if (typeof it === "string") this.dc.send(it);
        else this.dc.send(it);
      }
    } catch {
      /* channel closing */
    } finally {
      this.pumping = false;
      if (!this.queue.length || this.closed) for (const r of this.idle.splice(0)) r();
    }
  }

  close() {
    this.closed = true;
    try {
      this.dc.close();
      this.pc.close();
    } catch {
      /* already */
    }
  }
}
