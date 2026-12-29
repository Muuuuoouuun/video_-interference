import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegPath, ffprobePath, run } from '../apps/worker/engine.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const base = 'http://127.0.0.1:4327';
const pause = ms => new Promise(done => setTimeout(done, ms));

await test('clips are laid, saved as one list and combined only on request', { timeout: 120_000 }, async t => {
  const storage = await mkdtemp(join(tmpdir(), 'video-interference-clips-'));
  const make = (name, ...args) => run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args, join(storage, name)]);
  await Promise.all([
    make('sample.mp4', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=13', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=13', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'),
    make('song.mp3', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=4', '-ac', '2'),
    make('broll.mp4', '-f', 'lavfi', '-i', 'color=c=red:size=160x90:rate=30:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'),
  ]);
  const child = spawn(process.execPath, ['apps/worker/server.mjs'], { cwd: root, env: { ...process.env, PORT: '4327', VI_STORAGE_ROOT: storage, VI_SAMPLE_PATH: join(storage, 'sample.mp4'), ANTHROPIC_API_KEY: '', ANTHROPIC_MODEL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', chunk => { log += chunk; }); child.stderr.on('data', chunk => { log += chunk; });
  t.after(async () => { child.kill('SIGTERM'); await new Promise(done => { child.once('exit', done); setTimeout(() => { child.kill('SIGKILL'); done(); }, 2000).unref(); }); await rm(storage, { recursive: true, force: true }); });
  for (let attempt = 0; ; attempt++) {
    if (child.exitCode !== null || attempt === 600) throw new Error(`worker failed: ${log}`);
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await pause(100);
  }
  const request = async (path, method = 'GET', value) => {
    const response = await fetch(`${base}${path}`, { method, ...(value === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }) });
    return { status: response.status, value: await response.json() };
  };
  const state = async () => (await request('/api/state')).value;
  const send = async (name, bytes) => { const response = await fetch(`${base}/api/clip-media`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, body: bytes }); return { status: response.status, value: await response.json() }; };
  const finished = async () => { for (let attempt = 0; attempt < 300; attempt++) { const { value } = await request('/api/clip-render'); if (value.status !== 'running') return value; await pause(100); } throw new Error('clip render did not finish'); };

  const first = await state(), version = first.versions[0];
  assert.deepEqual([first.clips, first.clipMedia, first.clipRevision, first.clipRender], [[], [], 0, null]);
  assert.equal((await request('/api/clip-render', 'POST', { versionId: version.id })).status, 409, 'nothing to combine yet');

  const song = await send('배경 음악.mp3', await readFile(join(storage, 'song.mp3')));
  assert.equal(song.status, 201); assert.deepEqual([song.value.kind, song.value.name, song.value.prepared, song.value.durationFrames], ['audio', '배경 음악.mp3', 'converted', 120], 'compressed sound is unpacked once for exact seeking');
  const range = await fetch(`${base}${song.value.mediaUrl}`, { headers: { range: 'bytes=0-9' } });
  assert.equal(range.status, 206, 'the browser can seek in the uploaded file'); await range.arrayBuffer();
  const before = (await readdir(join(storage, 'media'))).length;
  assert.equal((await send('notes.mp3', Buffer.from('not music'))).status, 400);
  assert.equal((await readdir(join(storage, 'media'))).length, before, 'a refused file leaves nothing behind');

  const clip = { id: 'clip_a', mediaId: song.value.id, versionId: version.id, startFrame: 60, trimIn: 0, durationFrames: 120, volume: 1, originalVolume: 0.2, fadeIn: 0, fadeOut: 15, createdAt: new Date().toISOString() };
  const save = (clips, revision) => request('/api/clips', 'PUT', { clips, revision });
  const saved = await save([clip], 0);
  assert.equal(saved.status, 200); assert.deepEqual(saved.value, { clips: [clip], clipRevision: 1 });
  assert.equal((await save([], 0)).status, 409, 'a second window with an old list cannot overwrite this one');
  for (const [reason, bad] of [
    ['duplicate id', [clip, clip]], ['unknown file', [{ ...clip, mediaId: 'clipmedia_none' }]], ['past the file', [{ ...clip, trimIn: 60 }]], ['past the video', [{ ...clip, startFrame: 390 }]],
    ['too loud', [{ ...clip, volume: 2 }]], ['bad id', [{ ...clip, id: '../x' }]], ['picture box on sound', [{ ...clip, region: { x: 0, y: 0, w: 1, h: 1 } }]], ['sound between scenes', [{ ...clip, insert: true }]], ['an effect nobody knows', [{ ...clip, mediaId: 'effect_none' }]], ['too many', Array.from({ length: 201 }, (_, index) => ({ ...clip, id: `clip_${index}` }))], ['not a list', 'x'],
  ]) assert.equal((await save(bad, 1)).status, 400, reason);
  assert.deepEqual((await state()).clips, [clip], 'refused lists change nothing');

  // Sound only: the picture stream is copied, so it is the same bytes as the version.
  const packets = async path => (await run(ffmpegPath, ['-v', 'error', '-i', path, '-map', '0:v', '-c', 'copy', '-f', 'md5', '-'])).trim();
  const started = await request('/api/clip-render', 'POST', { versionId: version.id });
  assert.equal(started.status, 202); assert.equal(started.value.mode, 'audio');
  const sound = await finished(); assert.equal(sound.status, 'completed', sound.error);
  const fetched = async url => { const path = join(storage, `check-${Math.random()}.mp4`); await writeFile(path, Buffer.from(await (await fetch(`${base}${url}`)).arrayBuffer())); return path; };
  assert.equal(await packets(await fetched(sound.mediaUrl)), await packets(await fetched(version.mediaUrl)));
  const download = await fetch(`${base}${sound.mediaUrl}?download=1`); assert.match(decodeURIComponent(download.headers.get('content-disposition')), /_v1_완성본\.mp4/); await download.arrayBuffer();

  // With a picture clip the file is encoded once, and the earlier combined file is replaced.
  const broll = await send('broll.mp4', await readFile(join(storage, 'broll.mp4')));
  assert.deepEqual([broll.value.kind, broll.value.hasAudio, broll.value.width], ['video', false, 160]);
  const picture = { ...clip, id: 'clip_b', mediaId: broll.value.id, startFrame: 30, durationFrames: 60, originalVolume: 1, fadeOut: 0, region: { x: 0, y: 0, w: 1, h: 1 } };
  const appended = { ...picture, id: 'clip_c', startFrame: version.durationFrames, insert: true };
  assert.equal((await save([{ ...picture, startFrame: version.durationFrames }], 1)).status, 400, 'only an insert can stand behind the last scene');
  assert.deepEqual((await save([clip, picture, appended], 1)).value, { clips: [clip, picture, appended], clipRevision: 2 });
  assert.equal((await request('/api/clip-render', 'POST', { versionId: version.id })).value.mode, 'video');
  assert.equal((await request('/api/clip-render', 'POST', { versionId: version.id })).status, 409, 'one at a time');
  assert.equal((await save([picture, clip], 2)).status, 200, 'clips stay editable while a file is made');
  const video = await finished(); assert.equal(video.status, 'completed', video.error);
  const path = await fetched(video.mediaUrl), probe = JSON.parse((await run(ffprobePath, ['-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'json', path])));
  assert.equal(Number(probe.streams[0].nb_read_frames), version.durationFrames + 60, 'the file is longer by the inserted video');
  assert.equal((await fetch(`${base}${sound.mediaUrl}`)).status, 404);

  // A built-in effect needs no upload, and an image is laid like a video. Both are in the file, and an effect is brought in once.
  await writeFile(join(storage, 'logo.png'), await (await import('sharp')).default({ create: { width: 90, height: 60, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer());
  const logo = await send('로고.png', await readFile(join(storage, 'logo.png'))); assert.deepEqual([logo.status, logo.value.kind, logo.value.width, logo.value.hasAudio], [201, 'image', 90, false]);
  const effect = { ...clip, id: 'clip_d', mediaId: 'effect_ding', startFrame: 10, durationFrames: 51, fadeOut: 0, originalVolume: 1 }, sticker = { ...picture, id: 'clip_e', mediaId: logo.value.id, startFrame: 20, durationFrames: 300, region: { x: 0.7, y: 0.7, w: 0.25, h: 0.25 } };
  assert.equal((await save([effect, { ...effect, id: 'clip_f', startFrame: 100 }, sticker], 3)).status, 200); const shown = await state(), ding = shown.clipMedia.filter(media => media.effect === 'ding'); assert.deepEqual(ding.map(media => [media.id, media.name, media.prepared]), [['effect_ding', '딩', 'builtin']]);
  const ringing = await fetch(`${base}${ding[0].mediaUrl}`); assert.deepEqual([ringing.status, ringing.headers.get('content-type'), (await ringing.arrayBuffer()).byteLength], [200, 'audio/wav', 44 + ding[0].durationFrames * 1600 * 4]);
  assert.equal((await request('/api/clip-render', 'POST', { versionId: version.id })).status, 202); const layered = await finished(); assert.equal(layered.status, 'completed', layered.error);
  assert.equal((await save([picture, clip], 4)).status, 200);

  // Cancel leaves the finished file alone, and feedback exports never carry clips.
  assert.equal((await request('/api/clip-render', 'DELETE')).status, 409);
  await request('/api/clip-render', 'POST', { versionId: version.id });
  assert.equal((await request('/api/clip-render', 'DELETE')).status, 202); assert.equal((await finished()).status, 'canceled');
  const exported = await request('/api/feedback-exports', 'POST', { versionId: version.id });
  assert.equal(exported.status, 200);
  const manifest = await (await fetch(`${base}${exported.value.manifestUrl}`)).text();
  assert.doesNotMatch(manifest, /배경 음악|broll|clip_/);
});
