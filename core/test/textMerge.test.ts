import { describe, expect, it } from "vitest";
import { diffLines, merge3 } from "../src/features/textMerge.js";

const base = ["function a() {", "  return 1;", "}", "", "function b() {", "  return 2;", "}"].join("\n");

describe("diffLines", () => {
  it("finds replaced, inserted and deleted lines", () => {
    expect(diffLines(["a", "b", "c"], ["a", "B", "c"])).toEqual([{ start: 1, end: 2, lines: ["B"] }]);
    expect(diffLines(["a", "c"], ["a", "b", "c"])).toEqual([{ start: 1, end: 1, lines: ["b"] }]);
    expect(diffLines(["a", "b", "c"], ["a", "c"])).toEqual([{ start: 1, end: 2, lines: [] }]);
    expect(diffLines(["a"], ["a"])).toEqual([]);
  });
});

describe("merge3 (script files)", () => {
  it("keeps both people's edits to different functions", () => {
    const mine = base.replace("return 1;", "return 10;");
    const theirs = base.replace("return 2;", "return 20;");
    expect(merge3(base, mine, theirs)).toBe(base.replace("return 1;", "return 10;").replace("return 2;", "return 20;"));
  });
  it("takes theirs when I changed nothing, mine when they changed nothing", () => {
    const theirs = base + "\n// end";
    expect(merge3(base, base, theirs)).toBe(theirs);
    expect(merge3(base, theirs, base)).toBe(theirs);
  });
  it("accepts the identical change on both sides", () => {
    const both = base.replace("return 1;", "return 3;");
    expect(merge3(base, both, both)).toBe(both);
  });
  it("reports overlapping edits as a conflict", () => {
    expect(merge3(base, base.replace("return 1;", "return 10;"), base.replace("return 1;", "return 11;"))).toBeNull();
  });
  it("merges an insertion with an edit elsewhere", () => {
    const mine = base.replace("}\n\nfunction b", "}\n// helper\n\nfunction b");
    const theirs = base.replace("return 2;", "return 22;");
    expect(merge3(base, mine, theirs)).toBe(mine.replace("return 2;", "return 22;"));
  });
  it("merges two edits in different places on the same line (owner round 14)", () => {
    const b = ["let a = 1, b = 2;", "go();"].join("\n");
    expect(merge3(b, b.replace("a = 1", "a = 10"), b.replace("b = 2", "b = 20"))).toBe(b.replace("a = 1", "a = 10").replace("b = 2", "b = 20"));
  });
  it("merges a line edit with a same-line edit next to an inserted line", () => {
    const b = ["x = 1;", "y = 2;"].join("\n");
    const mine = ["x = 1; // one", "y = 2;"].join("\n");
    const theirs = ["x = 100;", "y = 2;", "z = 3;"].join("\n");
    expect(merge3(b, mine, theirs)).toBe(["x = 100; // one", "y = 2;", "z = 3;"].join("\n"));
  });
});
