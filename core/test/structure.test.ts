import { describe, expect, it } from "vitest";
import { describeChange } from "../src/features/structure.js";

const set = (...xs: string[]) => new Set(xs.map((x) => x.replace(":", "\u0000")));

describe("describeChange", () => {
  it("returns null when nothing changed", () => {
    expect(describeChange(set("layout:A"), set("layout:A"))).toBeNull();
  });

  it("describes additions and deletions", () => {
    expect(describeChange(set("layout:A"), set("layout:A", "eventSheet:S"))).toBe('added event sheet "S"');
    expect(describeChange(set("layout:A", "objectType:Player"), set("layout:A"))).toBe('deleted object type "Player"');
  });

  it("treats one removal plus one addition of the same kind as a rename", () => {
    expect(describeChange(set("layout:Layout 2"), set("layout:Level 1"))).toBe('renamed layout "Layout 2" to "Level 1"');
  });

  it("summarises long lists", () => {
    const after = set("objectType:a", "objectType:b", "objectType:c", "objectType:d", "objectType:e");
    expect(describeChange(set(), after)).toBe('added object type "a", object type "b", object type "c" and 2 more');
  });
});
