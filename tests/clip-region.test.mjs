import assert from 'node:assert/strict';
import test from 'node:test';
import { moveRegion, REGION_MIN, resizeRegion } from '../packages/core/clip-region.mjs';

const region = { x: 0.2, y: 0.3, w: 0.4, h: 0.2 }, close = (left, right) => assert.ok(Math.abs(left - right) < 1e-9, `${left} is not ${right}`);
test('a laid picture stays inside the frame while it is moved', () => {
  assert.deepEqual(moveRegion(region, -1, 1).region, { ...region, x: 0, y: 0.8 });
});
test('its edges stick to the edges and margins of the frame, its middle to the middle', () => {
  const near = moveRegion(region, 0.105, 0, { reachX: 0.01, reachY: 0.01 }); close(near.region.x, 0.3); assert.equal(near.lines.x, 0.5);
  const edge = moveRegion(region, -0.165, 0, { reachX: 0.01 }); close(edge.region.x, 0.03); assert.equal(edge.lines.x, 0.03);
  const side = moveRegion(region, -0.095, 0, { reachX: 0.01 }); close(side.region.x, 0.105); assert.equal(side.lines.x, null);
});
test('a corner keeps the shape and the opposite corner in place', () => {
  const wide = resizeRegion(region, 'se', 0.2, 0); close(wide.w, 0.6); close(wide.h, 0.3); close(wide.x, 0.2); close(wide.y, 0.3);
  const small = resizeRegion(region, 'nw', 0.2, 0); close(small.w, 0.2); close(small.x + small.w, 0.6); close(small.y + small.h, 0.5);
});
test('it never leaves the frame and never gets smaller than the saved minimum', () => {
  const large = resizeRegion(region, 'se', 5, 5); assert.ok(large.x + large.w <= 1 + 1e-9 && large.y + large.h <= 1 + 1e-9); close(large.w / large.h, 2);
  const tiny = resizeRegion(region, 'se', -5, -5); assert.ok(tiny.w >= REGION_MIN - 1e-9 && tiny.h >= REGION_MIN - 1e-9); close(tiny.w / tiny.h, 2);
});
