import { describe, expect, it } from "vitest";
import { isDrag, marqueeRect, pointInQuad } from "../src/features/marquee.js";

describe("pointInQuad", () => {
  const box = [10, 10, 110, 10, 110, 60, 10, 60]; // 100×50 at (10,10)
  it("hits inside and misses outside an axis-aligned quad", () => {
    expect(pointInQuad(box, 50, 30)).toBe(true);
    expect(pointInQuad(box, 5, 30)).toBe(false);
    expect(pointInQuad(box, 50, 70)).toBe(false);
  });
  it("grows by the margin (resize handles sit on the edge)", () => {
    expect(pointInQuad(box, 6, 30, 5)).toBe(true);
    expect(pointInQuad(box, 113, 63, 5)).toBe(true);
    expect(pointInQuad(box, 120, 30, 5)).toBe(false);
  });
  it("handles rotated quads", () => {
    // 45°-rotated square around the origin-ish: corners (0,0) (10,10) (0,20) (-10,10)
    const r = [0, 0, 10, 10, 0, 20, -10, 10];
    expect(pointInQuad(r, 0, 10)).toBe(true);
    expect(pointInQuad(r, 9, 1)).toBe(false);
  });
});

describe("marqueeRect / isDrag", () => {
  it("normalises any drag direction", () => {
    expect(marqueeRect(50, 40, 10, 5)).toEqual({ left: 10, top: 5, width: 40, height: 35 });
  });
  it("ignores tiny movements", () => {
    expect(isDrag(0, 0, 2, 2)).toBe(false);
    expect(isDrag(0, 0, 4, 0)).toBe(true);
  });
});
