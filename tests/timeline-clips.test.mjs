import test from 'node:test';
import assert from 'node:assert/strict';
import { CLIP_POSITIONS, clipGain, clipSignature, clipsNear, createClipPlacement, dragClip, IMAGE_FRAMES, layoutClipLanes, originalGain, originalGainRanges, patchClipPlacement, placeRegion, planClipPlayback, regionPlacement, resolveClips, splitClip } from '../packages/core/timeline-clips.mjs';
import { effectMedia, effectPlacement } from '../packages/core/sound-effects.mjs';

const segment = (sourceIn, sourceOut, outputIn, outputOut) => ({ sourceIn, sourceOut, outputIn, outputOut, speed: 1, volume: 1 });
const version = (id, durationFrames, timelineMap) => ({ id, assetId: 'asset', number: 1, status: 'ready', durationFrames, timelineMap });
const original = version('v1', 900, [segment(0, 900, 0, 900)]);
// 300–450 was cut away, so everything after it moved 150 frames earlier.
const cut = version('v2', 750, [segment(0, 300, 0, 300), segment(450, 900, 300, 750)]);
const music = { id: 'music', kind: 'audio', name: 'song.mp3', mediaUrl: '/media/music', durationFrames: 600, hasAudio: true };
const insert = { id: 'insert', kind: 'video', name: 'b-roll.mp4', mediaUrl: '/media/insert', durationFrames: 120, hasAudio: true };
const media = [music, insert], versions = [original, cut];
const place = (input, file = music) => ({ id: input.id ?? 'clip', createdAt: '', ...createClipPlacement({ versionId: 'v1', mediaId: file.id, startFrame: 0, ...Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'id')) }, file, original) });
const resolve = (clips, target = original) => resolveClips(clips, media, versions, target);

test('a new clip plays the whole file at full level; a video clip fills the frame', () => {
  const sound = place({ startFrame: 90 }), picture = place({ startFrame: 30 }, insert);
  assert.deepEqual({ trimIn: sound.trimIn, durationFrames: sound.durationFrames, volume: sound.volume, originalVolume: sound.originalVolume, region: sound.region }, { trimIn: 0, durationFrames: 600, volume: 1, originalVolume: 1, region: undefined });
  assert.deepEqual(picture.region, { x: 0, y: 0, w: 1, h: 1 });
  assert.equal(place({ trimIn: 100 }).durationFrames, 500, 'the default length is what is left of the file');
});

test('invalid placements are refused with a readable 400', () => {
  const refuse = (input, file = music, target = original) => assert.throws(() => createClipPlacement({ versionId: 'v1', mediaId: file?.id, startFrame: 0, ...input }, file, target), error => error.status === 400 && /[가-힣]/.test(error.message));
  refuse({}, null); refuse({}, music, null);
  refuse({ startFrame: 900 }); refuse({ startFrame: -1 }); refuse({ startFrame: 1.5 });
  refuse({ trimIn: 100, durationFrames: 501 }); refuse({ durationFrames: 1 });
  refuse({ volume: 1.2 }); refuse({ originalVolume: -0.1 }); refuse({ volume: NaN }); refuse({ fadeIn: 301 });
  refuse({ region: { x: 0, y: 0, w: 1, h: 1 } }); refuse({ region: { x: 0.8, y: 0, w: 0.5, h: 0.5 } }, insert); refuse({ command: 'rm' });
  assert.throws(() => patchClipPlacement(place({}), { startFrame: 10 }, music, versions), /버전과 시작 위치/, 'a start frame alone could land on the wrong version');
  assert.throws(() => patchClipPlacement(place({}), {}, music, versions), /지원하지 않는/);
});

