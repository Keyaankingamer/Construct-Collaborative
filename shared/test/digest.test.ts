import { describe, expect, it } from "vitest";
import { digestEntry, digestsMatch, firstDigestMismatch } from "../src/digest.js";

describe("sheet digests", () => {
  it("matches identical digests", () => {
    const rows = [digestEntry("a", "a1"), digestEntry("b", "b1")];
    expect(firstDigestMismatch(rows, [...rows])).toBe(-1);
  });

  it("detects a different row head", () => {
    expect(firstDigestMismatch(["a.1", "b.2"], ["a.1", "c.2"])).toBe(1);
  });

  it("detects extra or missing rows", () => {
    expect(firstDigestMismatch(["a.1"], ["a.1", "b.2"])).toBe(1);
    expect(firstDigestMismatch(["a.1", "b.2"], ["a.1"])).toBe(1);
  });

  it("detects differing children when both sides can see them", () => {
    expect(firstDigestMismatch(["g.1"], ["g.2"])).toBe(0);
  });

  it("ignores children when one side has the row collapsed", () => {
    expect(firstDigestMismatch([digestEntry("g", null)], ["g.2"])).toBe(-1);
    expect(firstDigestMismatch(["g.2"], [digestEntry("g", null)])).toBe(-1);
  });

  it("compares sheet names", () => {
    expect(digestsMatch({ sheet: "A", seq: 1, rows: [] }, { sheet: "B", seq: 1, rows: [] })).toBe(false);
    expect(digestsMatch({ sheet: "A", seq: 1, rows: ["x"] }, { sheet: "A", seq: 1, rows: ["x"] })).toBe(true);
  });
});
