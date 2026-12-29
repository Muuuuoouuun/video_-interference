import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath, ffprobePath, ingest, renderVideo, run } from '../apps/worker/engine.mjs';

/** Ten blocks along the bottom spell each picture's number in binary, so a picture can be named after any conversion. */
const NUMBERED = `geq=lum='if(gte(Y,140),if(mod(floor(N/pow(2,floor(X/32))),2),235,16),lum(X,Y))':cb='if(gte(Y,140),128,cb(X,Y))':cr='if(gte(Y,140),128,cr(X,Y))'`;
const work = await mkdtemp(join(tmpdir(), "video-interference pa'rts, ")), at = (...names) => join(work, ...names);
test.after(() => rm(work, { recursive: true, force: true }));
const op = (type, ranges, params = {}, region) => ({ id: `${type}-${ranges[0]}`, type, params, sourceRanges: ranges.map(([frameIn, frameOut]) => ({ frameIn, frameOut })), ...(region ? { region } : {}) });

/** The number of the picture shown at every frame of a file. */
async function numbers(path) {
  const raw = `${path}.gray`; await run(ffmpegPath, ['-y', '-v', 'error', '-i', path, '-vf', 'scale=320:180', '-f', 'rawvideo', '-pix_fmt', 'gray', raw]);
  const data = await readFile(raw); await rm(raw);
  return Array.from({ length: data.length / (320 * 180) }, (_, frame) => Array.from({ length: 10 }, (_, bit) => data[frame * 320 * 180 + 165 * 320 + bit * 32 + 16] > 126 ? 2 ** bit : 0).reduce((sum, value) => sum + value, 0));
}
const video = (name, filters, args) => run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', filters, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', '-pix_fmt', 'yuv420p', '-shortest', ...args, at(name)]);

