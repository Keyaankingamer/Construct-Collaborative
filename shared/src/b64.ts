// Base64 for binary chunks. The native Uint8Array.toBase64 / fromBase64 (Chromium 140+, Safari
// 18.2+) are practically free; the fallbacks cost ~30 ms (encode) and ~70 ms (decode) per MB in
// WebView2 (measured, owner round 13), which added seconds to big project transfers.

type Native = { toBase64?: () => string };
type NativeCtor = { fromBase64?: (s: string) => Uint8Array };

export function bytesToB64(b: Uint8Array): string {
  const n = (b as unknown as Native).toBase64;
  if (typeof n === "function") return n.call(b);
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function b64ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const n = (Uint8Array as unknown as NativeCtor).fromBase64;
  if (typeof n === "function") return n(s) as Uint8Array<ArrayBuffer>;
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
