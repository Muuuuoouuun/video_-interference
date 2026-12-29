import { workerUrl } from './worker-url.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegPath, ffprobePath, run } from '../apps/worker/engine.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const pause = ms => new Promise(done => setTimeout(done, ms));

await test('clips are laid, saved as one list and combined only on request', { timeout: 120_000 }, async t => {
  const storage = await mkdtemp(join(tmpdir(), 'video-interference-clips-'));
  const make = (name, ...args) => run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...args, join(storage, name)]);
  await Promise.all([
    make('sample.mp4', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=13', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=13', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'),
    make('song.mp3', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=4', '-ac', '2'),
    make('broll.mp4', '-f', 'lavfi', '-i', 'color=c=red:size=160x90:rate=30:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'),
  ]);
  const child = spawn(process.execPath, ['apps/worker/server.mjs'], { cwd: root, env: { ...process.env, PORT: '0', VI_STORAGE_ROOT: storage, VI_SAMPLE_PATH: join(storage, 'sample.mp4'), ANTHROPIC_API_KEY: '', ANTHROPIC_MODEL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(async () => { child.kill('SIGTERM'); await new Promise(done => { child.once('exit', done); setTimeout(() => { child.kill('SIGKILL'); done(); }, 2000).unref(); }); await rm(storage, { recursive: true, force: true }); });
  const base = await workerUrl(child);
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
  const repeated = await send('배경 음악.mp3', await readFile(join(storage, 'song.mp3')));
  assert.equal(repeated.value.id, song.value.id, 'reusing the same sound keeps one validated source');
  assert.equal((await state()).clipMedia.length, 1);
  assert.equal((await readdir(join(storage, 'media'))).length, before, 'no duplicate original or converted file');
  assert.equal((await send('배경 음악.mp3', Buffer.from('not the same take'))).status, 400);
  assert.equal((await send('notes.mp3', Buffer.from('not music'))).status, 400);
  assert.equal((await readdir(join(storage, 'media'))).length, before, 'a refused file leaves nothing behind');

  const clip = { id: 'clip_a', mediaId: song.value.id, versionId: version.id, startFrame: 60, trimIn: 0, durationFrames: 120, volume: 1, originalVolume: 0.2, fadeIn: 0, fadeOut: 15, createdAt: new Date().toISOString() };
  const save = (clips, revision) => request('/api/clips', 'PUT', { clips, revision });
  const saved = await save([clip], 0);
  assert.equal(saved.status, 200); assert.deepEqual(saved.value, { clips: [clip], clipRevision: 1 });
  assert.equal((await save([], 0)).status, 409, 'a second window with an old list cannot overwrite this one');
  for (const [reason, bad] of [
    ['duplicate id', [clip, clip]], ['unknown file', [{ ...clip, mediaId: 'clipmedia_none' }]], ['past the file', [{ ...clip, trimIn: 60 }]], ['past the video', [{ ...clip, startFrame: 390 }]],
    ['too loud', [{ ...clip, volume: 2 }]], ['bad id', [{ ...clip, id: '../x' }]], ['picture box on sound', [{ ...clip, region: { x: 0, y: 0, w: 1, h: 1 } }]], ['sound between scenes', [{ ...clip, insert: true }]], ['too many', Array.from({ length: 41 }, (_, index) => ({ ...clip, id: `clip_${index}` }))], ['not a list', 'x'],
  ]) assert.equal((await save(bad, 1)).status, 400, reason);
  assert.deepEqual((await state()).clips, [clip], 'refused lists change nothing');

  // Sound only: the picture stream is copied, so it is the same bytes as the version.
  const packets = async path => (await run(ffmpegPath, ['-v', 'error', '-i', path, '-map', '0:v', '-c', 'copy', '-f', 'md5', '-'])).trim();
  assert.equal((await request('/api/clip-render', 'POST', { versionId: version.id, revision: 0 })).status, 409, 'never render stale clips');
  assert.equal((await request('/api/clip-render', 'POST', { versionId: version.id, revision: '1' })).status, 400);
  const started = await request('/api/clip-render', 'POST', { versionId: version.id, revision: 1 });
  assert.equal(started.status, 202); assert.equal(started.value.mode, 'audio');
  const watched = (await request(`/api/clip-render?watch=${started.value.id}`)).value;
  assert.equal(watched.id, started.value.id);
  const sound = watched.status === 'running' ? await finished() : watched;
  assert.equal(sound.status, 'completed', sound.error);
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

  // Cancel leaves the finished file alone, and feedback exports never carry clips.
  assert.equal((await request('/api/clip-render', 'DELETE')).status, 409);
  await request('/api/clip-render', 'POST', { versionId: version.id });
  assert.equal((await request('/api/clip-render', 'DELETE')).status, 202); assert.equal((await finished()).status, 'canceled');
  const exported = await request('/api/feedback-exports', 'POST', { versionId: version.id });
  assert.equal(exported.status, 200);
  const manifest = await (await fetch(`${base}${exported.value.manifestUrl}`)).text();
  assert.doesNotMatch(manifest, /배경 음악|broll|clip_/);
});
