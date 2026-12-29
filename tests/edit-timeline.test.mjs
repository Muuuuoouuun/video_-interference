import test from 'node:test';
import assert from 'node:assert/strict';
import { dragSpan, editBars, jointEdit, jointLimits, jointSide, layoutEditLanes, stretchBeside, trimJoint } from '../packages/core/edit-timeline.mjs';
import { followFrame, followRange, mapToOutput, timelineJoints, wholeTimeline } from '../packages/core/live-version.mjs';
import { dropNormal } from '../packages/core/drafts.mjs';

const range = (frameIn, frameOut) => ({ frameIn, frameOut }), edit = (key, type, ranges, sourceRanges = ranges) => ({ id: key, key, type, params: {}, ranges, at: 0, sourceRanges, by: 'user' });

test('bars that overlap get rows of their own, kind by kind', () => {
  const bars = editBars([edit('a', 'subtitle', [range(0, 90)]), edit('b', 'subtitle', [range(60, 120)]), edit('c', 'speed', [range(0, 30)]), edit('d', 'subtitle', [range(90, 100), range(130, 140)]), edit('e', 'cut', [])]);
  assert.deepEqual(layoutEditLanes(bars).map(lane => [lane.type, lane.bars.map(bar => bar.id)]), [['subtitle', ['a:0', 'd:0', 'd:1']], ['subtitle', ['b:0']], ['speed', ['c:0']]]);
  assert.deepEqual(bars.map(bar => bar.movable), [true, true, true, false, false]);
});

test('dragging keeps the length, stays inside and sticks to what is near', () => {
  const limits = { durationFrames: 300, points: [100], threshold: 5 };
  assert.deepEqual(dragSpan(range(50, 80), 'move', 48, limits), range(100, 130));
  assert.deepEqual(dragSpan(range(50, 80), 'move', 17, limits), range(70, 100));
  assert.deepEqual(dragSpan(range(50, 80), 'move', 900, limits), range(270, 300));
  assert.deepEqual(dragSpan(range(50, 80), 'start', 900, limits), range(77, 80));
  assert.deepEqual(dragSpan(range(50, 80), 'end', -900, limits), range(50, 53));
  assert.deepEqual(dragSpan(range(50, 80), 'end', 23, limits), range(50, 100));
});

test('a joint belongs to the cut that took most of the scene out, else to what was kept', () => {
  const cuts = [edit('small', 'cut', [], [range(100, 110)]), edit('large', 'cut', [], [range(105, 200)])];
  assert.equal(jointEdit({ at: 100, sourceIn: 100, sourceOut: 200 }, cuts).key, 'large');
  assert.equal(jointEdit({ at: 0, sourceIn: 0, sourceOut: 50 }, [...cuts, edit('keep', 'trim', [], [range(50, 400)])]).key, 'keep');
  assert.equal(jointEdit({ at: 0, sourceIn: 0, sourceOut: 50 }, cuts), undefined);
});

test('quick trims reach to the nearest place where the timeline is parted', () => {
  assert.deepEqual(stretchBeside(150, [100, 220], 400, 'before'), range(100, 150)); assert.deepEqual(stretchBeside(150, [100, 220], 400, 'after'), range(150, 220));
  assert.deepEqual(stretchBeside(100, [100], 400, 'before'), range(0, 100)); assert.deepEqual(stretchBeside(100, [100], 400, 'after'), range(100, 400));
  assert.equal(stretchBeside(0, [], 400, 'before'), null); assert.equal(stretchBeside(400, [], 400, 'after'), null);
});

test('a scene and a range are found again in another version', () => {
  const whole = { durationFrames: 1000, timelineMap: wholeTimeline(1000) };
  const cut = { durationFrames: 800, timelineMap: [{ sourceIn: 0, sourceOut: 100, outputIn: 0, outputOut: 100, speed: 1, volume: 1 }, { sourceIn: 300, sourceOut: 1000, outputIn: 100, outputOut: 800, speed: 1, volume: 1 }] };
  assert.equal(followFrame(whole, cut, 500), 300); assert.equal(followFrame(cut, whole, 300), 500);
  assert.equal(followFrame(whole, cut, 200), 100, 'a scene that was cut leads to the joint'); assert.equal(followFrame(whole, cut, 999), 799);
  assert.deepEqual(followRange(whole, cut, { in: 50, out: 400 }), { in: 50, out: 200 }); assert.equal(followRange(whole, cut, { in: 150, out: 250 }), null);
  assert.deepEqual(timelineJoints(cut.timelineMap, 1000), [{ at: 100, sourceIn: 100, sourceOut: 300 }]);
});

