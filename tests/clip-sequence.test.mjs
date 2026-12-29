import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorInSequence, anchorToSequence, boundaryFromSequence, buildSequence, endToSequence, fromSequence, insertPlace, sequencePieces, toSequence } from '../packages/core/clip-sequence.mjs';
import { createSequenceClock } from '../packages/core/sequence-clock.mjs';
import { clipSequence, clipSignature, createClipPlacement, dragInsert, insertChange, layoutClipLanes, placeClip, resolveClips, splitClip, validateClip } from '../packages/core/timeline-clips.mjs';

const segment = (sourceIn, sourceOut, outputIn, outputOut) => ({ sourceIn, sourceOut, outputIn, outputOut, speed: 1, volume: 1 });
const version = (id, durationFrames, timelineMap) => ({ id, assetId: 'asset', number: 1, status: 'ready', durationFrames, timelineMap });
const original = version('v1', 900, [segment(0, 900, 0, 900)]);
const cut = version('v2', 750, [segment(0, 300, 0, 300), segment(450, 900, 300, 750)]);
const music = { id: 'music', kind: 'audio', name: 'song.mp3', mediaUrl: '/media/music', durationFrames: 600, hasAudio: true };
const broll = { id: 'broll', kind: 'video', name: 'b-roll.mp4', mediaUrl: '/media/broll', durationFrames: 120, hasAudio: true };
const media = [music, broll], versions = [original, cut];
const clip = (id, input, file = broll) => ({ id, createdAt: '', ...createClipPlacement({ versionId: 'v1', mediaId: file.id, startFrame: 0, ...input }, file, original) });
const inserted = (id, startFrame, durationFrames, more = {}) => clip(id, { insert: true, startFrame, durationFrames, ...more });
const resolve = (clips, target = original) => resolveClips(clips, media, versions, target);
const spans = resolved => resolved.map(item => [item.id, item.frameIn, item.frameOut]);

test('the joined timeline maps every frame there and back, with inserts at the start, middle, end and in one cut', () => {
  const joined = buildSequence(100, [{ id: 'intro', at: 0, length: 10 }, { id: 'a', at: 40, length: 20 }, { id: 'b', at: 40, length: 5 }, { id: 'outro', at: 100, length: 7 }]);
  assert.equal(joined.frames, 142); assert.deepEqual(joined.gaps.map(gap => gap.start), [0, 50, 70, 135]);
  for (let frame = 0; frame < 100; frame++) assert.deepEqual(fromSequence(joined, toSequence(joined, frame)), { frame, index: -1, offset: 0 });
  assert.deepEqual([0, 39, 40, 99].map(frame => toSequence(joined, frame)), [10, 49, 75, 134]);
  assert.deepEqual([fromSequence(joined, 3), fromSequence(joined, 69), fromSequence(joined, 72), fromSequence(joined, 141)], [{ frame: 0, index: 0, offset: 3 }, { frame: 40, index: 1, offset: 19 }, { frame: 40, index: 2, offset: 2 }, { frame: 99, index: 3, offset: 6 }]);
  // A range that ends at the cut does not reach over the insert; one that crosses it does.
  assert.equal(endToSequence(joined, 40), 50); assert.equal(endToSequence(joined, 41), 76); assert.equal(endToSequence(joined, 100), 135);
  assert.deepEqual([0, 10, 50, 60, 75, 76, 135, 142].map(position => boundaryFromSequence(joined, position)), [0, 0, 40, 40, 40, 41, 100, 100]);
  assert.deepEqual(sequencePieces(joined), [{ frameIn: 0, frameOut: 40, start: 10 }, { frameIn: 40, frameOut: 100, start: 75 }]);
  for (let position = 0; position < joined.frames; position++) { const { startFrame, into } = anchorInSequence(joined, position); assert.equal(anchorToSequence(joined, startFrame, into), position, `anchor at ${position}`); }
  const plain = buildSequence(100);
  assert.deepEqual([toSequence(plain, 30), endToSequence(plain, 30), boundaryFromSequence(plain, 100), anchorInSequence(plain, 30)], [30, 30, 100, { startFrame: 30, into: null }], 'nothing changes without inserts');
});

