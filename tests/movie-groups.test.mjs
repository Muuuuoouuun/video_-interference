import assert from 'node:assert/strict';
import test from 'node:test';
import { compileTimeline } from '../apps/worker/engine.mjs';
import { GROUP_FRAMES, movieGroups } from '../apps/worker/movie-groups.mjs';
import { PART_FRAMES } from '../apps/worker/movie-parts.mjs';
import { buildSequence, toSequence } from '../packages/core/clip-sequence.mjs';
import { shownSourceFrame } from '../packages/core/live-version.mjs';
import { busyTime } from './busy-time.mjs';

const op = (type, ranges, params = {}) => ({ type, params, sourceRanges: ranges.map(([frameIn, frameOut]) => ({ frameIn, frameOut })) }), range = ([frameIn, frameOut]) => ({ frameIn, frameOut });
function plan(frames, ops, { inserts = [], graphics = [], clips = [] } = {}) {
  const map = compileTimeline(frames, ops), sequence = buildSequence(map.at(-1).outputOut, inserts);
  return { map, sequence, pieces: movieGroups(map, sequence, { sourceFrames: frames, graphics: graphics.map(range), clips: clips.map(range) }) };
}
const pictures = part => part.copy ? Array.from({ length: part.frames }, (_, step) => part.copy.from + step) : part.scenes.flatMap(scene => Array.from({ length: scene.frames }, (_, step) => {
  if (scene.speed === 1) return scene.from + step;
  let shown = scene.from; for (let frame = scene.from; frame < scene.to; frame++) if (Math.max(0, Math.trunc((frame - scene.origin) / scene.speed) - scene.step) <= step) shown = frame;
  return shown;
}));
const encoded = pieces => pieces.filter(piece => !piece.copy).reduce((sum, piece) => sum + piece.frames, 0);

test('everything is there once, in order, and shows the pictures of the version', () => {
  for (const [frames, ops, over] of [
    [1500, [], {}], [1507, [op('cut', [[100, 160], [500, 501], [700, 1200]])], { inserts: [{ id: 'a', at: 0, length: 40 }, { id: 'b', at: 333, length: 700 }], graphics: [[90, 130], [0, 3]], clips: [[60, 75], [1200, 1300]] }],
    [1500, [op('speed', [[200, 500]], { factor: 1.7 }), op('speed', [[600, 900]], { factor: 0.35 }), op('cut', [[380, 390]])], { inserts: [{ id: 'a', at: 250, length: 10 }] }], [1500, [op('speed', [[0, 1500]], { factor: 4 }), op('trim', [[3, 1411]])], {}],
  ]) {
    const { map, sequence, pieces } = plan(frames, ops, over); let position = 0;
    for (const piece of pieces) { assert.equal(piece.start, position); assert.ok(piece.frames > 0); if (!piece.copy) assert.ok(piece.frames <= PART_FRAMES); position += piece.frames; }
    assert.equal(position, sequence.frames);
    assert.deepEqual(pieces.filter(piece => !piece.gap).flatMap(pictures), Array.from({ length: sequence.baseFrames }, (_, frame) => shownSourceFrame(map, frame)));
  }
});

test('only whole groups with nothing over them are copied', () => {
  const graphics = [[100, 190], [702, 704]], clips = [[1003, 1090]], { sequence, pieces } = plan(3000, [op('cut', [[300, 401]])], { inserts: [{ id: 'a', at: 508, length: 77 }], graphics, clips });
  for (const { copy, start, frames } of pieces.filter(piece => piece.copy)) {
    assert.equal(copy.from % GROUP_FRAMES, 0); assert.ok(copy.to % GROUP_FRAMES === 0 || copy.to === 3000); assert.equal(copy.to - copy.from, frames);
    for (const [from, to] of clips) assert.ok(start + frames <= from || start >= to); for (const [from, to] of graphics) assert.ok(start + frames <= toSequence(sequence, from) || start >= toSequence(sequence, to - 1) + 1);
  }
});

test('an untouched video is one piece, and an edit costs only the groups it touches', () => {
  assert.deepEqual(plan(18_007, []).pieces, [{ start: 0, frames: 18_007, copy: { from: 0, to: 18_007 } }]);
  // A cut between groups costs nothing at all, one inside them at most what is left of two.
  assert.equal(encoded(plan(18_000, [op('cut', [[300, 450]])]).pieces), 0); assert.equal(encoded(plan(18_000, [op('cut', [[307, 452]])]).pieces), 7 + 13);
  assert.equal(encoded(plan(18_000, [], { graphics: [[100, 190]] }).pieces), 195 - 90); assert.equal(plan(18_000, [], { graphics: [[230, 260]] }).pieces.length, 3);
  const cuts = Array.from({ length: 200 }, (_, index) => [index * 80 + 21, index * 80 + 44]), { pieces } = plan(18_000, [op('cut', cuts)]); assert.ok(encoded(pieces) <= 200 * 28); assert.ok(pieces.filter(piece => !piece.copy).length <= 200);
});

test('what is read for a part never spans a long cut', () => {
  const { pieces } = plan(18_000, [op('cut', [[1007, 9011]])]), parts = pieces.filter(piece => !piece.copy); assert.deepEqual(parts.map(part => part.frames), [2, 4]);
  for (const factor of [0.25, 1.3, 4]) for (const part of plan(18_000, [op('speed', [[1000, 9000]], { factor })]).pieces) if (part.scenes) assert.ok(part.scenes.at(-1).to - part.scenes[0].from <= 2 * PART_FRAMES, `${factor}: ${part.scenes.at(-1).to - part.scenes[0].from}`);
});

test('under something that covers the whole video the parts keep to the grid of the original', () => {
  const whole = plan(3000, [], { graphics: [[0, 3000]] }).pieces; assert.equal(whole.length, 13); assert.ok(whole.every(piece => !piece.copy));
  const content = pieces => pieces.map(piece => JSON.stringify(piece.scenes)), moved = plan(3000, [op('cut', [[1000, 1040]])], { graphics: [[0, 2960]] }).pieces;
  assert.ok(content(moved).filter(part => !content(whole).includes(part)).length <= 2);
});

test('ten minutes with three hundred scenes are planned at once', () => {
  const spent = busyTime(() => plan(18_000, [op('cut', Array.from({ length: 299 }, (_, index) => [index * 50 + 20, index * 50 + 40]))], { graphics: Array.from({ length: 200 }, (_, index) => [index * 40, index * 40 + 30]) })); assert.ok(spent < 400, `${spent} ms`);
});
