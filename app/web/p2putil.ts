// Pure helpers for direct (P2P) connections, D65: invite codes, manual connection codes and the
// framing of room messages over a WebRTC data channel. Unit-tested in app/test/p2putil.test.ts.

// ---------------------------------------------------------------- invite codes
// 80 random bits as 16 Crockford base32 characters: "CC-7KQ3-M9XD-2F8H-VB4N". The code is the
// whole secret of the rendezvous (relays only see a hash of it; messages are encrypted with it).
const B32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function makeInviteCode(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const bytes = rand(10);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return `CC-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}-${out.slice(12, 16)}`;
}

/** Normalises something a person typed or pasted into an invite code, or null if it isn't one.
 *  Case, spaces and dashes don't matter; Crockford look-alikes (O→0, I/L→1) are accepted. */
export function parseInviteCode(input: string): string | null {
  let s = input.trim().toUpperCase().replace(/[\s-]/g, "");
  if (s.startsWith("CC")) s = s.slice(2);
  s = s.replace(/O/g, "0").replace(/[IL]/g, "1");
  if (s.length !== 16 || [...s].some((c) => !B32.includes(c))) return null;
  return `CC-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}`;
}

// ---------------------------------------------------------------- manual codes
// A WebRTC offer or answer (with every ICE candidate in it), deflated and base64url'd:
// "CCO1.<…>" from the host, "CCA1.<…>" back from the guest. No relay involved at all.
export type ManualKind = "offer" | "answer";
const PREFIX: Record<ManualKind, string> = { offer: "CCO1.", answer: "CCA1." };

async function pipeBytes(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
function toB64Url(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64Url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

export async function encodeManual(kind: ManualKind, payload: { id: string; sdp: string }): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  return PREFIX[kind] + toB64Url(await pipeBytes(raw, new CompressionStream("deflate-raw")));
}

/** What kind of manual code this is, if any (cheap, no decoding). */
export function manualKind(input: string): ManualKind | null {
  const s = input.trim();
  if (s.startsWith(PREFIX.offer)) return "offer";
  if (s.startsWith(PREFIX.answer)) return "answer";
  return null;
}

export async function decodeManual(input: string, want: ManualKind): Promise<{ id: string; sdp: string } | null> {
  const s = input.replace(/\s+/g, "");
  if (!s.startsWith(PREFIX[want])) return null;
  try {
    const raw = await pipeBytes(fromB64Url(s.slice(PREFIX[want].length)), new DecompressionStream("deflate-raw"));
    const v = JSON.parse(new TextDecoder().decode(raw)) as { id?: unknown; sdp?: unknown };
    return typeof v.id === "string" && typeof v.sdp === "string" && v.sdp.startsWith("v=0") ? { id: v.id, sdp: v.sdp } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- data channel framing
// Room messages are JSON text ("{…}"). Data channels cap a message at ~256 KiB (and some stacks at
// 64 KiB), while a room message can be bigger (an image, a whole event sheet), so long ones go in
// parts: "\u0001<id>:<index>:<count>:<part>". "\u0002open" / "\u0002close" are the guest's editor
// connecting / disconnecting over a data channel that stays up.
export const MAX_PART = 16_000;
export const CTRL_OPEN = "\u0002open";
export const CTRL_CLOSE = "\u0002close";

export function frame(msg: string, id: number): string[] {
  if (msg.length <= MAX_PART && !msg.startsWith("\u0001") && !msg.startsWith("\u0002")) return [msg];
  const n = Math.ceil(msg.length / MAX_PART);
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(`\u0001${id}:${i}:${n}:${msg.slice(i * MAX_PART, (i + 1) * MAX_PART)}`);
  return out;
}

export class Unframer {
  private parts = new Map<number, { n: number; got: number; parts: string[] }>();
  /** A whole message, a control word ("\u0002…"), or null while parts are still missing. */
  feed(s: string): string | null {
    if (!s.startsWith("\u0001")) return s;
    const m = /^(\d+):(\d+):(\d+):/.exec(s.slice(1));
    if (!m) return null;
    const [id, i, n] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (n < 1 || n > 10_000 || i >= n) return null;
    let e = this.parts.get(id);
    if (!e || e.n !== n) this.parts.set(id, (e = { n, got: 0, parts: new Array<string>(n) }));
    if (e.parts[i] === undefined) e.got++;
    e.parts[i] = s.slice(1 + m[0].length);
    if (e.got < n) return null;
    this.parts.delete(id);
    return e.parts.join("");
  }
}
