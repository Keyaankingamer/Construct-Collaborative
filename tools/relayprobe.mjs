// DEV: which public Nostr relays deliver our ephemeral signalling events (P2P invite codes, D65)?
//   node tools/relayprobe.mjs [relay…]
// For each relay: subscribe on one socket, publish on another, report OK/latency or the error.
import { schnorr } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";

const RELAYS = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.primal.net", "wss://relay.nostr.band", "wss://nostr.mom", "wss://relay.snort.social", "wss://offchain.pub", "wss://nostr.wine"];
const KIND = 25719;

function sign(sk, ev) {
  const pubkey = bytesToHex(schnorr.getPublicKey(sk));
  const e = { ...ev, pubkey, created_at: Math.floor(Date.now() / 1000) };
  const id = bytesToHex(sha256(utf8ToBytes(JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]))));
  return { ...e, id, sig: bytesToHex(schnorr.sign(hexToBytes(id), sk)) };
}

async function probe(url) {
  const topic = bytesToHex(randomBytes(16));
  const open = (u) => new Promise((res, rej) => { const w = new WebSocket(u); w.onopen = () => res(w); w.onerror = () => rej(new Error("connect failed")); setTimeout(() => rej(new Error("connect timeout")), 6000); });
  try {
    const sub = await open(url);
    const pub = await open(url);
    const got = new Promise((res) => {
      sub.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === "EVENT") res(Date.now()); };
      setTimeout(() => res(null), 6000);
    });
    sub.send(JSON.stringify(["REQ", "s", { kinds: [KIND], "#t": [topic], since: Math.floor(Date.now() / 1000) - 30 }]));
    await new Promise((r) => setTimeout(r, 600));
    let ok = "no OK";
    pub.onmessage = (m) => { const d = JSON.parse(m.data); if (d[0] === "OK") ok = d[2] ? "accepted" : `rejected: ${d[3]}`; else if (d[0] === "NOTICE") ok = `notice: ${d[1]}`; };
    const t0 = Date.now();
    pub.send(JSON.stringify(["EVENT", sign(randomBytes(32), { kind: KIND, tags: [["t", topic]], content: "probe" })]));
    const t1 = await got;
    sub.close(); pub.close();
    return `${url}: ${t1 ? `delivered in ${t1 - t0} ms` : "NOT delivered"} (${ok})`;
  } catch (e) {
    return `${url}: ${e.message}`;
  }
}
for (const line of await Promise.all(RELAYS.map(probe))) console.log(line);
process.exit(0);
