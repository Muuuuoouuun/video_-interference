import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ffmpegPath, probe, renderVideo, run } from '../apps/worker/engine.mjs';
import { mixClipAudio, prepareClipMedia } from '../apps/worker/timeline-clips.mjs';
import { soundEffectWav } from '../packages/core/sound-effects.mjs';

const work = await mkdtemp(join(tmpdir(), 'video-interference-clips-')), rate = 48000;
const ffmpeg = args => run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
const at = name => join(work, name);
// Six blue seconds with a quiet 300 Hz tone, and an insert whose brightness counts its own frames.
await Promise.all([
  ffmpeg(['-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=6', '-f', 'lavfi', '-i', 'aevalsrc=0.2*sin(2*PI*300*t)|0.2*sin(2*PI*300*t):s=48000:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', at('base.mp4')]),
  ffmpeg(['-f', 'lavfi', '-i', "nullsrc=s=320x180:r=30:d=2,format=yuv420p,geq=lum='20+N*3':cb=128:cr=128", '-f', 'lavfi', '-i', 'aevalsrc=0.4*sin(2*PI*1500*t):s=48000:d=2', '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', at('counter.mp4')]),
  ffmpeg(['-f', 'lavfi', '-i', 'aevalsrc=if(lt(t\\,1)\\,0\\,0.4*sin(2*PI*1500*t)):s=44100:d=4', '-c:a', 'libmp3lame', '-b:a', '192k', at('song.mp3')]),
]);
const asset = { durationFrames: 180, fps: 30, width: 320, height: 180, hasAudio: true, audioOffsetSeconds: 0 };
const clip = values => ({ id: 'clip', mediaId: 'media', name: '', mediaUrl: '', hasAudio: true, channels: 1, trimIn: 0, volume: 1, originalVolume: 1, fadeIn: 0, fadeOut: 0, ...(values.kind === 'video' ? { region: { x: 0, y: 0, w: 1, h: 1 } } : {}), ...values });

