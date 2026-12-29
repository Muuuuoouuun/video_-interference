import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ffmpegPath, renderVideo, run } from '../apps/worker/engine.mjs';
import { clipGraph } from '../apps/worker/clip-graph.mjs';
import { placeClipImage, prepareClipImage } from '../apps/worker/clip-images.mjs';
import { prepareClipMedia, prepareEffect } from '../apps/worker/timeline-clips.mjs';
import { effectMedia, makeEffect } from '../packages/core/sound-effects.mjs';
import { clipGain, originalGain } from '../packages/core/timeline-clips.mjs';

const work = await mkdtemp(join(tmpdir(), 'clip layers-')), at = (...names) => join(work, ...names);
test.after(() => rm(work, { recursive: true, force: true }));
const samples = async path => { const raw = `${path}.${Math.random()}.f32`; await run(ffmpegPath, ['-y', '-v', 'error', '-i', path, '-vn', '-f', 'f32le', '-ar', '48000', '-ac', '2', raw]); const data = await readFile(raw); await rm(raw); return new Float32Array(data.buffer, data.byteOffset, data.length >> 2); };
const clip = values => ({ id: 'c', kind: 'audio', hasAudio: true, channels: 2, trimIn: 0, volume: 1, originalVolume: 1, fadeIn: 0, fadeOut: 0, ...values });

