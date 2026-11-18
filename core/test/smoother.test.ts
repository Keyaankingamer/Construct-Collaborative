import { describe, expect, it } from "vitest";
import { Smoother } from "../src/dom.js";

describe("Smoother", () => {
  it("starts at the first position and eases toward later ones", () => {
    const s = new Smoother(50, 600);
    expect(s.step("a", 0, 0, 0)).toEqual({ x: 0, y: 0 });
    const p = s.step("a", 100, 0, 16);
    expect(p.x).toBeGreaterThan(0);
    expect(p.x).toBeLessThan(100);
    let q = p;
    for (let t = 32; t < 400; t += 16) q = s.step("a", 100, 0, t);
    expect(q.x).toBeCloseTo(100, 1);
  });

  it("snaps on big jumps and after a pause", () => {
    const s = new Smoother(50, 600);
    s.step("a", 0, 0, 0);
    expect(s.step("a", 1000, 0, 16)).toEqual({ x: 1000, y: 0 });
    expect(s.step("a", 1100, 0, 2000)).toEqual({ x: 1100, y: 0 });
  });
});
