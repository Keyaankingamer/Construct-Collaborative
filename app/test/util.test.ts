import { describe, expect, it } from "vitest";
import { roomSlug, toWsUrl } from "../web/util.js";

describe("toWsUrl", () => {
  it("adds the default port and path", () => {
    expect(toWsUrl("100.101.102.103")).toBe("ws://100.101.102.103:47800/ws");
    expect(toWsUrl(" 192.168.1.20 ")).toBe("ws://192.168.1.20:47800/ws");
    expect(toWsUrl("my-pc.tailnet.ts.net")).toBe("ws://my-pc.tailnet.ts.net:47800/ws");
  });
  it("keeps an explicit port", () => {
    expect(toWsUrl("10.0.0.5:5000")).toBe("ws://10.0.0.5:5000/ws");
    expect(toWsUrl("[fd7a::1]:5000")).toBe("ws://[fd7a::1]:5000/ws");
  });
  it("accepts full URLs and strips http(s) and paths", () => {
    expect(toWsUrl("ws://1.2.3.4:47800/ws")).toBe("ws://1.2.3.4:47800/ws");
    expect(toWsUrl("http://1.2.3.4/whatever")).toBe("ws://1.2.3.4:47800/ws");
  });
  it("rejects junk", () => {
    expect(toWsUrl("")).toBeNull();
    expect(toWsUrl("not an address!")).toBeNull();
  });
});

describe("roomSlug", () => {
  it("makes folder-safe ids", () => {
    expect(roomSlug("My Game!")).toBe("my-game");
    expect(roomSlug("  ")).toBe("room");
    expect(roomSlug("Ünïcode ✨ room")).toBe("n-code-room");
  });
});
