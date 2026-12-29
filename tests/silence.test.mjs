import test from 'node:test';
import assert from 'node:assert/strict';
import { findPauses, fullLevel, quietLevel, SILENT, soundBars, soundHeight, versionLevels } from '../packages/core/silence.mjs';
import { restoreJoint } from '../packages/core/edit-timeline.mjs';
import { sceneChanges, timelineJoints } from '../packages/core/live-version.mjs';
import { planBrief } from '../packages/core/plan-brief.mjs';

const segment = (sourceIn, sourceOut, outputIn, speed = 1, volume = 1) => ({ sourceIn, sourceOut, outputIn, outputOut: outputIn + Math.max(1, Math.floor((sourceOut - sourceIn) / speed)), speed, volume });
/** Talk as [level, frames] stretches, with the small ups and downs of a real recording. */
const talk = (...parts) => parts.flatMap(([level, frames]) => Array.from({ length: frames }, (_, index) => level + (index * 7) % 5 - 2));
const spans = ranges => ranges.map(range => [range.frameIn, range.frameOut]);

test('pauses are found between the words, with room for the last syllable and before the next word', () => {
  for (const [voice, room] of [[-20, -62], [-14, -45], [-34, -70], [-18, -37]]) {
    const levels = talk([room, 30], [voice, 90], [room, 40], [voice, 60], [room, 12], [voice, 60], [room, 45]);
    assert.deepEqual(spans(findPauses(levels)), [[0, 27], [124, 157], [296, 337]], `voice ${voice}, room ${room}`);
    assert.deepEqual(spans(findPauses(levels, { minFrames: 12 })), [[0, 27], [124, 157], [224, 229], [296, 337]]);
    assert.deepEqual(spans(findPauses(levels, { minFrames: 42 })), [[296, 337]]);
  }
});

test('a click does not end a pause, a word does', () => {
  const levels = talk([-20, 60], [-60, 20], [-22, 2], [-60, 20], [-20, 60], [-60, 20], [-22, 5], [-60, 20], [-20, 60]);
  assert.deepEqual(spans(findPauses(levels)), [[64, 99]]);
});

test('steady sound has no pauses, and a video nobody can hear has nothing to look for', () => {
  const music = Array.from({ length: 900 }, (_, index) => -14 + Math.round(4 * Math.sin(index / 9)));
  assert.deepEqual(findPauses(music), []); assert.deepEqual(spans(findPauses([...music, ...Array(60).fill(SILENT)])), [[904, 960]]);
  assert.equal(quietLevel(Array(300).fill(SILENT)), null); assert.deepEqual(findPauses(Array(300).fill(-70)), []); assert.equal(quietLevel([]), null); assert.deepEqual(findPauses([]), []);
  // Noise close to the voice is left alone until a person moves the level.
  const noisy = talk([-20, 90], [-30, 40], [-20, 90]); assert.deepEqual(findPauses(noisy), []); assert.equal(findPauses(noisy, { quiet: -26 }).length, 1);
});

test('levels follow the edits: cut scenes are gone, fast ones keep their loudest frame, changed volume is only drawn', () => {
  const levels = Array.from({ length: 100 }, (_, index) => -index), map = [segment(0, 10, 0), segment(20, 40, 10, 2), segment(50, 60, 20, 0.5, 0.5), segment(60, 70, 40, 1, 0)];
  const found = versionLevels(map, levels);
  assert.equal(found.length, 50); assert.deepEqual(found.slice(8, 12), [-8, -9, -20, -22]); assert.deepEqual(found.slice(20, 24), [-50, -50, -51, -51]); assert.equal(found[40], -60);
  const heard = versionLevels(map, levels, { heard: true }); assert.equal(heard[9], -9); assert.ok(Math.abs(heard[20] - -56.02) < 0.01); assert.equal(heard[40], SILENT);
  assert.equal(versionLevels([segment(0, 3, 0, 1, 2)], [-3, -20, -90], { heard: true })[0], 0, 'never louder than a file can be');
});