test('a clip follows its scene onto a cut version and keeps its length', () => {
  assert.equal(resolve([place({ startFrame: 600 })], cut)[0].frameIn, 450);
  const [spanning] = resolve([place({ startFrame: 200, durationFrames: 300 })], cut);
  assert.deepEqual([spanning.frameIn, spanning.frameOut, spanning.trimIn], [200, 500, 0], 'music keeps playing over the cut instead of jumping');
  assert.equal(resolve([place({ startFrame: 350 })], cut)[0].frameIn, 300, 'a cut-away start moves to the next scene left');
  const tail = version('v3', 300, [segment(0, 300, 0, 300)]);
  assert.deepEqual(resolveClips([place({ startFrame: 350 })], media, [original, tail], tail), [], 'nothing after it survived');
  const moved = patchClipPlacement(place({ startFrame: 600 }), { versionId: 'v2', startFrame: 100 }, music, versions);
  assert.equal(resolve([{ ...moved, id: 'clip' }])[0].frameIn, 100, 'moving on a version re-anchors the clip there');
});

test('the end of the video shortens a clip, and its fade-out ends with the video', () => {
  const [clip] = resolve([place({ startFrame: 600, fadeOut: 60 })]);
  assert.equal(clip.frameOut, 900);
  assert.equal(clipGain(clip, 28), 1); assert.ok(Math.abs(clipGain(clip, 29) - 0.5) < 1e-9); assert.equal(clipGain(clip, 30), 0);
});

test('levels: linear fades, silence outside the clip, and the quietest original-sound request wins', () => {
  const clips = resolve([place({ id: 'a', startFrame: 0, durationFrames: 300, volume: 0.8, originalVolume: 0.5, fadeIn: 30 }), place({ id: 'b', startFrame: 150, durationFrames: 300, originalVolume: 0.2 })]);
  assert.equal(clipGain(clips[0], 0), 0); assert.ok(Math.abs(clipGain(clips[0], 0.5) - 0.4) < 1e-9); assert.equal(clipGain(clips[0], 2), 0.8); assert.equal(clipGain(clips[0], 10), 0);
  assert.deepEqual([1, 6, 12, 20].map(seconds => originalGain(clips, seconds)), [0.5, 0.2, 0.2, 1]);
  assert.deepEqual(originalGainRanges(clips), [{ frameIn: 0, frameOut: 150, gain: 0.5 }, { frameIn: 150, frameOut: 450, gain: 0.2 }], 'the exporter uses the same levels as ranges');
  assert.deepEqual(originalGainRanges(resolve([place({})])), [], 'untouched original sound needs no filter');
});

test('playback plan follows the main clock: wait, start, catch up, jump, stop', () => {
  const [clip] = resolve([place({ startFrame: 90, trimIn: 60, durationFrames: 300 })]);
  const plan = input => planClipPlayback(clip, { playing: true, mediaPaused: false, mediaTime: 2, ...input });
  assert.deepEqual(plan({ seconds: 1, mediaTime: 0, mediaPaused: true }), { active: false, gain: 0, play: false, rate: 1, correcting: false, seekTo: 2 }, 'it waits on its first used frame');
  assert.equal(plan({ seconds: 1, mediaTime: 2, mediaPaused: true }).seekTo, null);
  assert.deepEqual(plan({ seconds: 4, mediaTime: 3.01 }), { active: true, gain: 1, play: true, rate: 1, correcting: false, seekTo: null });
  assert.equal(plan({ seconds: 4, mediaTime: 2.9 }).rate, 1.05, 'slightly late plays a little faster');
  assert.equal(plan({ seconds: 4, mediaTime: 3.1 }).rate, 0.95);
  assert.equal(plan({ seconds: 4, mediaTime: 2.98 }).correcting, false); assert.equal(plan({ seconds: 4, mediaTime: 2.98, correcting: true }).correcting, true, 'a correction finishes before it stops');
  assert.equal(plan({ seconds: 8, mediaTime: 3 }).seekTo, 7, 'a jump of the main video is followed at once');
  assert.equal(plan({ seconds: 8, mediaTime: 3, mediaSeeking: true }).seekTo, null, 'seeks do not pile up');
  assert.deepEqual([plan({ seconds: 13, mediaTime: 12 }).play, plan({ seconds: 13, mediaTime: 12 }).seekTo], [false, null]);
  const paused = plan({ seconds: 5, mediaTime: 2, playing: false }); assert.deepEqual([paused.play, paused.seekTo], [false, 4], 'a paused video shows the clip frame under the playhead');
});

