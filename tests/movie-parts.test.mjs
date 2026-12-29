import test from 'node:test';
import assert from 'node:assert/strict';
import { PART_FRAMES, movieParts, withinPart } from '../apps/worker/movie-parts.mjs';
import { compileTimeline } from '../apps/worker/engine.mjs';
import { buildSequence } from '../packages/core/clip-sequence.mjs';
import { shownSourceFrame } from '../packages/core/live-version.mjs';

const op = (type, ranges, params = {}) => ({ type, params, sourceRanges: ranges.map(([frameIn, frameOut]) => ({ frameIn, frameOut })) });
const plan = (frames, ops, inserts = []) => { const map = compileTimeline(frames, ops), sequence = buildSequence(map.at(-1).outputOut, inserts); return { map, sequence, parts: movieParts(map, sequence) }; };
/** Which picture of the original each frame of a part shows, by the rule the encoder's filters follow. */
const pictures = part => part.scenes.flatMap(scene => Array.from({ length: scene.frames }, (_, step) => {
  if (scene.speed === 1) return scene.from + step;
  let shown = scene.from;
  for (let frame = scene.from; frame < scene.to; frame++) if (Math.max(0, Math.trunc((frame - scene.origin) / scene.speed) - scene.step) <= step) shown = frame;
  return shown;
}));

test('parts follow each other without a gap and show exactly the pictures of the version', () => {
  for (const [ops, inserts] of [
    [[], []],
    [[op('cut', [[100, 160], [500, 501], [700, 1200]])], [{ id: 'a', at: 0, length: 40 }, { id: 'b', at: 333, length: 700 }]],
    [[op('speed', [[200, 500]], { factor: 1.7 }), op('speed', [[600, 900]], { factor: 0.35 }), op('cut', [[380, 390]])], [{ id: 'a', at: 250, length: 10 }]],
    [[op('speed', [[0, 1500]], { factor: 4 }), op('trim', [[3, 1411]])], []],
  ]) {
    const { map, sequence, parts } = plan(1500, ops, inserts);
    let position = 0; for (const part of parts) { assert.equal(part.start, position); assert.ok(part.frames > 0 && part.frames <= PART_FRAMES); position += part.frames; }
    assert.equal(position, sequence.frames);
    const shown = parts.filter(part => !part.gap).flatMap(pictures); assert.deepEqual(shown, Array.from({ length: sequence.baseFrames }, (_, frame) => shownSourceFrame(map, frame)));
    assert.equal(parts.filter(part => part.gap).reduce((sum, part) => sum + part.frames, 0), sequence.frames - sequence.baseFrames);
    for (const part of parts) { assert.equal(part.scenes.reduce((sum, scene) => sum + scene.frames, 0), part.gap ? 0 : part.frames); assert.ok(new Set(pictures(part).map(frame => Math.floor(frame / PART_FRAMES))).size <= 1, 'a part reads one stretch of the original'); }
  }
});

test('an edit only changes the parts it touches', () => {
  const content = ops => plan(3000, ops).parts.map(part => JSON.stringify(part.scenes)), before = content([op('cut', [[1000, 1040]])]);
  const added = content([op('cut', [[1000, 1040], [1700, 1730]])]).filter(part => !before.includes(part)); assert.equal(added.length, 1);
  const wider = content([op('cut', [[990, 1040]])]).filter(part => !before.includes(part)); assert.equal(wider.length, 1);
  assert.equal(before.length, 13);
});

test('what lies over a part is counted from its own start', () => {
  assert.deepEqual(withinPart({ frameIn: 100, frameOut: 300 }, 240, 240), { frameIn: 0, frameOut: 60 }); assert.deepEqual(withinPart({ frameIn: 300, frameOut: 900 }, 240, 240), { frameIn: 60, frameOut: 240 });
  assert.equal(withinPart({ frameIn: 0, frameOut: 240 }, 240, 240), null); assert.equal(withinPart({ frameIn: 480, frameOut: 490 }, 240, 240), null);
});

test('ten minutes of talk with every pause cut out still compile', () => {
  const pauses = count => [op('cut', Array.from({ length: count }, (_, index) => [index * 50 + 20, index * 50 + 40]))];
  assert.equal(compileTimeline(18_000, pauses(299)).length, 300); assert.throws(() => compileTimeline(18_000, pauses(300)), /최대 300개/);
});