test('the sound is drawn to the scale of the recording', () => {
  const quiet = [...Array(99).fill(-40), -3], levels = [-20, -44, -68, -90, -20, -20];
  assert.equal(fullLevel(Array(500).fill(-28)), -28); assert.equal(fullLevel(Array(500).fill(-80)), -36, 'room noise is not blown up'); assert.equal(fullLevel([...quiet, ...quiet.slice(0, 60)]), -36, 'nor does one bang set the scale');
  assert.deepEqual(soundBars(levels, 0, 6, 100), [1, 0.5, 0, 0, 1, 1]); assert.deepEqual(soundBars(levels, 0, 6, 3), [1, 0, 1]); assert.deepEqual(soundBars(levels, 1, 3, 1), [0.5]); assert.deepEqual(soundBars(levels, 2, 2, 5), []);
  assert.equal(soundHeight(-44, -20), 0.5); assert.equal(soundHeight(0, -20), 1);
});

test('one place of an edit that took out several comes back by itself', () => {
  const cut = { type: 'cut', sourceRanges: [{ frameIn: 0, frameOut: 27 }, { frameIn: 100, frameOut: 140 }, { frameIn: 200, frameOut: 240 }] };
  const map = [segment(27, 100, 0), segment(140, 200, 73), segment(240, 300, 133)], joints = timelineJoints(map, 300);
  assert.deepEqual(spans(restoreJoint(joints[1], cut, 300)), [[0, 27], [200, 240]]); assert.deepEqual(spans(restoreJoint(joints[0], cut, 300)), [[100, 140], [200, 240]]);
  assert.deepEqual(restoreJoint(joints[0], { type: 'cut', sourceRanges: [{ frameIn: 0, frameOut: 27 }] }, 300), []);
  // Kept scenes grow together where the gap between them closes.
  const keep = { type: 'trim', sourceRanges: [{ frameIn: 27, frameOut: 100 }, { frameIn: 140, frameOut: 200 }, { frameIn: 240, frameOut: 300 }] };
  assert.deepEqual(spans(restoreJoint(joints[1], keep, 300)), [[27, 200], [240, 300]]);
  assert.deepEqual(restoreJoint({ at: 0, sourceIn: 0, sourceOut: 27 }, { type: 'trim', sourceRanges: [{ frameIn: 27, frameOut: 300 }] }, 300), [], 'nothing is left of it');
});

test('the text for an AI says where the talk pauses and the picture changes, in the time of that version', () => {
  const levels = talk([-20, 100], [-60, 40], [-20, 60], [-60, 40], [-20, 60]), map = [segment(50, 300, 0)], version = { id: 'd1', number: 2, draftId: 'd', label: '시안 1', timelineMap: map, durationFrames: 250 };
  const state = { project: { name: '데모' }, versions: [version], comments: [], attachments: [] }, scan = { durationFrames: 300, levels, cuts: [30, 110, 180] };
  assert.deepEqual(sceneChanges(map, scan.cuts, 300), [60, 130]);
  const brief = planBrief(state, version, { scan }); assert.deepEqual([brief.pauses, brief.changes], [2, 2]);
  assert.match(brief.text, /## 말이 멈춘 곳 2곳\n소리 크기로 계산한 값입니다\.[^\n]*\n0:01\.80–0:02\.90, 0:05\.13–0:06\.23\n/); assert.match(brief.text, /## 장면이 바뀌는 곳 2곳\n화면 변화로 추정한 값입니다\.\n0:02\.00, 0:04\.33$/);
  const plain = planBrief(state, version, { scan: { durationFrames: 300, levels: null, cuts: null } }); assert.deepEqual([plain.pauses, plain.changes], [0, 0]); assert.equal(plain.text, planBrief(state, version).text);
  // A long talk names its longest pauses only.
  const long = talk(...Array.from({ length: 200 }, (_, index) => [[-20, 60], [-60, 25 + index % 7]]).flat()), whole = { ...version, timelineMap: [segment(0, long.length, 0)], durationFrames: long.length };
  assert.equal(planBrief(state, whole, { scan: { durationFrames: long.length, levels: long, cuts: [] } }).pauses, 150);
});
