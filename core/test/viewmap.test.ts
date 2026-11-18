import { describe, expect, it } from "vitest";
import { solveMap } from "../src/features/viewmap.js";

describe("solveMap", () => {
  // Real readings (r506.4): 75 % zoom, screen (1000,420) ↔ layout (402,240), (1200,600) ↔ (670,481)
  it("uses the zoom as screen px per layout unit", () => {
    const a = solveMap([], { cx: 1000, cy: 420, lx: 402, ly: 240 }, 0.75);
    const b = solveMap(a.samples, { cx: 1200, cy: 600, lx: 670, ly: 481 }, 0.75);
    expect(b.s).toBe(0.75);
    // layout (308, 89) lands where it should (≈ 929.5, 306.75), within a pixel or so
    expect(Math.abs(b.ox + 308 * b.s - 929.5)).toBeLessThan(2);
    expect(Math.abs(b.oy + 89 * b.s - 306.75)).toBeLessThan(2);
  });
  it("ignores one lagged reading (median offset)", () => {
    let m = solveMap([], { cx: 800, cy: 350, lx: 208, ly: 39 }, 1);
    m = solveMap(m.samples, { cx: 1000, cy: 500, lx: 408, ly: 189 }, 1);
    m = solveMap(m.samples, { cx: 1100, cy: 520, lx: 408, ly: 189 }, 1); // stale readout
    expect(m.ox).toBe(592);
    expect(m.oy).toBe(311);
  });
  it("drops samples from a different zoom level", () => {
    const a = solveMap([], { cx: 0, cy: 0, lx: 0, ly: 0 }, 1);
    const b = solveMap(a.samples, { cx: 100, cy: 100, lx: 200, ly: 200 }, 0.5);
    expect(b.samples).toHaveLength(1);
    expect(b.ox).toBe(0);
  });
  it("estimates the scale when there's no zoom readout", () => {
    const a = solveMap([], { cx: 100, cy: 100, lx: 0, ly: 0 }, NaN);
    const b = solveMap(a.samples, { cx: 300, cy: 100, lx: 100, ly: 0 }, NaN);
    expect(b.s).toBe(2);
  });
});