test('laid sounds are mixed on their very sample, alone, one after another and on top of each other', { timeout: 240_000 }, async () => {
  const wave = async (name, frequency, seconds, level) => { await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=${level}*sin(2*PI*${frequency}*t)|${level}*cos(2*PI*${frequency}*t):s=48000:d=${seconds}`, '-c:a', 'pcm_f32le', at(name)]); return at(name); };
  const [base, low, high] = await Promise.all([wave('base.wav', 200, 8, 0.2), wave('low.wav', 330, 3, 0.15), wave('high.wav', 1200, 1, 0.1)]);
  const clips = [
    clip({ path: low, frameIn: 0, frameOut: 90, originalVolume: 0.5, fadeOut: 30 }), clip({ path: high, frameIn: 90, frameOut: 120 }), clip({ path: high, frameIn: 100, frameOut: 113, trimIn: 7, volume: 0.4 }),
    clip({ path: high, frameIn: 151, frameOut: 160, fadeIn: 9 }), clip({ path: low, frameIn: 160, frameOut: 240, trimIn: 5, originalVolume: 0 }), clip({ path: high, frameIn: 200, frameOut: 230, volume: 0 }),
  ];
  const graph = clipGraph(clips, { durationFrames: 240, firstInput: 1, video: null, audio: 'in' });
  assert.equal(graph.args.filter(value => value === '-i').length, 5, 'a silent clip is not even read'); assert.match(graph.filters.join(';'), /amix=inputs=3:/, 'five sounds, two rows and the original');
  await run(ffmpegPath, ['-y', '-v', 'error', '-i', base, ...graph.args, '-filter_complex', ['[0:a]anull[in]', ...graph.filters].join(';'), '-map', `[${graph.audio}]`, '-c:a', 'pcm_f32le', at('mixed.wav')]);
  const [mixed, below, ...sources] = await Promise.all([at('mixed.wav'), base, ...clips.map(item => item.path)].map(samples)); assert.equal(mixed.length, 240 * 1600 * 2);
  // The same rules the preview uses, one sample at a time.
  let worst = 0;
  for (let index = 0; index < mixed.length / 2; index += 7) {
    const seconds = index / 48_000, frame = index / 1600;
    for (const side of [0, 1]) {
      let value = below[index * 2 + side] * originalGain(clips, seconds);
      clips.forEach((item, number) => { if (frame >= item.frameIn && frame < item.frameOut) value += sources[number][(index - item.frameIn * 1600 + item.trimIn * 1600) * 2 + side] * clipGain(item, seconds); });
      worst = Math.max(worst, Math.abs(value - mixed[index * 2 + side]));
    }
  }
  assert.ok(worst < 0.002, `off by ${worst}`);
});

test('a built-in effect becomes a file once, exactly as the browser plays it', async () => {
  const folder = at('effects'); await mkdir(folder);
  const [first, second] = await Promise.all([prepareEffect('effect_ding', folder), prepareEffect('effect_ding', folder)]); assert.deepEqual(first, second); assert.deepEqual(first.media, effectMedia('ding')); assert.equal((await readdir(folder)).length, 1);
  const [file, sound] = [await samples(first.path), makeEffect('ding')]; assert.equal(file.length, first.media.durationFrames * 1600 * 2);
  let worst = 0; for (let index = 0; index < sound.left.length; index++) worst = Math.max(worst, Math.abs(file[index * 2] - sound.left[index]), Math.abs(file[index * 2 + 1] - sound.right[index])); assert.ok(worst < 1 / 32000);
  for (const id of ['effect_nothing', 'effect_', 'clipmedia_1', undefined, 'effect_../ding']) assert.equal(await prepareEffect(id, folder), null);
});

test('images are made upright, in a size a browser likes, and everything else is left alone', async () => {
  const folder = at('images'); await mkdir(folder); const plain = (width, height, color, channels = 3) => sharp({ create: { width, height, channels, background: color } });
  await plain(400, 200, '#c02020').composite([{ input: { create: { width: 200, height: 200, channels: 3, background: '#2020c0' } }, left: 0, top: 0 }]).withMetadata({ orientation: 6 }).jpeg().toFile(at('turned.jpg'));
  await plain(4000, 1000, { r: 0, g: 200, b: 0, alpha: 0.5 }, 4).png().toFile(at('large.png')); await writeFile(at('logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20" width="40" height="20"><circle cx="10" cy="10" r="8" fill="#f00"/></svg>');
  const prepare = (name, id = name.split('.')[0]) => prepareClipImage({ uploadPath: at(name), directory: folder, id });
  const turned = await prepare('turned.jpg'); assert.deepEqual([turned.kind, turned.mimeType, turned.width, turned.height, turned.hasAudio], ['image', 'image/jpeg', 200, 400, false]);
  const { data } = await sharp(turned.path).raw().toBuffer({ resolveWithObject: true }); assert.ok(data[2] > 150 && data[(399 * 200 + 5) * 3] > 150, 'blue on top, red below');
  const large = await prepare('large.png'); assert.deepEqual([large.mimeType, large.width, large.height], ['image/png', 2560, 640]);
  const logo = await prepare('logo.svg'); assert.deepEqual([logo.mimeType, Math.round(logo.width / logo.height)], ['image/png', 2]); assert.ok(logo.width > 2000, `${logo.width}`);
  await writeFile(at('words.txt'), 'words'); assert.equal(await prepare('words.txt'), null); await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x64:rate=10:duration=1', at('moving.gif')]); assert.equal(await prepare('moving.gif'), null);
  assert.equal((await prepareClipMedia({ uploadPath: at('moving.gif'), directory: folder, id: 'moving' })).kind, 'video'); assert.equal((await prepareClipMedia({ uploadPath: at('large.png'), directory: folder, id: 'again' })).kind, 'image');
  assert.deepEqual((await readdir(folder)).filter(name => name.endsWith('.tmp')), []);
});

test('an image is laid where the preview shows it, for exactly its frames, in parts and in one run', { timeout: 240_000 }, async () => {
  await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x204060:size=320x180:rate=30:duration=4', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', at('plain.mp4')]);
  await sharp({ create: { width: 100, height: 200, channels: 4, background: { r: 230, g: 30, b: 30, alpha: 1 } } }).png().toFile(at('tall.png'));
  const asset = { durationFrames: 120, fps: 30, width: 320, height: 180, hasAudio: false, audioOffsetSeconds: 0 }, image = clip({ kind: 'image', hasAudio: false, path: at('tall.png'), frameIn: 31, frameOut: 77, region: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } });
  // Contained in the lower right quarter: 45 by 90 in the middle of 160 by 90.
  const place = await placeClipImage(image, asset, at('cache')); assert.deepEqual([place.x, place.y], [218, 90]); assert.equal((await placeClipImage(image, asset, at('cache'))).path, place.path);
  const options = { asset, sourcePath: at('plain.mp4'), ops: [], clips: [image], workingDirectory: at('jobs', 'a') }, parts = await renderVideo({ ...options, outputPath: at('parts.mp4') }); assert.ok(parts.diagnostics.parts); await renderVideo({ ...options, outputPath: at('whole.mp4'), atOnce: true });
  for (const name of ['parts.mp4', 'whole.mp4']) {
    const raw = at(`${name}.rgb`); await run(ffmpegPath, ['-y', '-v', 'error', '-i', at(name), '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]); const data = await readFile(raw), red = (frame, x, y) => data[(frame * 180 * 320 + y * 320 + x) * 3];
    for (const [frame, shown] of [[30, false], [31, true], [76, true], [77, false]]) assert.equal(red(frame, 240, 135) > 150, shown, `${name} at ${frame}`);
    assert.ok(red(50, 210, 135) < 80 && red(50, 270, 135) < 80 && red(50, 240, 80) < 80 && red(50, 240, 95) > 150 && red(50, 240, 176) > 150, `${name}: its place`);
  }
});

test('a draft keeps its captions readable over a laid video, never over an inserted one', { timeout: 240_000 }, async () => {
  const film = (color, name, frames) => run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:size=320x180:rate=30`, '-frames:v', String(frames), '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', at(name)]);
  await Promise.all([film('0x204060', 'below.mp4', 120), film('0xd02020', 'over.mp4', 60), film('0x20a020', 'between.mp4', 20)]);
  const asset = { durationFrames: 120, fps: 30, width: 320, height: 180, hasAudio: false, audioOffsetSeconds: 0 }, whole = { x: 0, y: 0, w: 1, h: 1 };
  // White is shown on pictures 40 to 80 of the version; a video is pushed in at 60 and another one lies over 30 to 50.
  const box = { id: 'box', type: 'overlay', status: 'approved', sourceRanges: [{ frameIn: 40, frameOut: 80 }], params: { kind: 'box', color: '#ffffff' }, region: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } };
  const clips = [clip({ id: 'over', kind: 'video', hasAudio: false, path: at('over.mp4'), frameIn: 30, frameOut: 50, region: whole }), clip({ id: 'between', kind: 'video', hasAudio: false, path: at('between.mp4'), insertAt: 60, frameIn: 60, frameOut: 80, region: whole })];
  const options = { asset, sourcePath: at('below.mp4'), ops: [box], clips, workingDirectory: at('jobs', 'order') };
  const [draft] = await Promise.all([renderVideo({ ...options, captionsOnTop: true, outputPath: at('draft.mp4') }), renderVideo({ ...options, captionsOnTop: true, atOnce: true, outputPath: at('draft-whole.mp4') }), renderVideo({ ...options, outputPath: at('finished.mp4') })]);
  assert.ok(draft.diagnostics.parts);
  const look = async name => { const raw = at(`${name}.rgb`); await run(ffmpegPath, ['-y', '-v', 'error', '-i', at(name), '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]); const data = await readFile(raw); assert.equal(data.length, 140 * 320 * 180 * 3); return [35, 45, 55, 70, 85, 99, 100].map(frame => { const [r, g, b] = data.subarray((frame * 180 * 320 + 90 * 320 + 83) * 3); return r > 200 && g > 200 && b > 200 ? 'white' : r > 150 ? 'red' : g > 120 ? 'green' : 'blue'; }); };
  const shown = ['red', 'white', 'white', 'green', 'white', 'white', 'blue'];
  assert.deepEqual(await look('draft.mp4'), shown); assert.deepEqual(await look('draft-whole.mp4'), shown);
  assert.deepEqual(await look('finished.mp4'), ['red', 'red', 'white', 'green', 'white', 'white', 'blue'], 'in a finished version the caption belongs to the picture below');
});
