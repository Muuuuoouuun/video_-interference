import assert from 'node:assert/strict';
import test from 'node:test';
import { createTransport, dueSounds, planSound, playsDecoded, soundIsOff, SOUND_MAX_FRAMES } from '../packages/core/sound-schedule.mjs';

const clip = (frameIn, frames = 9, more = {}) => ({ id: `c${frameIn}`, mediaId: 'm', kind: 'audio', mediaFrames: frames, frameIn, frameOut: frameIn + frames, trimIn: 0, volume: 1, fadeIn: 0, fadeOut: 0, ...more });
/** A video that runs: its place is reported in steps of 10 ms, and the first readings are too far ahead. */
function run(transport, { from = 0, begins = 100, readings = 200, rate = 1, lag = [0.07, 0.05, 0.03, 0.01] } = {}) {
  transport.reset(); transport.read(from, begins, rate);
  for (let index = 0; index < readings; index++) { const passed = (index + 1) / 60; transport.read(from + Math.floor((passed + (lag[index] ?? 0)) * rate * 100) / 100, begins + passed, rate); }
  return begins - from / rate;
}

test('the clock settles close to where the video is heard, in spite of its steps', () => {
  const transport = createTransport(), truth = run(transport);
  assert.ok(transport.steady);
  assert.ok(Math.abs(transport.mixerAt(3) - truth - 3) < 0.008);
});
test('the first guess after play() is learned from the starts before', () => {
  const transport = createTransport();
  for (let start = 0; start < 6; start++) run(transport, { begins: 10 * (start + 1) });
  transport.reset(); transport.read(0, 100);
  transport.read(1 / 60 + 0.07, 100 + 1 / 60);
  assert.ok(transport.known && !transport.steady);
  assert.ok(Math.abs(transport.mixerAt(0) - 100) < 0.012);
});
test('a jump starts the clock again, a single reading that scatters does not', () => {
  const transport = createTransport(); run(transport);
  const before = transport.mixerAt(0); transport.read(200 / 60 + 1 / 60 + 0.012, 100 + 201 / 60);
  assert.ok(Math.abs(transport.mixerAt(0) - before) < 0.001);
  for (let index = 0; index < 5; index++) transport.read(20 + index / 60, 104 + index / 60);
  assert.ok(Math.abs(transport.mixerAt(20) - 104) < 0.001);
});
test('a sound that is due later starts at its moment, from its first sample', () => {
  const transport = createTransport(), truth = run(transport), plan = planSound(clip(150), { transport, mixer: 103, from: 0 });
  assert.equal(plan.offset, 0); assert.ok(Math.abs(plan.when - truth - 5) < 0.008); assert.ok(Math.abs(plan.length - 0.3) < 1e-9);
});
test('playback that begins on a sound plays all of it, playback that begins inside goes on from there', () => {
  const transport = createTransport(), truth = run(transport, { from: 2 });
  const whole = planSound(clip(60), { transport, mixer: truth + 2.06, from: 2 }), inside = planSound(clip(45, 30), { transport, mixer: truth + 2, from: 2 });
  assert.equal(whole.offset, 0); assert.equal(whole.when, truth + 2.06);
  assert.ok(Math.abs(inside.offset - 0.5) < 0.01); assert.equal(planSound(clip(30, 9), { transport, mixer: truth + 2, from: 2 }), null);
});
test('fades are the straight lines of the exporter', () => {
  const transport = createTransport(); run(transport);
  const { when, levels } = planSound(clip(150, 60, { fadeIn: 15, fadeOut: 30 }), { transport, mixer: 100, from: 0 });
  assert.deepEqual(levels.map(point => [Math.round((point.at - when) * 30), point.level]), [[0, 0], [15, 1], [30, 1], [60, 0]]);
});
test('only sounds that are heard or due soon are handed over, none behind the end of a loop', () => {
  const clips = [clip(0), clip(30), clip(60), clip(75), clip(300)];
  assert.deepEqual(dueSounds(clips, { seconds: 1, rate: 1 }).map(item => item.frameIn), [30, 60]);
  assert.deepEqual(dueSounds(clips, { seconds: 1, rate: 1, until: 2 }).map(item => item.frameIn), [30]);
  assert.deepEqual(dueSounds(clips, { seconds: 1, rate: 2 }).map(item => item.frameIn), [30, 60, 75]);
});
test('a waiting sound follows the clock, one that is heard is left alone unless playback jumped', () => {
  const transport = createTransport(); run(transport);
  const due = transport.mixerAt(5) + 0.02;
  assert.equal(soundIsOff(clip(150), { due, when: due }, transport, 104), true);
  assert.equal(soundIsOff(clip(150), { due, when: due }, transport, 106), false);
  assert.equal(soundIsOff(clip(150), { due: due + 0.2, when: due }, transport, 106), true);
});
test('long files stay in a media element', () => {
  assert.equal(playsDecoded(clip(0, 21)), true); assert.equal(playsDecoded(clip(0, 21, { mediaFrames: SOUND_MAX_FRAMES + 1 })), false); assert.equal(playsDecoded(clip(0, 21, { kind: 'video' })), false);
});
