// Host side of direct connections (D65). For each guest that says hello with the room's invite code
// (through the relays), or that a manual code is made for, one RTCPeerConnection with one data
// channel; when it opens, the hub treats it like any other connection.
import { decodeManual, encodeManual } from "./p2putil.js";
import { Pipe, gathered, newPeer } from "./rtc.js";
import { Rendezvous, type SignalMsg } from "./signal.js";

interface Pending {
  pc: RTCPeerConnection;
  sdp: string; // "" while gathering
  at: number;
}

export class P2PHost {
  readonly id = crypto.randomUUID().slice(0, 12);
  private rv: Rendezvous | null = null;
  private pending = new Map<string, Pending>();
  relaysUp = 0;
  onStatus: () => void = () => {};

  constructor(private attach: (pipe: Pipe) => void) {}

  get listening() {
    return !!this.rv;
  }

  start(code: string) {
    this.stop();
    const rv = (this.rv = new Rendezvous(code));
    rv.onstatus = (n) => {
      this.relaysUp = n;
      this.onStatus();
    };
    rv.onmessage = (m) => void this.onSignal(m).catch((e) => console.warn("[CC] p2p signal", e));
    rv.start();
  }

  stop() {
    this.rv?.stop();
    this.rv = null;
    this.relaysUp = 0;
    for (const p of this.pending.values()) p.pc.close();
    this.pending.clear();
  }

  private async onSignal(m: SignalMsg) {
    const rv = this.rv;
    if (!rv) return;
    if (m.t === "hello") {
      const p = this.pending.get(m.from);
      if (p && Date.now() - p.at < 30_000 && p.pc.signalingState === "have-local-offer") {
        // the guest asks again (our offer may not have reached them): same offer
        if (p.sdp) await rv.send({ t: "offer", from: this.id, to: m.from, sdp: p.sdp });
        return;
      }
      p?.pc.close();
      const sdp = await this.offer(m.from);
      await rv.send({ t: "offer", from: this.id, to: m.from, sdp });
    } else if (m.t === "answer" && m.to === this.id) {
      await this.accept(m.from, m.sdp);
    }
  }

  /** A new peer connection for `guest`, with its offer (all ICE candidates included). */
  private async offer(guest: string): Promise<string> {
    const pc = newPeer();
    const entry: Pending = { pc, sdp: "", at: Date.now() };
    this.pending.set(guest, entry);
    const dc = pc.createDataChannel("cc", { ordered: true });
    dc.onopen = () => {
      if (this.pending.get(guest)?.pc === pc) this.pending.delete(guest);
      this.attach(new Pipe(dc, pc));
    };
    await pc.setLocalDescription(await pc.createOffer());
    entry.sdp = await gathered(pc);
    // never answered: forget it (a manual code stays valid for 15 min)
    setTimeout(() => {
      if (this.pending.get(guest)?.pc === pc && pc.connectionState !== "connected") {
        pc.close();
        this.pending.delete(guest);
      }
    }, guest.startsWith("m") ? 15 * 60_000 : 60_000);
    return entry.sdp;
  }

  private async accept(guest: string, sdp: string): Promise<boolean> {
    const p = this.pending.get(guest);
    if (!p || p.pc.signalingState !== "have-local-offer") return false;
    await p.pc.setRemoteDescription({ type: "answer", sdp });
    return true;
  }

  // ---------------------------------------------------------------- manual codes
  /** A code to give one person by hand (no relays). */
  async manualInvite(): Promise<string> {
    const id = `m${crypto.randomUUID().slice(0, 8)}`;
    return encodeManual("offer", { id, sdp: await this.offer(id) });
  }

  /** Their reply code. */
  async manualReply(code: string): Promise<"ok" | "bad" | "unknown"> {
    const a = await decodeManual(code, "answer");
    if (!a) return "bad";
    return (await this.accept(a.id, a.sdp)) ? "ok" : "unknown";
  }
}