async function pcm(path) {
  const output = at(`${Math.random()}.pcm`);
  await ffmpeg(['-i', path, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 's16le', output]);
  return readFile(output);
}
/** Amplitude of one frequency between two times, so overlapping sounds are measured separately. */
function level(buffer, frequency, start, end) {
  let re = 0, im = 0, count = 0;
  for (let sample = Math.round(start * rate); sample < Math.round(end * rate); sample++, count++) { const value = buffer.readInt16LE(sample * 2) / 32768, angle = 2 * Math.PI * frequency * sample / rate; re += value * Math.cos(angle); im += value * Math.sin(angle); }
  return 2 * Math.hypot(re, im) / count;
}
async function frames(path, numbers) {
  const directory = at(`${Math.random()}`); await (await import('node:fs/promises')).mkdir(directory);
  await ffmpeg(['-i', path, '-vf', `select='${numbers.map(number => `eq(n\\,${number})`).join('+')}'`, '-fps_mode', 'passthrough', join(directory, '%d.png')]);
  return Promise.all(numbers.map(async (_, index) => { const { data, info } = await sharp(join(directory, `${index + 1}.png`)).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return (x, y) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)]; }));
}
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected}, got ${actual}`);
const isBlue = ([red, green, blue]) => blue > 180 && red < 60 && green < 60;

test('switching the same shot between contain and cover changes the cached picture, with no stretching or bleed', async () => {
  const path = at('tall.mp4');
  // A tall red frame with a white square in the middle. Filling a wide
  // canvas must crop the top and bottom without squashing the square.
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=180x320:r=30:d=1,drawbox=x=65:y=135:w=50:h=50:color=white:t=fill',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path]);
  const render = async (fit, whole = false) => {
    const name = whole ? 'entire' : fit, outputPath = at(name + '.mp4');
    const result = await renderVideo({ asset, sourcePath: at('base.mp4'), ops: [], outputPath,
      workingDirectory: at('aspect-jobs', name), ...(whole ? { sceneScoresPath: at('cover-scores.txt') } : {}),
      clips: [clip({ kind: 'video', path, fit, frameIn: 30, frameOut: 60, hasAudio: false, volume: 0 })] });
    assert.ok(!result.diagnostics.reusedMovie);
    return frames(outputPath, [29, 30, 59, 60]);
  };
  const [, contained] = await render('contain');
  assert.ok(isBlue(contained(10, 90)) && contained(160, 90)[1] > 200);
  for (const whole of [false, true]) {
    const [before, first, last, after] = await render('cover', whole);
    assert.ok(isBlue(before(160, 90)) && isBlue(after(160, 90)));
    for (const picture of [first, last]) {
      for (const x of [4, 315]) assert.ok(picture(x, 90)[0] > 200 && picture(x, 90)[1] < 30);
      assert.ok(picture(160, 55)[1] > 200 && picture(160, 35)[1] < 30);
      assert.ok(picture(195, 90)[1] > 200 && picture(215, 90)[1] < 30);
    }
  }
});
/** Each exported frame shows exactly the given frame of a source file; neighbouring source frames differ by more than the tolerance. */
async function samePictures(path, expected) {
  const shown = await frames(path, expected.map(([number]) => number));
  for (const file of new Set(expected.map(item => item[1]))) {
    const items = expected.map((item, index) => [...item, index]).filter(item => item[1] === file), numbers = [...new Set(items.map(item => item[2]))].sort((a, b) => a - b), sources = await frames(at(`${file}.mp4`), numbers);
    for (const [number, , source, index] of items) { const pixel = shown[index](160, 90), wanted = sources[numbers.indexOf(source)](160, 90); pixel.forEach((value, channel) => near(value, wanted[channel], 1.6, `frame ${number} shows ${file} ${source}`)); }
  }
}
const videoPackets = async path => run(ffmpegPath, ['-v', 'error', '-i', path, '-map', '0:v:0', '-c', 'copy', '-f', 'streamhash', '-']);

test('browser-ready files are used as uploaded; others get a local copy the browser can play', async () => {
  await Promise.all([ffmpeg(['-i', at('counter.mp4'), '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', at('old.avi')]), ffmpeg(['-i', at('song.mp3'), '-c:a', 'aac', at('song.m4a')]), ffmpeg(['-f', 'lavfi', '-i', 'color=s=64x64:d=1', '-frames:v', '1', at('still.png')])]);
  const prepare = (name, id) => prepareClipMedia({ uploadPath: at(name), directory: work, id });
  const direct = await prepare('counter.mp4', 'direct');
  assert.deepEqual({ kind: direct.kind, prepared: direct.prepared, path: direct.path, durationFrames: direct.durationFrames, hasAudio: direct.hasAudio, width: direct.width }, { kind: 'video', prepared: 'original', path: at('counter.mp4'), durationFrames: 60, hasAudio: true, width: 320 });
  assert.equal((await prepare('song.m4a', 'm4a')).prepared, 'original');
  const song = await prepare('song.mp3', 'song'), stream = (await probe(song.path)).streams[0];
  assert.deepEqual([song.kind, song.prepared, song.mimeType, stream.codec_name, stream.sample_rate], ['audio', 'converted', 'audio/wav', 'pcm_s16le', '48000']); near(song.durationFrames, 120, 2, 'song length');
  const converted = await prepare('old.avi', 'old'), picture = (await probe(converted.path)).streams[0];
  assert.deepEqual([converted.prepared, picture.codec_name, picture.pix_fmt, converted.durationFrames], ['converted', 'h264', 'yuv420p', 60]);
  await assert.rejects(prepareClipMedia({ uploadPath: new URL(import.meta.url).pathname, directory: work, id: 'text' }), error => error.status === 400);
});

test('sound clips export without touching the picture, at the previewed place and level', async () => {
  const song = await prepareClipMedia({ uploadPath: at('song.mp3'), directory: work, id: 'mix' }), outputPath = at('mixed.mp4');
  // The song is silent for its first second, so 30 skipped frames put the first tone exactly at 2 s.
  await mixClipAudio({ asset, versionPath: at('base.mp4'), durationFrames: 180, outputPath, clips: [clip({ kind: 'audio', path: song.path, channels: song.channels, frameIn: 60, frameOut: 120, trimIn: 30, volume: 0.5, originalVolume: 0.25, fadeOut: 30 })] });
  assert.equal(await videoPackets(outputPath), await videoPackets(at('base.mp4')), 'every encoded picture is byte-identical');
  const sound = await pcm(outputPath);
  near(level(sound, 1500, 1, 1.9), 0, 0.003, 'before the clip'); near(level(sound, 1500, 2.1, 2.9), 0.2, 0.012, 'clip at 50%');
  near(level(sound, 1500, 3.45, 3.55), 0.1, 0.012, 'half way through the fade'); near(level(sound, 1500, 4.1, 5.9), 0, 0.003, 'after the clip');
  near(level(sound, 300, 0.2, 1.9), 0.2, 0.01, 'original before'); near(level(sound, 300, 2.1, 3.9), 0.05, 0.006, 'original lowered to 25%'); near(level(sound, 300, 4.1, 5.8), 0.2, 0.01, 'original restored');
  const onset = Array.from({ length: 200 }, (_, index) => 1.95 + index * 0.0005).find(time => level(sound, 1500, time, time + 0.004) > 0.05);
  near(onset, 2, 0.012, 'the clip starts on its frame');
  const audio = (await probe(outputPath)).streams.find(stream => stream.codec_type === 'audio'); near(Number(audio.duration), 6, 0.03, 'sound length');
});

test('a version without sound still gets the music', async () => {
  await ffmpeg(['-i', at('base.mp4'), '-an', '-c:v', 'copy', at('silent.mp4')]);
  const song = await prepareClipMedia({ uploadPath: at('song.mp3'), directory: work, id: 'silent' });
  await mixClipAudio({ asset, versionPath: at('silent.mp4'), durationFrames: 180, outputPath: at('scored.mp4'), clips: [clip({ kind: 'audio', path: song.path, channels: song.channels, frameIn: 0, frameOut: 118 })] });
  const sound = await pcm(at('scored.mp4')); near(level(sound, 1500, 1.2, 3.8), 0.4, 0.02, 'music level'); near(level(sound, 1500, 4.2, 5.8), 0, 0.003, 'silence after');
});

test('a short effect starts on its sample, a muted cover keeps the base sound, and replacing it switches only that range', async () => {
  const effectPath = at('click.wav'), samples = soundEffectWav('click');
  await writeFile(effectPath, Buffer.from(samples));
  const sound = clip({ id: 'click', kind: 'audio', path: effectPath, frameIn: 31, frameOut: 36 });
  const cover = clip({ id: 'cover', kind: 'video', path: at('counter.mp4'), frameIn: 65, frameOut: 96, volume: 0 });
  const exportWith = async (picture, file) => {
    const outputPath = at(file + '.mp4');
    const result = await renderVideo({ asset, sourcePath: at('base.mp4'), ops: [], outputPath,
      workingDirectory: at('cue-jobs', file), clips: [sound, picture] });
    const track = (await probe(outputPath)).streams.find(stream => stream.codec_type === 'audio');
    near(Number(track.start_time), 0, 1 / rate, 'no audio offset');
    near(Number(track.duration), 6, 0.001, 'no missing audio packet');
    return { data: await pcm(outputPath), result, outputPath };
  };
  const first = await exportWith(cover, 'cover');
  const before = await pcm(at('base.mp4')), wave = new Int16Array(samples, 44);
  let best = { lag: Infinity, energy: 0 };
  for (let lag = -1600; lag <= 1600; lag++) {
    let energy = 0;
    for (let i = 0; i < 1100; i++) {
      const offset = 2 * (31 * 1600 + lag + i);
      energy += wave[i] * (first.data.readInt16LE(offset) - before.readInt16LE(offset));
    }
    if (energy > best.energy) best = { lag, energy };
  }
  assert.ok(Math.abs(best.lag) <= 1, `click moved ${best.lag} samples`);
  near(level(first.data, 300, 2.4, 3), 0.2, 0.015, 'base kept');
  near(level(first.data, 1500, 2.4, 3), 0, 0.003, 'no hidden overlay sound');
  const replacement = await exportWith({ ...cover, volume: 1, originalVolume: 0 }, 'replaced');
  assert.equal(replacement.result.diagnostics.encodedParts, 0, 'changing the mix reuses the picture');
  near(level(replacement.data, 300, 2.4, 3), 0, 0.003, 'original muted only during replacement');
  near(level(replacement.data, 1500, 2.4, 3), 0.4, 0.02, 'replacement audible');
  near(level(replacement.data, 300, 3.21, 3.5), 0.2, 0.015, 'original returns');
  const [left, start, end, right] = await frames(first.outputPath, [64, 65, 95, 96]);
  assert.deepEqual([left, start, end, right].map(pixel => isBlue(pixel(160, 90))), [true, false, false, true]);
});

test('video clips cover exactly their frames, show the trimmed content and respect their place', async () => {
  const outputPath = at('covered.mp4');
  await renderVideo({ asset, sourcePath: at('base.mp4'), ops: [], outputPath, workingDirectory: at('covered'), clips: [
    clip({ kind: 'video', path: at('counter.mp4'), frameIn: 45, frameOut: 75, trimIn: 20, volume: 1 }),
    clip({ kind: 'video', path: at('counter.mp4'), frameIn: 100, frameOut: 140, hasAudio: false, region: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } }),
  ] });
  const [before, first, middle, last, after, corner] = await frames(outputPath, [44, 45, 60, 74, 75, 120]);
  assert.ok(isBlue(before(160, 90)), `frame 44 is still the original: ${before(160, 90)}`); assert.ok(isBlue(after(160, 90)), `frame 75 is the original again: ${after(160, 90)}`);
  // Limited-range luma 20+3N shown as full-range grey; one source frame is about 3.5 levels.
  const grey = number => (20 + number * 3 - 16) * 255 / 219;
  for (const [pixel, number] of [[first, 20], [middle, 35], [last, 49]]) near(pixel(160, 90)[1], grey(number), 1.7, `source frame ${number}`);
  assert.ok(isBlue(corner(60, 40)), 'the original stays visible beside a small clip'); near(corner(240, 135)[1], grey(20), 1.7, 'the small clip sits bottom right');
  const sound = await pcm(outputPath); near(level(sound, 1500, 1.6, 2.4), 0.4, 0.02, 'the clip brings its own sound'); near(level(sound, 1500, 3.4, 4.6), 0, 0.003, 'a silent clip adds none');
});

test('clips land on the edited timeline, after cuts', async () => {
  const outputPath = at('cut.mp4'), ops = [{ id: 'cut', type: 'cut', sourceRanges: [{ frameIn: 30, frameOut: 90 }], params: {} }];
  const result = await renderVideo({ asset, sourcePath: at('base.mp4'), ops, outputPath, workingDirectory: at('cut'), clips: [clip({ kind: 'video', path: at('counter.mp4'), frameIn: 60, frameOut: 90 })] });
  assert.equal(result.durationFrames, 120);
  const [before, first] = await frames(outputPath, [59, 60]); assert.ok(isBlue(before(160, 90))); near(first(160, 90)[1], (20 - 16) * 255 / 219, 1.7, 'first clip frame');
});

test.after(() => rm(work, { recursive: true, force: true }));

test('inserted videos push the rest back: every frame and sound lands on its previewed place', async () => {
  // The base counts its own frames too, so a scene that moved is told apart from one that did not.
  await ffmpeg(['-f', 'lavfi', '-i', "nullsrc=s=320x180:r=30:d=6,format=yuv420p,geq=lum='40+mod(N*7\\,180)':cb=140:cr=120", '-f', 'lavfi', '-i', 'aevalsrc=0.2*sin(2*PI*(300+200*gte(t\\,2))*t)|0.2*sin(2*PI*(300+200*gte(t\\,2))*t):s=48000:d=6', '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', at('count.mp4')]);
  const picture = { kind: 'video', path: at('counter.mp4'), originalVolume: 1 }, outputPath = at('joined.mp4');
  const result = await renderVideo({ asset, sourcePath: at('count.mp4'), ops: [], outputPath, workingDirectory: at('joined'), clips: [
    clip({ ...picture, id: 'intro', insertAt: 0, frameIn: 0, frameOut: 15, hasAudio: false }), clip({ ...picture, id: 'a', insertAt: 60, frameIn: 75, frameOut: 105, trimIn: 10 }),
    clip({ ...picture, id: 'b', insertAt: 60, frameIn: 105, frameOut: 120, trimIn: 40, hasAudio: false }), clip({ ...picture, id: 'end', insertAt: 180, frameIn: 240, frameOut: 260, hasAudio: false }),
    clip({ kind: 'audio', id: 'song', path: at('song.mp3'), frameIn: 90, frameOut: 150, trimIn: 30, volume: 0.5, originalVolume: 0.5 }),
  ] });
  assert.equal(result.durationFrames, 260);
  await samePictures(outputPath, [[0, 'counter', 0], [14, 'counter', 14], [15, 'count', 0], [74, 'count', 59], [75, 'counter', 10], [104, 'counter', 39], [105, 'counter', 40], [119, 'counter', 54], [120, 'count', 60], [239, 'count', 179], [240, 'counter', 0], [259, 'counter', 19]]);
  const sound = await pcm(outputPath), quiet = (from, to, message) => { near(level(sound, 300, from, to), 0, 0.004, `${message} 300 Hz`); near(level(sound, 500, from, to), 0, 0.004, `${message} 500 Hz`); };
  quiet(0.02, 0.48, 'under the first insert'); quiet(2.52, 3.98, 'under the inserts in the middle'); quiet(8.02, 8.64, 'behind the end');
  near(level(sound, 300, 0.55, 2.45), 0.2, 0.01, 'scenes before the cut'); near(level(sound, 500, 5.1, 7.9), 0.2, 0.01, 'scenes behind the cut'); near(level(sound, 500, 4.05, 4.95), 0.1, 0.008, 'the original is lowered under the song');
  near(level(sound, 300, 4.05, 7.9), 0, 0.004, 'no sound from before the cut comes back'); near(level(sound, 1500, 2.55, 2.95), 0.4, 0.02, 'the insert brings its own sound'); near(level(sound, 1500, 3.6, 4.9), 0.2, 0.02, 'music runs on over the cut');
});

test('a video inserted into an edited version waits for the edit: cuts, speed and subtitles stay where they were', async () => {
  const outputPath = at('edited-joined.mp4'), ops = [{ id: 'op', type: 'cut', sourceRanges: [{ frameIn: 30, frameOut: 60 }], params: {} }];
  const result = await renderVideo({ asset, sourcePath: at('count.mp4'), ops, outputPath, workingDirectory: at('edited-joined'), clips: [clip({ kind: 'video', path: at('counter.mp4'), id: 'a', insertAt: 30, frameIn: 30, frameOut: 50, hasAudio: false })] });
  assert.equal(result.durationFrames, 170);
  await samePictures(outputPath, [[29, 'count', 29], [30, 'counter', 0], [49, 'counter', 19], [50, 'count', 60], [169, 'count', 179]]);
});