const SOURCES = {
  'long.mp4': () => video('long.mp4', `testsrc2=size=320x180:rate=30:duration=26,${NUMBERED}`, ['-c:v', 'libx264', '-crf', '16', '-g', '300', '-bf', '3', '-c:a', 'aac']),
  'film.mp4': () => video('film.mp4', `testsrc2=size=320x180:rate=24:duration=26,${NUMBERED}`, ['-c:v', 'libx264', '-crf', '16', '-g', '48', '-c:a', 'aac']),
  'broadcast.mov': () => video('broadcast.mov', `testsrc2=size=320x180:rate=30000/1001:duration=26,${NUMBERED}`, ['-c:v', 'libx264', '-crf', '16', '-g', '60', '-x264-params', 'open-gop=1', '-c:a', 'aac', '-output_ts_offset', '1.37']),
  // Pictures come at uneven times, as phones and screen recorders write them.
  'uneven.mkv': () => video('uneven.mkv', `testsrc2=size=320x180:rate=30:duration=26,${NUMBERED},select='not(eq(mod(n,7),3))*not(between(n,400,460))',setpts='PTS+0.011*mod(N,3)/TB'`, ['-fps_mode', 'vfr', '-c:v', 'libx264', '-crf', '16', '-g', '90', '-c:a', 'aac']),
  'open.mp4': () => video('open.mp4', `testsrc2=size=320x180:rate=30:duration=26,${NUMBERED}`, ['-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '14', '-x265-params', 'open-gop=1:keyint=50:bframes=4:log-level=none', '-tag:v', 'hvc1', '-c:a', 'aac']),
};
const EDITS = frames => [op('cut', [[90, 130], [500, 501], [610, frames - 90]]), op('speed', [[180, 320]], { factor: 1.7 }), op('speed', [[505, 560]], { factor: 0.4 }), op('subtitle', [[40, 300]], { text: '자막', kind: 'text' }, { x: 0.3, y: 0.1, w: 0.4, h: 0.3 })];

await SOURCES['long.mp4']();
const writesHevc = (await run(ffmpegPath, ['-hide_banner', '-encoders'])).includes('libx265');
test('parts show the same picture at every frame as one run over the whole file', { concurrency: 3 }, async t => { await Promise.all(Object.entries(SOURCES).map(([name, make]) => t.test(name, { timeout: 60_000, skip: name === 'open.mp4' && !writesHevc ? 'this FFmpeg cannot write HEVC' : false }, async () => {
  if (name !== 'long.mp4') await make(); const folder = at(name.replace('.', '-')); await mkdir(folder);
  const info = await ingest(at(name), join(folder, 'proxy.mp4'), join(folder, 'thumb.jpg')), asset = { ...info, width: 320, height: 180 };
  assert.ok(info.durationFrames > 700);
  const options = { asset, sourcePath: at(name), ops: EDITS(info.durationFrames) };
  const parts = await renderVideo({ ...options, outputPath: join(folder, 'parts.mp4'), workingDirectory: join(folder, 'jobs', 'a') }), whole = await renderVideo({ ...options, outputPath: join(folder, 'whole.mp4'), workingDirectory: join(folder, 'jobs', 'b'), sceneScoresPath: join(folder, 'scores.txt') });
  assert.ok(parts.diagnostics.parts >= 4, 'it was put together from parts'); assert.equal(whole.diagnostics.parts, undefined);
  const [left, right] = await Promise.all([numbers(join(folder, 'parts.mp4')), numbers(join(folder, 'whole.mp4'))]);
  assert.equal(left.length, parts.durationFrames); assert.ok(new Set(left).size > 150, 'the numbers can be read'); assert.deepEqual(left, right);
  // Tiny parts can have a different reorder delay. Check both clocks, even on
  // FFmpeg versions that mask a discontinuity when decoding at a constant rate.
  const { packets } = JSON.parse(await run(ffprobePath, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts,dts,duration', '-of', 'json', join(folder, 'parts.mp4')]));
  const tick = packets[0].duration;
  assert.equal(packets.length, parts.durationFrames);
  assert.ok(tick > 0 && packets.every((p, i) => p.duration === tick && p.dts === packets[0].dts + i * tick));
  assert.deepEqual(packets.map(p => p.pts).sort((a, b) => a - b), packets.map((_, i) => i * tick));
  // The review copy counts pictures the same way, so what was chosen on screen is what is cut.
  const proxy = await numbers(join(folder, 'proxy.mp4')); assert.deepEqual(left.slice(0, 90), proxy.slice(0, 90)); assert.deepEqual(left.slice(-90), proxy.slice(-90));
}))); });

test('another export only encodes what changed, and nothing half written is kept', { timeout: 60_000 }, async () => {
  const folder = at('again'); await mkdir(folder);
  const asset = { durationFrames: 780, fps: 30, width: 320, height: 180, hasAudio: true, audioOffsetSeconds: 0 }, jobs = join(folder, 'jobs');
  const make = (ops, name, more = {}) => renderVideo({ asset, sourcePath: at('long.mp4'), ops, outputPath: join(folder, `${name}.mp4`), workingDirectory: join(jobs, name), ...more });
  const stop = new AbortController(); await assert.rejects(make([], 'stopped', { signal: stop.signal, onProgress: () => stop.abort() }), { name: 'AbortError' });
  const kept = async () => (await readdir(join(jobs, 'movie-parts'))).sort(); assert.ok((await kept()).every(name => /^[0-9a-f]{64}\.(mp4|m4a)$/.test(name)), 'no partial files');
  const first = await make([op('cut', [[300, 330]])], 'first'), seen = []; assert.equal(first.diagnostics.parts, 4);
  const second = await make([op('cut', [[300, 330]]), op('cut', [[600, 610]])], 'second', { onProgress: share => seen.push(share) });
  assert.deepEqual([second.diagnostics.parts, second.diagnostics.encodedParts], [4, 1]); assert.ok(seen.length && seen.every((share, index) => share <= 1 && share >= (seen[index - 1] ?? 0)));
  assert.deepEqual(await numbers(join(folder, 'second.mp4')), [...(await numbers(join(folder, 'first.mp4'))).filter((_, frame) => frame < 570 || frame >= 580)]);
  const same = await make([op('cut', [[300, 330]])], 'same');
  assert.equal(same.diagnostics.encodedParts, 0); assert.equal(same.diagnostics.reusedMovie, true);
  const original = await readFile(join(folder, 'first.mp4'));
  assert.deepEqual(await readFile(join(folder, 'same.mp4')), original);
  await writeFile(join(folder, 'same.mp4'), 'broken');
  assert.deepEqual(await readFile(join(folder, 'first.mp4')), original, 'snapshots are independent');
  const repaired = await make([op('cut', [[300, 330]])], 'repaired');
  assert.equal(repaired.diagnostics.reusedMovie, false, 'a changed export cannot be a cache hit');
  assert.deepEqual(await readFile(join(folder, 'repaired.mp4')), original);
  const audioOnly = await make([op('cut', [[300, 330]]), op('audio', [[124, 145]], { volume: 0.2 })], 'audioOnly');
  assert.equal(audioOnly.diagnostics.encodedParts, 0, 'volume edits reuse every picture');
  assert.equal(audioOnly.diagnostics.reusedMovie, false, 'a changed soundtrack is mixed again');
  // What an interrupted run left behind goes with the next export.
  const stale = join(jobs, 'movie-parts', `${'0'.repeat(64)}.mp4.x.tmp`); await writeFile(stale, 'x'); await utimes(stale, 1, 1);
  await make([op('cut', [[300, 330]])], 'tidy'); assert.ok(!(await kept()).some(name => name.endsWith('.tmp')));
});

test('vertical Full HD preserves every numbered frame across copied GOPs and a freshly encoded caption', { timeout: 60_000 }, async () => {
  const folder = at('short'); await mkdir(folder);
  const sourcePath = join(folder, 'source.mp4'), previewPath = join(folder, 'review.mp4'), file = { sourcePath, previewPath };
  await run(ffmpegPath, ['-v', 'error', '-i', at('long.mp4'), '-vf', 'scale=1080:1920:flags=neighbor', '-frames:v', '497',
    '-an', '-c:v', 'libx264', '-threads', '4', '-preset', 'ultrafast', '-g', '60', sourcePath]);
  const info = await ingest(sourcePath, previewPath, join(folder, 'thumb.jpg'), { onReview: review => { file.review = review; } });
  assert.deepEqual([info.width, info.height, info.durationFrames], [1080, 1920, 497]);
  const caption = op('subtitle', [[201, 241]], { text: '결합', kind: 'text' }, { x: 0.1, y: 0.05, w: 0.4, h: 0.1 });
  const make = async (name, cut = false) => {
    const outputPath = join(folder, name + '.mp4');
    const result = await renderVideo({ asset: { ...info, id: 'source' }, sourcePath, files: { source: file },
      ops: cut ? [op('cut', [[90, 150]])] : [caption], outputPath, workingDirectory: join(folder, 'jobs', name) });
    const expected = Array.from({ length: 497 }, (_, index) => index).filter(frame => !cut || frame < 90 || frame >= 150);
    assert.deepEqual(await numbers(outputPath), expected);
    const { packets } = JSON.parse(await run(ffprobePath, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts,dts,duration', '-of', 'json', outputPath]));
    const tick = packets[0].duration;
    assert.equal(packets.length, expected.length);
    assert.ok(packets.every((p, i) => p.duration === tick && p.dts === packets[0].dts + i * tick));
    assert.deepEqual(packets.map(p => p.pts).sort((a, b) => a - b), packets.map((_, i) => i * tick));
    return result.diagnostics;
  };
  const first = await make('first');
  if (first.videoEncoder === 'h264_nvenc' && !process.env.VI_PROXY_PRESET) {
    assert.ok(file.review, 'the verified encoder supplied complete groups');
    assert.equal(first.copiedFrames + first.encodedFrames, 497);
    assert.equal(first.encodedFrames, 60);
    const cut = await make('cut', true);
    assert.equal(cut.encodedFrames, 0);
    assert.ok(cut.copiedFrames >= 180);
    await utimes(previewPath, 1, 1);
    const changed = await make('changed');
    assert.equal(changed.copiedFrames, 0, 'a changed review file is never trusted');
    assert.equal(changed.reusedMovie, false);
  } else assert.equal(first.copiedFrames, 0);
});

test('an original without an exact index is written in one run', { timeout: 60_000 }, async () => {
  await run(ffmpegPath, ['-y', '-v', 'error', '-i', at('long.mp4'), '-t', '10', '-c', 'copy', at('stream.ts')]);
  const result = await renderVideo({ asset: { durationFrames: 290, fps: 30, width: 320, height: 180, hasAudio: true, audioOffsetSeconds: 0 }, sourcePath: at('stream.ts'), ops: [], outputPath: at('stream.mp4'), workingDirectory: at('stream', 'job') });
  assert.equal(result.diagnostics.parts, undefined); assert.equal((await numbers(at('stream.mp4'))).length, 290);
});

test('scenes after the end of the sound stay silent, and hundreds of scenes keep their exact length', { timeout: 60_000 }, async () => {
  // The picture runs 26 seconds, the sound only 5: a cut behind it leaves scenes without any sound of their own.
  await run(ffmpegPath, ['-y', '-v', 'error', '-i', at('long.mp4'), '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', at('quiet-end.mp4')]);
  const pauses = op('cut', Array.from({ length: 250 }, (_, index) => [index * 3 + 5, index * 3 + 6])), asset = { durationFrames: 780, fps: 30, width: 320, height: 180, hasAudio: true, audioOffsetSeconds: 0 };
  const result = await renderVideo({ asset, sourcePath: at('quiet-end.mp4'), ops: [pauses], outputPath: at('quiet-end-out.mp4'), workingDirectory: at('quiet-end', 'job') });
  assert.equal(result.durationFrames, 530); assert.equal(result.diagnostics.timelineSegments, 251); assert.ok(result.diagnostics.parts, 'not the fallback');
  await run(ffmpegPath, ['-y', '-v', 'error', '-i', at('quiet-end-out.mp4'), '-vn', '-f', 's16le', '-ac', '1', '-ar', '48000', at('quiet-end.pcm')]);
  const sound = await readFile(at('quiet-end.pcm')), samples = new Int16Array(sound.buffer, sound.byteOffset, sound.length / 2), loudest = (from, to) => samples.subarray(from * 48000, to * 48000).reduce((top, value) => Math.max(top, Math.abs(value)), 0);
  // The first 150 frames carry sound and 49 of them are cut out: 101 frames, 3.4 seconds, are left.
  assert.ok(loudest(0, 3.3) > 1000); assert.equal(loudest(4, 17), 0); assert.ok(Math.abs(samples.length / 48000 - 530 / 30) < 0.05);
});