test('split keeps the content continuous and the fades at the outer ends', () => {
  const clip = place({ startFrame: 90, trimIn: 30, durationFrames: 300, fadeIn: 15, fadeOut: 20 }), [resolved] = resolve([clip]);
  const { left, right } = splitClip(clip, resolved, 'v1', 190);
  assert.deepEqual([left.startFrame, left.trimIn, left.durationFrames, left.fadeIn, left.fadeOut], [90, 30, 100, 15, 0]);
  assert.deepEqual([right.startFrame, right.trimIn, right.durationFrames, right.fadeIn, right.fadeOut], [190, 130, 200, 0, 20]);
  assert.equal(splitClip(clip, resolved, 'v1', 91), null); assert.equal(splitClip(clip, resolved, 'v1', 389), null); assert.equal(splitClip(clip, resolved, 'v1', 500), null);
});

test('dragging moves, trims and snaps without leaving the file or the video', () => {
  const [clip] = resolve([place({ startFrame: 90, trimIn: 30, durationFrames: 300 })]), context = { durationFrames: 900, points: [0, 450, 900], threshold: 8 };
  assert.deepEqual(dragClip(clip, 600, 'move', 40, context), { startFrame: 130 });
  assert.deepEqual(dragClip(clip, 600, 'move', -86, context), { startFrame: 0 });
  assert.deepEqual(dragClip(clip, 600, 'move', 57, context), { startFrame: 150 }, 'the end snaps too');
  assert.deepEqual(dragClip(clip, 600, 'move', 5000, context), { startFrame: 899 });
  assert.deepEqual(dragClip(clip, 600, 'start', 20, context), { startFrame: 110, trimIn: 50, durationFrames: 280 });
  assert.deepEqual(dragClip(clip, 600, 'start', -500, context), { startFrame: 60, trimIn: 0, durationFrames: 330 }, 'the start stops at the beginning of the file');
  assert.deepEqual(dragClip(clip, 600, 'end', 1000, context), { durationFrames: 570 }, 'the end stops at the end of the file');
  assert.deepEqual(dragClip(clip, 600, 'end', -1000, context), { durationFrames: 3 });
});

test('rows separate overlaps, only nearby clips load, and any change marks an export as old', () => {
  const clips = resolve([place({ id: 'a', durationFrames: 100 }), place({ id: 'b', startFrame: 50, durationFrames: 100 }), place({ id: 'c', startFrame: 100, durationFrames: 100 }), place({ id: 'd', startFrame: 20 }, insert)]);
  assert.deepEqual(layoutClipLanes(clips).map(lane => [lane.kind, lane.clips.map(clip => clip.id)]), [['video', ['d']], ['audio', ['a', 'c']], ['audio', ['b']]]);
  assert.deepEqual(clipsNear(clips, 200, { ahead: 30, behind: 60 }).map(clip => clip.id), ['b', 'c'], 'finished clips unload after a moment');
  assert.notEqual(clipSignature('v1', clips), clipSignature('v1', clips.map(clip => ({ ...clip, volume: 0.5 }))));
  assert.notEqual(clipSignature('v1', clips), clipSignature('v2', clips)); assert.equal(clipSignature('v1', clips), clipSignature('v1', structuredClone(clips)));
});

test('a clip starts early by the measured delay, silently, and is never restarted for it', () => {
  const [clip] = resolve([place({ startFrame: 90, trimIn: 30 })]), ready = { playing: true, mediaTime: 1, mediaPaused: true, startLead: 0.1 };
  assert.equal(planClipPlayback(clip, { ...ready, seconds: 2.85 }).play, false);
  assert.deepEqual(planClipPlayback(clip, { ...ready, seconds: 2.95 }), { active: false, gain: 0, play: true, rate: 1, correcting: false, seekTo: null });
  assert.equal(planClipPlayback(clip, { ...ready, seconds: 2.99, mediaTime: 1.03, mediaPaused: false }).seekTo, null, 'an early start keeps running');
  assert.equal(planClipPlayback(clip, { ...ready, seconds: 2.95, mediaTime: 4 }).seekTo, 1, 'a clip that is elsewhere goes to its first frame first');
  assert.equal(planClipPlayback(clip, { ...ready, seconds: 2.95, playing: false }).play, false);
});

