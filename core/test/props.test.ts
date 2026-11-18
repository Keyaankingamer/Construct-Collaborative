import { describe, expect, it } from "vitest";
import { candidateIds, decodeValue, diffProps, discoverIds, encodeValue, readProps, writeProps } from "../src/features/props.js";

const color = (r: number, g: number, b: number, a: number) => ({ getR: () => r, getG: () => g, getB: () => b, getA: () => a });

function fakeInst(values: Record<string, unknown>) {
  return {
    values,
    GetPropertyValue(id: string) {
      if (!(id in values)) throw new Error("no such property");
      return values[id];
    },
    SetPropertyValue(id: string, v: unknown) {
      if (!(id in values)) throw new Error("no such property");
      values[id] = v;
    },
  };
}

describe("props helpers", () => {
  it("builds candidate ids from labels and skips transform labels", () => {
    expect(candidateIds("Initially visible")).toEqual(["initially-visible", "Initially visible"]);
    expect(candidateIds("score")).toEqual(["score"]);
    expect(candidateIds("Position")).toEqual([]);
    expect(candidateIds("UID")).toEqual([]);
  });

  it("encodes colours and rejects unsupported values", () => {
    expect(encodeValue(color(1, 0.5, 0, 1))).toEqual({ __color: [1, 0.5, 0, 1] });
    expect(encodeValue("x")).toBe("x");
    expect(encodeValue({ a: 1 })).toBeUndefined();
    expect(decodeValue({ __color: [1, 0, 0, 1] }, (r, g, b, a) => [r, g, b, a])).toEqual([1, 0, 0, 1]);
  });

  it("discovers ids, reads, diffs and writes", () => {
    const inst = fakeInst({ "initially-visible": true, score: 3 });
    const ids = discoverIds(inst, ["Initially visible", "score", "Position", "Missing thing"]);
    expect(ids).toEqual(["initially-visible", "score"]);
    const a = readProps(inst, ids);
    inst.values.score = 4;
    const b = readProps(inst, ids);
    expect(diffProps(a, b)).toEqual({ score: 4 });
    expect(diffProps(b, b)).toBeNull();
    const other = fakeInst({ "initially-visible": false, score: 0 });
    expect(writeProps(other, { score: 4, bogus: 1 })).toBe(1);
    expect(other.values.score).toBe(4);
  });
});
