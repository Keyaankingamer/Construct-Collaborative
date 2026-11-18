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
