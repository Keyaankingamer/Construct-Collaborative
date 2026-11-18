// Live selection boxes ("marquee"): Construct draws the rubber-band box inside the layout canvas,
// so we can't read it. We infer it from the local mouse instead: a left-button drag that starts on
// empty layout space (not on an object or a resize handle) is a box selection. The box corners are
// shared in layout coordinates (presence.marquee) and drawn by others in the selector's colour.

/** Is (x, y) inside the quad [tlx,tly,trx,try,brx,bry,blx,bly], grown by `margin` (layout units)? */
export function pointInQuad(q: number[], x: number, y: number, margin = 0): boolean {
  if (q.length < 8) return false;
  // Work in the quad's own axes (handles rotated instances).
  const [ax, ay, bx, by, , , dx, dy] = q;
  const ux = bx - ax, uy = by - ay, vx = dx - ax, vy = dy - ay;
  const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
  if (!lu || !lv) return Math.hypot(x - ax, y - ay) <= margin;
  const px = x - ax, py = y - ay;
  const u = (px * ux + py * uy) / lu; // distance along the top edge
  const v = (px * vx + py * vy) / lv; // distance along the left edge
  return u >= -margin && u <= lu + margin && v >= -margin && v <= lv + margin;
}

/** Normalised box from two corners (any drag direction). */
export function marqueeRect(x1: number, y1: number, x2: number, y2: number) {
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

/** A drag only counts as a box once it has moved a few screen pixels (a click isn't a box). */
export function isDrag(cx0: number, cy0: number, cx: number, cy: number, threshold = 4): boolean {
  return Math.hypot(cx - cx0, cy - cy0) >= threshold;
}