test('an inserted video pushes everything behind it back; music that started earlier plays on over it', () => {
  const clips = [clip('song', { startFrame: 200, durationFrames: 300 }, music), clip('later', { startFrame: 500, durationFrames: 60 }), inserted('cutaway', 300, 90)];
  const resolved = resolve(clips), joined = clipSequence(900, resolved);
  assert.deepEqual(spans(resolved), [['cutaway', 300, 390], ['song', 200, 500], ['later', 590, 650]], 'the insert is the lowest layer');
  assert.equal(joined.frames, 990);
  assert.deepEqual([resolved[0].insertAt, resolved[0].region], [300, { x: 0, y: 0, w: 1, h: 1 }]);
  assert.deepEqual(layoutClipLanes(resolved.filter(item => item.insertAt === undefined)).map(lane => lane.clips.map(item => item.id)), [['later'], ['song']]);
  assert.notEqual(clipSignature('v1', resolved), clipSignature('v1', resolve([...clips.slice(0, 2), clip('cutaway', { startFrame: 300, durationFrames: 90 })])));
  assert.deepEqual(spans(resolve([inserted('outro', 900, 60), clip('song', { startFrame: 900, into: 0, durationFrames: 300 }, music)])), [['outro', 900, 960], ['song', 900, 960]], 'music can start with an appended video');
  const started = clip('song', { startFrame: 300, into: 20 }, music), song = list => resolve(list).find(item => item.id === 'song').frameIn;
  assert.deepEqual([song([started, inserted('a', 300, 60)]), song([started, inserted('a', 300, 120)]), song([started, inserted('a', 300, 60), inserted('b', 300, 60)])], [320, 320, 320], 'it stays on the same picture when more is inserted behind it');
  assert.deepEqual([song([started, inserted('a', 300, 10)]), song([started])], [310, 300], 'without enough inserted video it starts with the scene');
});

test('an insert follows its cut onto other versions and is never lost', () => {
  const clips = [inserted('late', 400, 30), inserted('early', 350, 30), inserted('end', 900, 30), inserted('front', 100, 30)];
  assert.deepEqual(resolve(clips, cut).map(item => [item.id, item.insertAt]), [['front', 100], ['early', 300], ['late', 300], ['end', 750]], 'scenes that were cut keep their order');
  const tail = version('v3', 300, [segment(0, 300, 0, 300)]);
  assert.deepEqual(resolveClips([inserted('late', 400, 30)], media, [original, tail], tail).map(item => item.insertAt), [300], 'with nothing left behind it, it closes the video');
});

test('only video can be inserted, and only inserts may stand at the very end', () => {
  const refuse = (input, file) => assert.throws(() => clip('x', input, file), error => error.status === 400 && /[가-힣]/.test(error.message));
  refuse({ insert: true }, music); refuse({ insert: 'yes' }); refuse({ insert: true, into: 5 }); refuse({ into: -1 }); refuse({ into: 1.5 }); refuse({ startFrame: 900 }); refuse({ insert: true, startFrame: 901 });
  assert.equal(inserted('end', 900, 30).startFrame, 900);
  assert.deepEqual(Object.keys(validateClip({ ...clip('a', {}), insert: false, into: null }, broll, original)).filter(key => ['insert', 'into'].includes(key)), [], 'defaults are not stored, so earlier clips keep their shape');
});

