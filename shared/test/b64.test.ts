import { describe, expect, it } from "vitest";
import { b64ToBytes, bytesToB64 } from "../src/b64.js";

describe("binary base64 (project transfers, D73)", () => {
  it("round-trips bytes of every value and odd lengths", () => {
    for (const n of [0, 1, 2, 3, 255, 256, 0x8000 + 5, 100_001]) {
      const b = new Uint8Array(n).map((_, i) => (i * 37 + 11) & 255);
      const s = bytesToB64(b);
      expect(s).toBe(Buffer.from(b).toString("base64"));
      expect([...b64ToBytes(s)]).toEqual([...b]);
    }
  });
});
