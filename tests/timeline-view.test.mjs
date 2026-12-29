import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSequence } from '../packages/core/clip-sequence.mjs';
import { FRAME_PIXELS, clampView, followPosition, maxZoom, rulerTicks, showRange, stepZoom, tickFrames, zoomAt } from '../packages/core/timeline-view.mjs';

const size = { frames: 3600, width: 1000 }, near = (actual, expected, slack = 1e-6) => assert.ok(Math.abs(actual - expected) <= slack, `${actual} is not ${expected}`);
const xOf = (position, view, { frames, width } = size) => position / frames * width * view.zoom - view.scroll;

test('zooming keeps what is under the pointer where it is', () => {
  let view = { zoom: 1, scroll: 0 };
  for (const [zoom, x] of [[2, 300], [7.5, 640], [3, 20], [40, 999], [5, 500]]) {
    const position = (view.scroll + x) / (size.width * view.zoom) * size.frames, next = zoomAt(view, zoom, x, size);
    // At the ends of the timeline there is nothing to scroll to, so only a view inside them is exact.
    if (next.scroll > 0 && next.scroll < size.width * (next.zoom - 1)) near(xOf(position, next), x, 1e-6);
    assert.ok(next.scroll >= 0 && next.scroll <= size.width * (next.zoom - 1) + 1e-9); view = next;
  }
  assert.deepEqual(zoomAt({ zoom: 6, scroll: 2500 }, 0.2, 400, size), { zoom: 1, scroll: 0 });
});

test('steps go from the whole video to single frames and back', () => {
  let view = { zoom: 1, scroll: 0 }, steps = 0;
  while (view.zoom < maxZoom(size.frames, size.width) && steps < 40) { view = stepZoom(view, 1, 1800, size); steps++; }
  near(size.width * view.zoom / size.frames, FRAME_PIXELS); near(xOf(1800, view), 500, 1); assert.ok(steps <= 9, `${steps} steps`);
  while (view.zoom > 1 && steps < 80) { view = stepZoom(view, -1, 1800, size); steps++; }
  assert.deepEqual(view, { zoom: 1, scroll: 0 });
  // A playhead outside the window does not pull the view away.
  const away = stepZoom({ zoom: 4, scroll: 3000 }, 1, 0, size); near((3000 + 500) / 4, (away.scroll + 500) / away.zoom, 1e-6);
  assert.deepEqual(stepZoom({ zoom: 1, scroll: 0 }, 1, 2, { frames: 4, width: 1000 }), { zoom: 1, scroll: 0 });
});

test('a stretch is shown whole, with room beside it', () => {
  const view = showRange({ frameIn: 900, frameOut: 990 }, size), left = xOf(900, view), right = xOf(990, view);
  assert.ok(left > 60 && right < 940 && right - left > 700, `${left}–${right}`);
  assert.equal(showRange({ frameIn: 0, frameOut: 30 }, size).scroll, 0);
  assert.deepEqual(showRange({ frameIn: 0, frameOut: 3600 }, size), { zoom: 1, scroll: 0 });
});

test('the view follows the playhead: a page while playing, just enough after a jump', () => {
  const view = { zoom: 10, scroll: 2000 };
  assert.equal(followPosition(view, 900, size), 2000); assert.equal(followPosition({ zoom: 1, scroll: 0 }, 3599, size, { playing: true }), 0);
  const turned = followPosition(view, 1070, size, { playing: true }); near(xOf(1070, { zoom: 10, scroll: turned }), 80, 1e-6);
  const nudged = followPosition(view, 1075, size); near(xOf(1075, { zoom: 10, scroll: nudged }), 960, 1e-6);
  const jumped = followPosition(view, 3000, size); near(xOf(3000, { zoom: 10, scroll: jumped }), 500, 1e-6);
  assert.equal(followPosition(view, 3599, size), 9000);
  // Playing on right after a page was turned does not turn it again.
  assert.equal(followPosition({ zoom: 10, scroll: turned }, 1071, size, { playing: true }), turned);
});

test('a view stays valid when the window or the video changes', () => {
  assert.deepEqual(clampView({ zoom: 10, scroll: 9000 }, { frames: 3600, width: 500 }), { zoom: 10, scroll: 4500 });
  assert.deepEqual(clampView({ zoom: 50, scroll: 40000 }, { frames: 300, width: 1000 }), { zoom: 4.8, scroll: 3800 });
  assert.deepEqual(clampView({ zoom: NaN, scroll: NaN }, size), { zoom: 1, scroll: 0 });
});

test('ruler marks are round times, far enough apart and only where one looks', () => {
  const plain = buildSequence(3600);
  for (const zoom of [1, 2.3, 9, 57.6]) for (const share of [0, 0.4, 1]) {
    const view = { zoom, scroll: size.width * (zoom - 1) * share }, step = tickFrames(size, zoom), ticks = rulerTicks(plain, view, size.width);
    assert.ok(ticks.length >= 3 && ticks.length <= 18, `${ticks.length} at ${zoom}`);
    for (const [index, tick] of ticks.entries()) { assert.equal(tick.frame % step, 0); if (index) assert.ok(xOf(tick.position, view) - xOf(ticks[index - 1].position, view) >= 60); }
    assert.ok(ticks.some(tick => { const x = xOf(tick.position, view); return x >= 0 && x <= size.width; }));
  }
  assert.equal(tickFrames(size, 57.6), 5); assert.equal(tickFrames({ frames: 18000, width: 1000 }, 1), 1800);
});

test('ruler marks stand above their scenes when videos are inserted', () => {
  const sequence = buildSequence(3600, [{ id: 'a', at: 600, length: 900 }, { id: 'b', at: 3600, length: 300 }]), view = { zoom: 1, scroll: 0 };
  const ticks = rulerTicks(sequence, view, 1000);
  assert.ok(ticks.length > 4); for (const { frame, position } of ticks) assert.equal(position, frame < 600 ? frame : frame + 900);
  const inside = rulerTicks(sequence, { zoom: 20, scroll: 1000 / 4800 * 1000 * 20 }, 1000); assert.deepEqual(inside, []);
});