test('beyond the connection limit only the nearest clips load, and playing ones always do', () => {
  const at = (id, startFrame, durationFrames = 30) => place({ id, startFrame, durationFrames });
  const clips = resolve([at('far', 500), at('past', 60), at('one', 110), at('two', 150), at('three', 200), at('now', 90, 60)]);
  assert.deepEqual(clipsNear(clips, 100, { limit: 3 }).map(clip => clip.id), ['one', 'two', 'now']);
  assert.deepEqual(clipsNear(resolve(['a', 'b', 'c'].map(id => at(id, 90))), 100, { limit: 1 }).length, 3);
});

test('picture-in-picture boxes hug the corner in the shape of the clip and read back as the same choice', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`), tall = 9 / 16 / (16 / 9);
  for (const aspect of [1, tall, 2.4]) for (const position of CLIP_POSITIONS) {
    const box = placeRegion(position, 0.35, aspect);
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= 1 && box.y + box.h <= 1);
    assert.equal(regionPlacement(box, aspect).position, position);
    if (position !== 'full') near(regionPlacement(box, aspect).size, 0.35);
  }
  const corner = placeRegion('bottom-right', 0.35, tall);
  near(corner.x + corner.w, 0.97); near(corner.y + corner.h, 0.97); near(corner.w / corner.h, tall);
});

test('images and effects are laid by the same rules as music and video', () => {
  const version = { id: 'v', durationFrames: 900, status: 'ready' }, logo = { id: 'logo', kind: 'image', name: '로고.png', mediaUrl: '/media/logo', durationFrames: IMAGE_FRAMES, hasAudio: false };
  const placed = createClipPlacement({ mediaId: 'logo', versionId: 'v', startFrame: 100 }, logo, version);
  assert.deepEqual([placed.durationFrames, placed.trimIn, placed.region], [120, 0, { x: 0, y: 0, w: 1, h: 1 }]);
  assert.throws(() => createClipPlacement({ mediaId: 'logo', versionId: 'v', startFrame: 0, insert: true }, logo, version), /영상 클립에서만/);
  const clip = { id: 'c', createdAt: '', ...placed }, [shown] = resolveClips([clip], [logo], [version], version);
  assert.deepEqual([shown.kind, shown.frameIn, shown.frameOut, shown.region], ['image', 100, 220, { x: 0, y: 0, w: 1, h: 1 }]);
  // It has no beginning of its own, so it can be drawn out to both sides, as far as the video goes.
  assert.deepEqual(dragClip(shown, logo.durationFrames, 'start', -60, { durationFrames: 900 }), { startFrame: 40, trimIn: 0, durationFrames: 180 });
  assert.equal(dragClip(shown, logo.durationFrames, 'end', 5000, { durationFrames: 900 }).durationFrames, 800);
  const { left, right } = splitClip(clip, shown, 'v', 150); assert.deepEqual([left.durationFrames, right.durationFrames, right.trimIn, right.startFrame], [50, 70, 0, 150]);
  // An effect is a sound: it needs no picture box, and many near each other never push an image out of the browser.
  const ding = effectMedia('ding'), effects = Array.from({ length: 9 }, (_, index) => ({ id: `e${index}`, createdAt: '', ...createClipPlacement({ ...effectPlacement('ding', 100 + index * 12), versionId: 'v' }, ding, version) }));
  const all = resolveClips([clip, ...effects], [logo, ding], [version], version); assert.equal(all.length, 10); assert.equal(all[1].effect, 'ding');
  assert.deepEqual(layoutClipLanes(all).map(lane => lane.kind)[0], 'video'); const near = clipsNear(all, 0); assert.ok(near.some(item => item.id === 'c')); assert.equal(near.length, 5);
});