test('normal speed and level are kept only where they undo a part of another setting', () => {
  const op = (id, type, value, sourceRanges) => ({ id, type, params: type === 'speed' ? { factor: value } : { volume: value }, sourceRanges });
  const fast = op('fast', 'speed', 2, [range(0, 100)]), part = op('part', 'speed', 1, [range(40, 60)]), alone = op('alone', 'speed', 1, [range(200, 300)]), loud = op('loud', 'audio', 1, [range(0, 100)]);
  assert.deepEqual(dropNormal([fast, part, alone, loud]).map(item => item.id), ['fast', 'part']);
});

test('the sides of a joint give scenes back or take more out, at any speed', () => {
  // 0-100, then 300-500 at double speed, then 700-1000.
  const map = [{ sourceIn: 0, sourceOut: 100, outputIn: 0, outputOut: 100, speed: 1, volume: 1 }, { sourceIn: 300, sourceOut: 500, outputIn: 100, outputOut: 200, speed: 2, volume: 1 }, { sourceIn: 700, sourceOut: 1000, outputIn: 200, outputOut: 500, speed: 1, volume: 1 }];
  const version = { durationFrames: 500, timelineMap: map }, joints = timelineJoints(map, 1000), parts = joints.map(joint => joint.at);
  const first = edit('first', 'cut', [], [range(100, 300)]), second = edit('second', 'cut', [], [range(500, 700)]);
  assert.deepEqual(jointLimits(joints[0], first, 'start', version, parts), { min: -99, max: 200 }); assert.deepEqual(jointLimits(joints[0], first, 'end', version, parts), { min: -99, max: 100 });
  assert.deepEqual(trimJoint(joints[0], first, 'start', 30, version), [range(130, 300)]); assert.deepEqual(trimJoint(joints[0], first, 'start', -30, version), [range(70, 300)]);
  assert.deepEqual(trimJoint(joints[0], first, 'end', 30, version), [range(100, 240)]); assert.deepEqual(trimJoint(joints[0], first, 'end', -30, version), [range(100, 360)]);
  assert.deepEqual(trimJoint(joints[1], second, 'end', 200, version), [], 'everything is back, so the cut can go');
  assert.equal(jointLimits(joints[0], second, 'start', version, parts), null, 'another cut decides this side');
});

test('the ends of a kept range move like the ends of a clip', () => {
  const map = [{ sourceIn: 200, sourceOut: 600, outputIn: 0, outputOut: 400, speed: 1, volume: 1 }], version = { durationFrames: 400, timelineMap: map }, joints = timelineJoints(map, 1000);
  const keep = edit('keep', 'trim', [], [range(200, 600)]);
  assert.deepEqual(joints.map(joint => joint.at), [0, 400]);
  assert.equal(jointLimits(joints[0], keep, 'start', version, [0, 400]), null); assert.deepEqual(jointLimits(joints[0], keep, 'end', version, [0, 400]), { min: -399, max: 200 });
  assert.deepEqual(trimJoint(joints[0], keep, 'end', 50, version), [range(150, 600)]); assert.deepEqual(trimJoint(joints[0], keep, 'end', -50, version), [range(250, 600)]);
  assert.deepEqual(trimJoint(joints[1], keep, 'start', 50, version), [range(200, 650)]); assert.deepEqual(trimJoint(joints[1], keep, 'start', -50, version), [range(200, 550)]);
});

test('the side of a cut that is being moved says which picture will stand there', () => {
  const map = [{ sourceIn: 0, sourceOut: 100, outputIn: 0, outputOut: 50, speed: 2, volume: 1 }, { sourceIn: 300, sourceOut: 400, outputIn: 50, outputOut: 150, speed: 1, volume: 1 }];
  const version = { timelineMap: map, durationFrames: 150 }, joint = { at: 50, sourceIn: 100, sourceOut: 300 };
  assert.equal(jointSide(joint, 'start', 0, version), 100); assert.equal(jointSide(joint, 'end', 0, version), 300);
  assert.equal(jointSide(joint, 'start', 10, version), 120, 'what comes back runs at the pace of the scene beside it');
  assert.equal(jointSide(joint, 'end', 30, version), 270); assert.equal(jointSide(joint, 'end', 900, version), 100, 'never past what was taken out');
  assert.equal(jointSide(joint, 'start', -10, version), 80); assert.equal(jointSide(joint, 'end', -25, version), 325);
});

test('an edit over a joint or a change of speed is one stretch on the timeline', () => {
  const map = [{ sourceIn: 0, sourceOut: 100, outputIn: 0, outputOut: 100, speed: 1, volume: 1 }, { sourceIn: 100, sourceOut: 200, outputIn: 100, outputOut: 150, speed: 2, volume: 1 }, { sourceIn: 300, sourceOut: 400, outputIn: 150, outputOut: 250, speed: 1, volume: 1 }];
  assert.deepEqual(mapToOutput(map, [range(50, 350)]), [range(50, 200)]);
  assert.deepEqual(mapToOutput(map, [range(10, 20), range(30, 40), range(210, 290)]), [range(10, 20), range(30, 40)]);
});
