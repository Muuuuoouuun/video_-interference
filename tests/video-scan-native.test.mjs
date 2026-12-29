import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath, ingest, run } from '../apps/worker/engine.mjs';
import { measureSoundLevels, soundLevels } from '../apps/worker/video-scan.mjs';
import { findPauses, SILENT } from '../packages/core/silence.mjs';

test('levels belong to the frames they are heard on, also when the sound of the source starts late', { timeout: 240_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'video-interference scan ')); t.after(() => rm(directory, { recursive: true, force: true }));
  // Tone from 1 to 3 s and from 4.5 to 6 s over faint noise. The track is laid half a second later than the picture.
  const source = join(directory, 'source.mov'), proxy = join(directory, 'proxy.mp4');
  await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=8', '-itsoffset', '0.5', '-f', 'lavfi', '-i', "aevalsrc='0.2*sin(2*PI*440*t)*(between(t,1,3)+between(t,4.5,6))+0.0008*(random(0)-0.5)':s=48000:d=7", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', source]);
  const { durationFrames } = await ingest(source, proxy, join(directory, 'thumb.jpg')), levels = await measureSoundLevels(proxy, durationFrames);
  assert.equal(levels.length, durationFrames); assert.ok(levels.every(level => Number.isInteger(level) && level >= SILENT && level <= 0));
  const loud = levels.flatMap((level, frame) => level > -30 ? [frame] : []), near = (value, expected) => assert.ok(Math.abs(value - expected) <= 1, `${value} is not ${expected}`);
  near(loud[0], 45); near(loud.find((frame, index) => index && frame - loud[index - 1] > 5), 150); near(loud.at(-1), 194); assert.ok(levels[80] <= -16 && levels[80] >= -21, 'a sine of 0.2 has an average level of -17 dB, or 3 less through one channel');
  const pauses = findPauses(levels); assert.equal(pauses.length, 3); assert.equal(pauses[0].frameIn, 0); near(pauses[1].frameIn, 109); near(pauses[1].frameOut, 147); assert.equal(pauses[2].frameOut, durationFrames);

  const kept = join(directory, 'sound'), first = await soundLevels({ videoPath: proxy, durationFrames, directory: kept, keep: false });
  assert.deepEqual(first, levels); await assert.rejects(readdir(kept), 'a reader leaves nothing behind');
  await soundLevels({ videoPath: proxy, durationFrames, directory: kept }); assert.equal((await readdir(kept)).length, 1);
  const began = performance.now(); assert.deepEqual(await soundLevels({ videoPath: proxy, durationFrames, directory: kept }), levels); assert.ok(performance.now() - began < 40, 'the second time it is only read');
  await utimes(proxy, 1, 1); await soundLevels({ videoPath: proxy, durationFrames, directory: kept }); assert.equal((await readdir(kept)).length, 2, 'a changed file is measured again');
});
