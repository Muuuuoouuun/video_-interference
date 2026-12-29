import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ffmpegPath, ffprobePath, run } from '../apps/worker/media-process.mjs';
import { joinMovie, movieBytes, planMovie } from '../apps/worker/mp4-join.mjs';

const ENCODER = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-g', '15', '-keyint_min', '15', '-sc_threshold', '0'];
let folder; const at = name => join(folder, name), ffmpeg = (...args) => run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args]);
/** The checksum of every decoded picture, or of every stored packet. */
const decoded = async path => (await run(ffmpegPath, ['-v', 'error', '-i', path, '-map', '0:v:0', '-f', 'framemd5', '-'])).split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split(',').at(-1).trim());
const packets = async (path, stream) => JSON.parse(await run(ffprobePath, ['-v', 'error', '-select_streams', stream, '-show_data_hash', 'md5', '-show_entries', 'packet=pts_time,dts_time,data_hash,flags', '-of', 'json', path])).packets;
const seconds = frame => Math.round(frame / 30 * 1e6) / 1e6;

before(async () => {
  folder = await mkdtemp(join(tmpdir(), 'vi-join-'));
  const pictures = (source, filter, frames, name, encoder = ENCODER) => ffmpeg('-f', 'lavfi', '-i', `${source}=size=320x180:rate=30`, '-vf', filter, '-frames:v', String(frames), ...encoder, at(name));
  await Promise.all([
    // A copy as made at import: pictures and sound in one file, longer than what is used of it.
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000', '-frames:v', '180', '-shortest', ...ENCODER, '-c:a', 'aac', '-movflags', '+faststart', at('copy.mp4')),
    pictures('testsrc2', "trim=start_frame=30,setpts=PTS-STARTPTS,drawbox=x=40:y=120:w=200:h=30:color=black:t=fill", 45, 'caption.mp4'),
    pictures('testsrc2', 'hue=s=0', 7, 'odd.mp4'), pictures('testsrc2', 'null', 30, 'other.mp4', ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-g', '15']),
    ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=700:sample_rate=48000:duration=20', '-ac', '2', '-c:a', 'aac', '-b:a', '192k', at('sound.m4a')),
  ]);
});
after(() => rm(folder, { recursive: true, force: true }));

test('pieces come out bit for bit, every picture on its frame', async () => {
  const pieces = [{ path: at('copy.mp4'), from: 0, to: 30 }, { path: at('caption.mp4') }, { path: at('copy.mp4'), from: 75, to: 120 }, { path: at('odd.mp4') }, { path: at('copy.mp4'), from: 165 }];
  const seen = [], { frames, size } = await joinMovie({ pieces, sound: at('sound.m4a'), outputPath: at('film.mp4'), onProgress: share => seen.push(share) });
  assert.equal(frames, 142); assert.equal((await readFile(at('film.mp4'))).length, size); assert.equal(seen.at(-1), 1);
  const [film, copy, caption, odd] = await Promise.all(['film.mp4', 'copy.mp4', 'caption.mp4', 'odd.mp4'].map(name => decoded(at(name))));
  assert.deepEqual(film, [...copy.slice(0, 30), ...caption, ...copy.slice(75, 120), ...odd, ...copy.slice(165)]);
  const video = await packets(at('film.mp4'), 'v:0'), shown = video.map(packet => Number(packet.pts_time)).sort((left, right) => left - right);
  assert.deepEqual(shown, Array.from({ length: 142 }, (_, frame) => seconds(frame)));
  for (let index = 1; index < video.length; index++) assert.ok(Number(video[index].dts_time) > Number(video[index - 1].dts_time));
  for (const packet of video) assert.ok(Number(packet.dts_time) <= Number(packet.pts_time) + 1e-6);
});

test('the sound is copied and as long as the pictures', async () => {
  await joinMovie({ pieces: [{ path: at('copy.mp4'), from: 15, to: 105 }], sound: at('sound.m4a'), outputPath: at('sounding.mp4') });
  const [sound, copied] = await Promise.all([packets(at('sound.m4a'), 'a:0'), packets(at('sounding.mp4'), 'a:0')]);
  assert.deepEqual(copied.slice(0, 100).map(packet => packet.data_hash), sound.slice(0, 100).map(packet => packet.data_hash)); assert.equal(Number(copied[0].pts_time), Number(sound[0].pts_time));
  const { format, streams } = JSON.parse(await run(ffprobePath, ['-v', 'error', '-show_entries', 'format=duration,start_time:stream=codec_name,width,height,r_frame_rate,avg_frame_rate,duration,channels,sample_rate', '-of', 'json', at('sounding.mp4')]));
  assert.equal(Number(format.duration), 3); assert.equal(Number(format.start_time), 0); assert.deepEqual([streams[0].codec_name, streams[0].width, streams[0].height, streams[0].avg_frame_rate, Number(streams[0].duration)], ['h264', 320, 180, '30/1', 3]);
  assert.deepEqual([streams[1].codec_name, streams[1].channels, streams[1].sample_rate, Number(streams[1].duration)], ['aac', 2, '48000', 3]);
  // A tone that starts at once must not start late or with a click of its own.
  const pcm = async path => { await ffmpeg('-i', path, '-vn', '-t', '1', '-f', 's16le', '-c:a', 'pcm_s16le', at('pcm.raw')); return readFile(at('pcm.raw')); };
  assert.deepEqual(await pcm(at('sounding.mp4')), await pcm(at('sound.m4a')));
});

test('a file that is read without any complaint', async () => {
  await joinMovie({ pieces: [{ path: at('caption.mp4') }, { path: at('copy.mp4'), from: 45, to: 90 }], sound: at('sound.m4a'), outputPath: at('clean.mp4') });
  assert.equal(await run(ffmpegPath, ['-v', 'warning', '-xerror', '-i', at('clean.mp4'), '-f', 'null', '-']), '');
  // Seeking lands on the wanted picture.
  await ffmpeg('-ss', seconds(62).toFixed(6), '-i', at('clean.mp4'), '-frames:v', '1', at('at62.png')); await ffmpeg('-ss', seconds(62).toFixed(6), '-i', at('copy.mp4'), '-frames:v', '1', at('want62.png'));
  assert.deepEqual(await decoded(at('at62.png')), await decoded(at('want62.png')));
});

test('a silent film and a single piece', async () => {
  await joinMovie({ pieces: [{ path: at('odd.mp4') }], outputPath: at('silent.mp4') });
  assert.deepEqual(await decoded(at('silent.mp4')), await decoded(at('odd.mp4'))); assert.deepEqual(await packets(at('silent.mp4'), 'a'), []);
});

test('sound can come in pieces too', async () => {
  await joinMovie({ pieces: [{ path: at('copy.mp4'), from: 0, to: 60 }], sound: [{ path: at('sound.m4a'), from: 0, to: 50 }, { path: at('sound.m4a'), from: 50, to: 97 }], outputPath: at('halves.mp4') });
  await joinMovie({ pieces: [{ path: at('copy.mp4'), from: 0, to: 60 }], sound: [{ path: at('sound.m4a'), from: 0, to: 97 }], outputPath: at('whole.mp4') });
  assert.deepEqual(await readFile(at('halves.mp4')), await readFile(at('whole.mp4')));
});

test('any part of the file can be asked for before it is written', async () => {
  const pieces = [{ path: at('copy.mp4'), from: 0, to: 60 }, { path: at('caption.mp4') }];
  await joinMovie({ pieces, sound: at('sound.m4a'), outputPath: at('ranges.mp4') });
  const file = await readFile(at('ranges.mp4')), plan = await planMovie({ pieces, sound: at('sound.m4a') });
  try {
    assert.equal(plan.size, file.length);
    for (const [start, end] of [[0, 10], [0, plan.size], [plan.head.length - 3, plan.head.length + 5], [plan.head.length, plan.head.length + 1], [70_001, 90_003], [plan.size - 1, plan.size]]) {
      const blocks = []; for await (const block of movieBytes(plan, start, end)) blocks.push(Buffer.from(block));
      assert.ok(Buffer.concat(blocks).equals(file.subarray(start, end)), `${start}–${end}`);
    }
  } finally { await plan.close(); }
});

test('what does not belong together is refused, and nothing is left behind', async () => {
  const film = pieces => joinMovie({ pieces, sound: at('sound.m4a'), outputPath: at('refused.mp4') });
  await assert.rejects(film([{ path: at('copy.mp4'), from: 7, to: 30 }]), /경계/); await assert.rejects(film([{ path: at('copy.mp4'), from: 0, to: 40 }]), /경계/);
  await assert.rejects(film([{ path: at('copy.mp4'), from: 0, to: 600 }]), /경계/); await assert.rejects(film([{ path: at('copy.mp4'), from: 0, to: 15 }, { path: at('other.mp4') }]), /설정이 다른/);
  await assert.rejects(film([]), /장면이 없습니다/); await assert.rejects(film([{ path: at('sound.m4a') }]), /영상이 없는/);
  await assert.rejects(joinMovie({ pieces: [{ path: at('copy.mp4'), from: 0, to: 60 }], sound: [{ path: at('sound.m4a'), from: 0, to: 40 }], outputPath: at('refused.mp4') }), /짧습니다/);
  const broken = await readFile(at('copy.mp4')); await writeFile(at('broken.mp4'), broken.subarray(0, 900)); await assert.rejects(film([{ path: at('broken.mp4'), from: 0, to: 15 }]), /구조|목록/);
  const stop = new AbortController(); stop.abort(); await assert.rejects(joinMovie({ pieces: [{ path: at('copy.mp4'), from: 0, to: 60 }], outputPath: at('refused.mp4'), signal: stop.signal }));
  assert.deepEqual((await readdir(folder)).filter(name => /refused|\.tmp$/.test(name)), []);
});
