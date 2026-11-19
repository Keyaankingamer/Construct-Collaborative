// Layout ↔ screen mapping for the layout view overlay (cursors, selection boxes, ✕ markers).

/** A mouse sample: screen point (CSS px) and Construct's "Mouse: (x, y)" readout at that moment. */
export type Sample = { cx: number; cy: number; lx: number; ly: number; zoom?: number };

/**
 * Layout ↔ screen mapping from mouse samples (screen point + Construct's "Mouse: (x, y)" readout).
 * Screen px per layout unit is exactly the zoom shown in the status bar (verified r506.4 at 75 %
 * and 100 % with 125 % Windows scaling), so the zoom is used when known. The readout lags the
 * pointer a little, so the offset is the median over recent samples. Samples from another zoom
 * level are dropped.
 */
export function solveMap(prev: Sample[], s: Sample, zoom: number): { samples: Sample[]; s: number; ox: number; oy: number } {
  const known = Number.isFinite(zoom) && zoom > 0;
  const samples = [...prev.filter((o) => !known || o.zoom === zoom), { ...s, zoom: known ? zoom : undefined }].slice(-7);
  let scale = known ? zoom : 1;
  if (!known) {
    // no zoom readout: estimate from the two samples furthest apart horizontally
    const far = samples.reduce((a, b) => (Math.abs(b.lx - s.lx) > Math.abs(a.lx - s.lx) ? b : a), samples[0]);
    const dlx = s.lx - far.lx;
    if (Math.abs(dlx) > 8 && (s.cx - far.cx) / dlx > 0) scale = (s.cx - far.cx) / dlx;
  }
  const median = (xs: number[]) => {
    const v = [...xs].sort((a, b) => a - b);
    return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  };
  return { samples, s: scale, ox: median(samples.map((o) => o.cx - o.lx * scale)), oy: median(samples.map((o) => o.cy - o.ly * scale)) };
}

/**
 * Exact mapping (verified r506.4): the layout view is a native scroll container whose content is
 * (layout size + 2 × margin) × zoom, so a layout point is on screen at
 *   container edge + (margin + layout coordinate) × zoom − scroll.
 * The margin is a fixed layout property; one mouse sample measures it (median of a few, rounded).
 */
export function marginFromSample(screen: number, containerEdge: number, scroll: number, zoom: number, layoutCoord: number): number {
  return (screen - containerEdge + scroll) / zoom - layoutCoord;
}

export function medianRounded(xs: number[]): number {
  const v = [...xs].sort((a, b) => a - b);
  const m = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  return Math.round(m);
}

export function layoutToScreen(layoutCoord: number, margin: number, zoom: number, containerEdge: number, scroll: number): number {
  return containerEdge + (margin + layoutCoord) * zoom - scroll;
}

/**
 * Construct's editor perspective (Projection: Perspective, the default; measured r506.4 at 100 % and
 * 50 % zoom): an object whose total Z elevation (its own + its layer's) is z is drawn magnified about
 * the layout's vanishing point by d / (d − z), where d = (view height in layout units) / 2 / tan(fov / 2)
 * and fov is the project's "Field of view" (45° by default, which the measurements used). Returns null
 * when the object is at or behind the camera.
 */
export function perspectiveScale(viewHeightCss: number, zoom: number, z: number, fov = Math.PI / 4): number | null {
  if (!z) return 1;
  const d = viewHeightCss / zoom / 2 / Math.tan(fov / 2);
  return d - z > 1e-6 ? d / (d - z) : null;
}

/** A flat (Z = 0) screen point moved to where Construct draws it at scale `k` about (cx, cy). */
export function projectPoint(x: number, y: number, cx: number, cy: number, k: number): { x: number; y: number } {
  return { x: cx + (x - cx) * k, y: cy + (y - cy) * k };
}

/** Points on one axis: [layout coordinate (status bar), screen − container edge + scroll]. */
export type AxisSample = [number, number];

/**
 * Zoom and margins from mouse samples taken at one shown zoom. The status bar rounds the zoom to a
 * whole percent ("Zoom: 75%" was 0.7463 live, r506.4), which put boxes several px off across a big
 * layout. On each axis screen = (margin + layout) × zoom, so the zoom is the least-squares slope over
 * both axes (kept within the shown value's rounding) once the samples span enough; the margins are
 * then the rounded median (they're whole layout units, e.g. 1000).
 */
export function fitView(xs: AxisSample[], ys: AxisSample[], shown: number): { zoom: number; mx: number; my: number } | null {
  if (!xs.length || !ys.length || !(shown > 0)) return null;
  // Robust slope: the median of the slopes between sample pairs at least 50 layout units apart on
  // either axis. The readout lags the pointer a frame, so a sample can pair a new position with an
  // old reading; a least-squares fit was pulled to the clamp by one such outlier (live test).
  const slopes: number[] = [];
  for (const s of [xs, ys])
    for (let i = 0; i < s.length; i++)
      for (let j = i + 1; j < s.length; j++) {
        const dl = s[j][0] - s[i][0];
        if (Math.abs(dl) >= 50) slopes.push((s[j][1] - s[i][1]) / dl);
      }
  let zoom = shown;
  if (slopes.length) {
    const v = slopes.sort((a, b) => a - b);
    const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
    zoom = Math.min(shown + 0.005, Math.max(shown - 0.005, med));
  }
  return { zoom, mx: medianRounded(xs.map(([l, X]) => X / zoom - l)), my: medianRounded(ys.map(([l, Y]) => Y / zoom - l)) };
}
