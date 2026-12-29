/** Moving and resizing a laid picture on the video itself. Everything is in shares of the frame, like the saved region. */
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
/** The smallest side `validateClip` accepts. */
export const REGION_MIN = 0.05;
/** Lines a dragged picture sticks to: the frame's edges, its middle, and the margin the named positions keep. */
const LINES = [0, 0.03, 0.5, 0.97, 1];

/** Moves the nearest of `edges` onto a line within `reach`. Answers how far to move and the line, if any. */
function snap(edges, reach) {
  let best = null;
  for (const edge of edges) for (const line of LINES) {
    const by = line - edge;
    // The middle only holds the middle of the picture, never one of its sides.
    if ((line === 0.5) !== (edge === edges[1])) continue;
    if (Math.abs(by) <= reach && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, line };
  }
  return best;
}

export function moveRegion(region, dx, dy, { reachX = 0, reachY = 0 } = {}) {
  let x = clamp(region.x + dx, 0, 1 - region.w), y = clamp(region.y + dy, 0, 1 - region.h);
  const across = snap([x, x + region.w / 2, x + region.w], reachX), down = snap([y, y + region.h / 2, y + region.h], reachY);
  if (across) x = clamp(x + across.by, 0, 1 - region.w);
  if (down) y = clamp(y + down.by, 0, 1 - region.h);
  return { region: { ...region, x, y }, lines: { x: across?.line ?? null, y: down?.line ?? null } };
}

/** Pulls one corner; the opposite one stays. The picture keeps its shape, so it is never squeezed or given bars. */
export function resizeRegion(region, corner, dx, dy) {
  const right = corner.includes('e'), low = corner.includes('s'), shape = region.h / region.w;
  const anchorX = right ? region.x : region.x + region.w, anchorY = low ? region.y : region.y + region.h;
  // The pointer decides by the direction it moved furthest in.
  const byWidth = (right ? dx : -dx) / region.w, byHeight = (low ? dy : -dy) / region.h, scale = 1 + (Math.abs(byWidth) > Math.abs(byHeight) ? byWidth : byHeight);
  const room = Math.min(right ? 1 - anchorX : anchorX, (low ? 1 - anchorY : anchorY) / shape), least = Math.max(REGION_MIN, REGION_MIN / shape);
  const w = clamp(region.w * scale, Math.min(least, room), room), h = w * shape;
  return { x: right ? anchorX : anchorX - w, y: low ? anchorY : anchorY - h, w, h };
}
