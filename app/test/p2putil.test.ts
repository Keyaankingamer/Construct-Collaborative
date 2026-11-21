import { describe, expect, it } from "vitest";
import { CTRL_OPEN, MAX_PART, Unframer, decodeManual, encodeManual, frame, makeInviteCode, manualKind, parseInviteCode } from "../web/p2putil.js";

describe("invite codes", () => {
  it("are CC- plus four groups of four", () => {
    const c = makeInviteCode();
    expect(c).toMatch(/^CC-[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(makeInviteCode()).not.toBe(c);
  });
  it("encode all 80 bits", () => {
    expect(makeInviteCode(() => new Uint8Array(10))).toBe("CC-0000-0000-0000-0000");
    expect(makeInviteCode(() => new Uint8Array(10).fill(255))).toBe("CC-ZZZZ-ZZZZ-ZZZZ-ZZZZ");
  });
  it("parse what people type", () => {
    const c = makeInviteCode();
    expect(parseInviteCode(c)).toBe(c);
    expect(parseInviteCode(` ${c.toLowerCase()} `)).toBe(c);
    expect(parseInviteCode(c.replace(/-/g, ""))).toBe(c);
    expect(parseInviteCode(c.slice(3))).toBe(c);
    expect(parseInviteCode("cc-0ooo-1il1-0000-0000")).toBe("CC-0000-1111-0000-0000");
  });
  it("reject addresses and junk", () => {
    expect(parseInviteCode("192.168.1.20")).toBeNull();
    expect(parseInviteCode("CC-1234-5678")).toBeNull();
    expect(parseInviteCode("CC-UUUU-0000-0000-0000")).toBeNull(); // U isn't in Crockford base32
  });
});

describe("manual codes", () => {
  const sdp = "v=0\r\no=- 46117 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\n" + "a=candidate:1 1 udp 2113937151 abc.local 54400 typ host\r\n".repeat(6);
  it("round-trip and shrink", async () => {
    const code = await encodeManual("offer", { id: "slot1", sdp });
    expect(manualKind(code)).toBe("offer");
    expect(code.length).toBeLessThan(sdp.length);
    expect(await decodeManual(code, "offer")).toEqual({ id: "slot1", sdp });
    // pasted with line breaks
    expect(await decodeManual(code.replace(/(.{40})/g, "$1\n"), "offer")).toEqual({ id: "slot1", sdp });
  });
  it("don't mix offers and answers, and reject junk", async () => {
    const code = await encodeManual("answer", { id: "x", sdp });
    expect(manualKind(code)).toBe("answer");
    expect(await decodeManual(code, "offer")).toBeNull();
    expect(await decodeManual("CCA1.garbage!!", "answer")).toBeNull();
    expect(manualKind("1.2.3.4")).toBeNull();
  });
});

describe("framing", () => {
  it("passes short messages through", () => {
    const u = new Unframer();
    expect(frame('{"t":"ping"}', 1)).toEqual(['{"t":"ping"}']);
    expect(u.feed('{"t":"ping"}')).toBe('{"t":"ping"}');
    expect(u.feed(CTRL_OPEN)).toBe(CTRL_OPEN);
  });
  it("splits and joins long messages, interleaved and out of order", () => {
    const a = JSON.stringify({ t: "blob", data: "x".repeat(MAX_PART * 2 + 5) });
    const b = JSON.stringify({ t: "blob", data: "y".repeat(MAX_PART + 1) });
    const fa = frame(a, 7);
    const fb = frame(b, 8);
    expect(fa.length).toBe(3);
    const u = new Unframer();
    expect(u.feed(fa[2])).toBeNull();
    expect(u.feed(fb[0])).toBeNull();
    expect(u.feed(fa[0])).toBeNull();
    expect(u.feed(fb[1])).toBe(b);
    expect(u.feed(fa[1])).toBe(a);
  });
});