test('dropping and dragging pick a cut, and in a shared cut the side of the neighbour', () => {
  const list = [inserted('a', 300, 60), inserted('b', 600, 60)], resolved = resolve(list), joined = clipSequence(900, resolved);
  assert.deepEqual(insertPlace(joined, 100), { startFrame: 100, beside: null });
  assert.deepEqual(insertPlace(joined, 310), { startFrame: 300, beside: { id: 'a', side: 'before' } }); assert.deepEqual(insertPlace(joined, 350), { startFrame: 300, beside: { id: 'a', side: 'after' } }); assert.deepEqual(insertPlace(joined, 360), { startFrame: 300, beside: { id: 'a', side: 'after' } });
  assert.deepEqual(insertPlace(joined, 1019), { startFrame: 900, beside: null }, 'the last frame means behind it');
  const without = clipSequence(900, resolve([list[0]])), b = resolved.find(item => item.id === 'b');
  const order = change => { const next = placeClip(list, 'b', { ...change.patch, versionId: 'v1' }, change.beside); return resolve(next).map(item => [item.id, item.insertAt, item.frameIn]); };
  assert.deepEqual(order(dragInsert(b, 120, 'move', -500, { sequence: without })), [['b', 160, 160], ['a', 300, 360]]);
  assert.deepEqual(order(dragInsert(b, 120, 'move', -355, { sequence: without })), [['b', 300, 300], ['a', 300, 360]], 'onto the front half goes before');
  assert.deepEqual(order(dragInsert(b, 120, 'move', -310, { sequence: without })), [['a', 300, 300], ['b', 300, 360]], 'onto the back half goes after');
  assert.deepEqual(order(dragInsert(b, 120, 'move', 9999, { sequence: without })), [['a', 300, 300], ['b', 900, 960]]);
  assert.deepEqual(dragInsert(b, 120, 'move', -101, { sequence: without, points: [560], threshold: 5 }).patch, { startFrame: 500 }, 'it sticks to points on the joined timeline');
  assert.deepEqual(dragInsert(b, 120, 'end', 500, { sequence: without }).patch, { durationFrames: 120 }, 'never longer than the file');
  assert.deepEqual(dragInsert(b, 120, 'start', 20, { sequence: without }).patch, { trimIn: 20, durationFrames: 40 }); assert.deepEqual(dragInsert(b, 120, 'start', 999, { sequence: without }).patch, { trimIn: 57, durationFrames: 3 });
});

test('one click turns a laid video into an insert and back at the same spot', () => {
  const change = (list, id) => { const resolved = resolve(list), { patch, beside } = insertChange(resolved.find(item => item.id === id), clipSequence(900, resolved)); return placeClip(list, id, { ...patch, versionId: 'v1' }, beside).map(item => ({ id: item.id, createdAt: '', ...validateClip(item, media.find(file => file.id === item.mediaId), original) })); };
  const start = [clip('song', { startFrame: 0 }, music), clip('x', { startFrame: 300, durationFrames: 60 })], once = change(start, 'x');
  assert.deepEqual(spans(resolve(once)), [['x', 300, 360], ['song', 0, 600]]); assert.equal(clipSequence(900, resolve(once)).frames, 960);
  assert.deepEqual(change(once, 'x'), start);
  const shared = [inserted('a', 300, 60), inserted('b', 300, 30)];
  assert.deepEqual(spans(resolve(change(shared, 'a'))), [['b', 300, 330], ['a', 300, 360]], 'it starts where it was, now over its neighbour'); assert.deepEqual(spans(resolve(change(shared, 'b'))), [['a', 300, 360], ['b', 360, 390]]);
  assert.deepEqual(spans(resolve(change([inserted('end', 900, 60)], 'end'))), [['end', 840, 900]]);
});

test('splitting keeps an insert in its cut, and a clip over inserted video on its frame', () => {
  const list = [inserted('a', 300, 60), clip('song', { startFrame: 200, durationFrames: 400 }, music)], resolved = resolve(list), joined = clipSequence(900, resolved);
  const halves = splitClip(list[0], resolved[0], 'v1', 320, joined);
  assert.deepEqual(resolve([{ ...halves.left, id: 'l' }, { ...halves.right, id: 'r' }]).map(item => [item.id, item.frameIn, item.frameOut, item.trimIn, item.insertAt]), [['l', 300, 320, 0, 300], ['r', 320, 360, 20, 300]]);
  const song = splitClip(list[1], resolved[1], 'v1', 330, joined);
  assert.deepEqual([song.right.startFrame, song.right.into], [300, 30]);
  assert.deepEqual(spans(resolve([list[0], song.left, { ...song.right, id: 'rest' }])).slice(1), [['song', 200, 330], ['rest', 330, 600]]);
});

const joinedClock = (gaps, frame = 0) => { const clock = createSequenceClock(); clock.configure(buildSequence(300, gaps), frame); return clock; };

