// Rendezvous for direct connections (D65): the host and a guest who share an invite code find each
// other through public Nostr relays and swap WebRTC offers/answers. Nothing of ours runs anywhere.
//  - Relays only see random throwaway keys, a hash of the code, and ciphertext: every message is
//    AES-GCM encrypted with a key derived from the code, so only people with the code can read or
//    forge them (that is also how messages are authenticated; no signature check needed).
//  - Events are "ephemeral" (kind 20000–29999): relays pass them on and don't store them.
//  - Every message goes to every relay; the first copy wins (relays come and go).
import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** Public relays that delivered our test events (tools/relayprobe.mjs, 2026-11-22). Keep in sync
 *  with the home window's CSP (tauri.conf.json). */
export const RELAYS = ["wss://nos.lol", "wss://relay.primal.net", "wss://nostr.mom", "wss://relay.snort.social", "wss://offchain.pub", "wss://relay.damus.io"];
const KIND = 25719;

export type SignalMsg =
  | { t: "hello"; from: string }
  | { t: "offer"; from: string; to: string; sdp: string }
  | { t: "answer"; from: string; to: string; sdp: string };

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export class Rendezvous {
  private sockets = new Map<string, WebSocket>();
  private seen = new Set<string>();
  private sk = schnorr.utils.randomSecretKey();
  private pub = bytesToHex(schnorr.getPublicKey(this.sk));
  private key: Promise<CryptoKey>;
  private stopped = false;
  readonly topic: string;
  onmessage: (m: SignalMsg) => void = () => {};
  onstatus: (relaysUp: number) => void = () => {};

  constructor(code: string) {
    this.topic = bytesToHex(sha256(utf8ToBytes(`construct-collab topic:${code}`))).slice(0, 40);
    this.key = crypto.subtle.importKey("raw", sha256(utf8ToBytes(`construct-collab key:${code}`)) as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
  }

  get relaysUp(): number {
    let n = 0;
    for (const w of this.sockets.values()) if (w.readyState === WebSocket.OPEN) n++;
    return n;
  }

  start() {
    for (const url of RELAYS) this.open(url, 0);
  }

  stop() {
    this.stopped = true;
    // closing the sockets below must not report "relays down" to whoever moved on
    this.onstatus = () => {};
    this.onmessage = () => {};
    for (const w of this.sockets.values()) w.close();
    this.sockets.clear();
  }

  private open(url: string, attempt: number) {
    if (this.stopped) return;
    let w: WebSocket;
    try {
      w = new WebSocket(url);
    } catch {
      return;
    }
    this.sockets.set(url, w);
    w.onopen = () => {
      attempt = 0;
      w.send(JSON.stringify(["REQ", "cc", { kinds: [KIND], "#t": [this.topic], since: Math.floor(Date.now() / 1000) - 20 }]));
      this.onstatus(this.relaysUp);
    };
    w.onmessage = (e) => {
      try {
        const d = JSON.parse(String(e.data));
        if (d[0] === "EVENT" && d[2]) void this.receive(d[2]);
      } catch {
        /* not for us */
      }
    };
    w.onclose = () => {
      if (this.sockets.get(url) === w) this.sockets.delete(url);
      this.onstatus(this.relaysUp);
      if (!this.stopped) setTimeout(() => this.open(url, attempt + 1), Math.min(30_000, 2000 * 2 ** attempt));
    };
  }

  private async receive(ev: { id?: string; pubkey?: string; content?: string; created_at?: number; tags?: string[][] }) {
    if (!ev.id || !ev.content || ev.pubkey === this.pub || this.seen.has(ev.id)) return;
    this.seen.add(ev.id);
    if (this.seen.size > 2000) this.seen.clear();
    if (!ev.tags?.some((t) => t[0] === "t" && t[1] === this.topic)) return;
    if (Math.abs(Date.now() / 1000 - (ev.created_at ?? 0)) > 120) return; // stale
    try {
      const raw = unb64(ev.content);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, await this.key, raw.slice(12));
      const m = JSON.parse(new TextDecoder().decode(plain)) as SignalMsg;
      if (m && typeof m.t === "string" && typeof m.from === "string") this.onmessage(m);
    } catch {
      /* someone without the code, or garbage */
    }
  }

  async send(m: SignalMsg) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await this.key, new TextEncoder().encode(JSON.stringify(m))));
    const body = new Uint8Array(12 + ct.length);
    body.set(iv);
    body.set(ct, 12);
    const e = { pubkey: this.pub, created_at: Math.floor(Date.now() / 1000), kind: KIND, tags: [["t", this.topic]], content: b64(body) };
    const id = bytesToHex(sha256(utf8ToBytes(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]))));
    const msg = JSON.stringify(["EVENT", { ...e, id, sig: bytesToHex(schnorr.sign(hexToBytes(id), this.sk)) }]);
    for (const w of this.sockets.values()) if (w.readyState === WebSocket.OPEN) w.send(msg);
  }
}
