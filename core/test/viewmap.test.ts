import { describe, expect, it } from "vitest";
import { fitView, layoutToScreen, marginFromSample, medianRounded, perspectiveScale, projectPoint, solveMap } from "../src/features/viewmap.js";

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

describe("scroll-container mapping", () => {
  // Real readings (r506.4): container left 324, scrollLeft 732, zoom 100 %, mouse at screen x 1000
  // read layout x 408 → margin 1000; the layout's margins property was 1000.
  it("measures the margin from one sample and maps exactly", () => {
    const m = marginFromSample(1000, 324, 732, 1, 408);
    expect(m).toBe(1000);
    expect(layoutToScreen(408, m, 1, 324, 732)).toBe(1000);
    // after scrolling 100 px right, the same point moves 100 px left
    expect(layoutToScreen(408, m, 1, 324, 832)).toBe(900);
  });
  it("works at other zoom levels", () => {
    const m = marginFromSample(929.5, 324, 120, 0.75, 308);
    expect(layoutToScreen(308, medianRounded([m, m + 0.4, m - 0.3]), 0.75, 324, 120)).toBeCloseTo(929.5, 0);
  });
  it("median ignores a lagged reading", () => {
    expect(medianRounded([1000, 1000.4, 1087, 999.8])).toBe(1000);
  });
});

describe("perspective (Z elevation)", () => {
  // Measured live (r506.4): 1034 px tall view, text on a layer at Z elevation 200 (100 % zoom) and
  // 800 (50 % zoom) was drawn 1.192× and 1.479× larger, centred on the view.
  it("matches Construct's drawing", () => {
    expect(perspectiveScale(1034, 1, 200)).toBeCloseTo(1.19, 2);
    expect(perspectiveScale(1034, 0.5, 800)).toBeCloseTo(1.472, 2);
    expect(perspectiveScale(1034, 1, 0)).toBe(1);
    expect(perspectiveScale(1034, 1, 5000)).toBeNull(); // behind the camera
  });
  it("magnifies about the view centre", () => {
    expect(projectPoint(920.8, 254.6, 1019, 550.6, 1.479)).toEqual({ x: expect.closeTo(873.8, 0), y: expect.closeTo(112.8, 0) });
    expect(projectPoint(1019, 550.6, 1019, 550.6, 2)).toEqual({ x: 1019, y: 550.6 });
  });
});

describe("fitView", () => {
  // Live (r506.4): "Zoom: 75%" shown, real zoom 0.7463, layout margins 1000 × 1000.
  const real = 0.7463;
  const pts = [[0, 79], [268, 213], [536, 347], [804, 146], [134, 548], [670, 615]];
  const xs = pts.map(([x]) => [x, (1000 + x) * real] as [number, number]);
  const ys = pts.map(([, y]) => [y, (1000 + y) * real] as [number, number]);
  it("measures the real zoom behind a rounded readout", () => {
    const f = fitView(xs, ys, 0.75)!;
    expect(f.zoom).toBeCloseTo(real, 4);
    expect([f.mx, f.my]).toEqual([1000, 1000]);
  });
  it("uses the shown zoom until the samples span enough", () => {
    expect(fitView(xs.slice(0, 1), ys.slice(0, 1), 0.75)!.zoom).toBe(0.75);
  });
  it("ignores a sample paired with a stale readout", () => {
    const bad: [number, number][] = [...xs.slice(0, 5), [804, (1000 + 268) * real]]; // new position, old reading
    const f = fitView(bad, ys, 0.75)!;
    expect(f.zoom).toBeCloseTo(real, 3);
    expect([f.mx, f.my]).toEqual([1000, 1000]);
  });
  it("stays within the readout's rounding", () => {
    const far = pts.map(([x]) => [x, (1000 + x) * 0.7] as [number, number]);
    expect(fitView(far, far, 0.75)!.zoom).toBe(0.745);
  });
});