test('the clock hands over from the version to the insert and back without a jump', () => {
  const clock = joinedClock([{ id: 'a', at: 90, length: 60 }]), step = (baseSeconds, now, insert, more) => clock.advance({ baseSeconds, now, insert, lead: 0.1, ...more });
  assert.equal(step(2.9, 0), null); assert.equal(clock.seconds(2.9), 2.9);
  assert.equal(clock.seconds(3.2), 3, 'a late look at the time never runs past the cut');
  assert.equal(step(2.995, 100), 'enter'); assert.equal(clock.gap.id, 'a'); assert.equal(clock.seconds(3), 3);
  assert.equal(step(3, 116, { seconds: 0.02, moving: true, broken: false }), null); assert.equal(clock.seconds(3), 3.02);
  assert.equal(step(3, 132, { seconds: 0.02, moving: false, broken: false }), null); assert.equal(clock.seconds(3), 3.02, 'time waits while the inserted video loads');
  assert.equal(step(3, 148, { seconds: 1.4, moving: true, broken: false }), null); assert.equal(clock.seconds(3), 3.02, 'a video still jumping to its place is not the clock');
  clock.enter(0, 1.85);
  assert.equal(step(3, 200, { seconds: 1.92, moving: true, broken: false }), 'prepare'); assert.equal(step(3.02, 300, { seconds: 2.01, moving: true, broken: false }), 'resume');
  assert.equal(clock.gap, null); assert.equal(clock.seconds(3.02), 5.02); assert.equal(step(3.02, 316), null, 'an insert already played is not entered again');
  clock.seek(89); assert.equal(step(2.97, 400), null); assert.equal(step(2.99, 420), 'enter', 'going back in front of it plays it again');
});

test('the clock plays inserts in one cut in turn, turns back at a loop end and stops behind an appended video', () => {
  const clock = joinedClock([{ id: 'a', at: 90, length: 30 }, { id: 'b', at: 90, length: 30 }, { id: 'end', at: 300, length: 30 }], 89);
  assert.equal(clock.advance({ baseSeconds: 3, now: 0, stopAt: 90 }), null, 'a loop that ends at the cut never shows the insert');
  assert.equal(clock.advance({ baseSeconds: 3, now: 0 }), 'enter');
  // Nothing to play: the gap still lasts as long as the file would.
  assert.equal(clock.advance({ baseSeconds: 3, now: 500 }), null); assert.equal(clock.offset, 0.5);
  assert.equal(clock.advance({ baseSeconds: 3, now: 1000, lead: 0.1 }), 'enter'); assert.equal(clock.gap.id, 'b'); assert.equal(clock.advance({ baseSeconds: 3, now: 1500, rate: 2, insert: { seconds: 0, moving: false, broken: true } }), 'resume');
  assert.equal(clock.advance({ baseSeconds: 10, baseEnded: true, now: 2000 }), 'enter'); assert.equal(clock.finished, false);
  assert.equal(clock.advance({ baseSeconds: 10, now: 3100, lead: 0.1 }), 'finish'); assert.equal(clock.finished, true); assert.ok(Math.abs(clock.seconds(10) - 389 / 30) < 1e-9);
});

test('editing while the playhead is inside an insert keeps it on the same picture', () => {
  const clock = joinedClock([{ id: 'a', at: 90, length: 60 }]);
  clock.enter(0, 1); clock.configure(buildSequence(300, [{ id: 'intro', at: 0, length: 30 }, { id: 'a', at: 120, length: 60 }]), 90);
  assert.equal(clock.gap.id, 'a'); assert.equal(clock.seconds(4), 6);
  clock.configure(buildSequence(300, [{ id: 'a', at: 120, length: 30 }, { id: 'right', at: 120, length: 30 }]), 120); assert.deepEqual([clock.gap.id, clock.offset], ['right', 0], 'split at the playhead');
  clock.configure(buildSequence(300, [{ id: 'a', at: 120, length: 30 }]), 120); assert.equal(clock.gap, null); assert.equal(clock.seconds(4), 5, 'removed: the scene behind it');
});
