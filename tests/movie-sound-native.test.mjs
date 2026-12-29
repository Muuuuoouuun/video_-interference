import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath, run } from '../apps/worker/media-process.mjs';
import { MOVIE_SOUND, soundPieces, writeSound } from '../apps/worker/movie-sound.mjs';
import { joinMovie } from '../apps/worker/mp4-join.mjs';

const work = await mkdtemp(join(tmpdir(), 'movie sound-')), at = (...names) => join(work, ...names), SECONDS = 50, SAMPLES = SECONDS * 48_000;
test.after(() => rm(work, { recursive: true, force: true }));
// Speech-like: a voice of many overtones that comes and goes, with hiss under it, different on both sides.
await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `aevalsrc='0.35*sin(2*PI*140*t+2*sin(2*PI*3*t))*pow(sin(PI*1.7*t),2)+0.12*sin(2*PI*2300*t)*pow(sin(PI*4.1*t),8)|0.3*sin(2*PI*150*t)*pow(sin(PI*1.3*t),2)':s=48000:d=${SECONDS}`, '-f', 'lavfi', '-i', `anoisesrc=r=48000:a=0.01:seed=7:d=${SECONDS}`, '-filter_complex', '[0:a][1:a]amix=inputs=2:duration=first:normalize=0', '-c:a', 'pcm_f32le', at('voice.wav')]);
await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=size=64x64:rate=30:duration=${SECONDS}`, '-c:v', 'libx264', '-preset', 'ultrafast', at('black.mp4')]);
const mix = (key, directory, { filters = ['[0:a]anull[out]'], ...more } = {}) => writeSound({ args: ['-i', at('voice.wav')], filters, label: 'out', samples: SAMPLES, key, tool: 'x', directory, ...more });
const heard = async path => { const raw = `${path}.raw`; await run(ffmpegPath, ['-y', '-v', 'error', '-i', path, '-vn', '-f', 'f32le', '-ar', '48000', '-ac', '2', raw]); const data = await readFile(raw); return new Float32Array(data.buffer, data.byteOffset, data.length >> 2); };

test('pieces cover every packet once and overlap only in what is thrown away', () => {
  for (const samples of [1, 1024, 1600, 719_872, 1_100_000, SAMPLES, 28_800_000]) {
    const pieces = soundPieces(samples); assert.equal(pieces[0].from, 0); assert.equal(pieces.at(-1).to, Math.ceil(samples / 1024) + 1); assert.equal(pieces.at(-1).end, samples);
    pieces.forEach((piece, index) => { assert.ok(piece.to > piece.from && piece.start <= piece.from * 1024 && piece.end > piece.start); if (index) assert.equal(piece.from, pieces[index - 1].to); if (index > 1) assert.ok(piece.from * 1024 - piece.start >= 96_000, 'two seconds of run-in'); });
  }
});

test('sound from pieces is as good as from one encoder, also at the joints', { timeout: 240_000 }, async () => {
  const folder = at('a'); await mkdir(folder); const shares = [], { sound, encoded } = await mix('a'.repeat(64), folder, { onProgress: share => shares.push(share) });
  assert.equal(sound.length, soundPieces(SAMPLES).length); assert.ok(sound.length > 2); assert.equal(encoded, sound.length); assert.equal(shares.at(-1), 1);
  await joinMovie({ pieces: [{ path: at('black.mp4') }], sound, outputPath: at('joined.mp4') }); await run(ffmpegPath, ['-y', '-v', 'error', '-i', at('voice.wav'), ...MOVIE_SOUND, at('whole.m4a')]);
  const [voice, joined, whole] = await Promise.all(['voice.wav', 'joined.mp4', 'whole.m4a'].map(name => heard(at(name)))); assert.ok(Math.abs(joined.length - SAMPLES * 2) <= 4096, `${joined.length}`);
  const error = (sound, from, to) => { let sum = 0; for (let index = from * 2; index < to * 2; index++) sum += (sound[index] - voice[index]) ** 2; return 10 * Math.log10(sum / (to - from) / 2 + 1e-12); };
  assert.ok(error(joined, 4096, SAMPLES - 4096) < error(whole, 4096, SAMPLES - 4096) + 0.5);
  for (const { from } of soundPieces(SAMPLES).slice(1)) { const place = (from - 1) * 1024, [mine, one] = [joined, whole].map(sound => error(sound, place - 1024, place + 8192)); assert.ok(mine < one + 3, `at a joint ${mine.toFixed(1)} dB, one encoder ${one.toFixed(1)} dB`); }
});

test('only what sounds different is encoded again, and a stop leaves nothing half made', { timeout: 240_000 }, async () => {
  const folder = at('b'); await mkdir(folder); const first = await mix('a'.repeat(64), folder);
  // The same mix is not even mixed: a filter that does not exist would fail.
  assert.deepEqual([(await mix('a'.repeat(64), folder, { filters: ['[0:a]nonsense[out]'] })).encoded, (await mix('b'.repeat(64), folder)).encoded], [0, 0]);
  // A sound laid in at 20 s is heard in one piece, or in two where it lies in the run-in of the next.
  const laid = await mix('c'.repeat(64), folder, { filters: ["[0:a]volume='if(between(t,20,20.4),0.3,1)':eval=frame[out]"] }); assert.equal(laid.encoded, 1);
  assert.deepEqual(laid.sound.filter((piece, index) => piece.path !== first.sound[index].path).length, 1);
  const before = (await readdir(folder)).sort(), stop = new AbortController(); setTimeout(() => stop.abort(), 60);
  await assert.rejects(mix('d'.repeat(64), folder, { filters: ['[0:a]volume=0.5[out]'], signal: stop.signal }), { name: 'AbortError' }); const after = (await readdir(folder)).sort();
  assert.ok(after.every(name => !name.endsWith('.tmp'))); assert.ok(!after.includes(`${'d'.repeat(64)}.json`)); assert.ok(before.every(name => after.includes(name)));
  await assert.rejects(mix('e'.repeat(64), folder, { filters: ['[0:a]nonsense[out]'] }), /nonsense|No such filter/); await assert.rejects(mix('f'.repeat(64), folder, { filters: ['[0:a]atrim=duration=30[out]'] }), /소리의 길이/);
});
