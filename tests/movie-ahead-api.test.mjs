import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffmpegPath, probe, run } from '../apps/worker/engine.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url))), base = 'http://127.0.0.1:4346';
const pause = ms => new Promise(done => setTimeout(done, ms));

await test('the MP4 of the version on screen is prepared while nobody needs the computer', { timeout: 300_000 }, async t => {
  const storage = await mkdtemp(join(tmpdir(), 'video-interference-ahead-')), folder = join(storage, 'jobs', 'movie-parts');
  await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=40', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(storage, 'sample.mp4')]);
  let child, log = '';
  const start = async () => {
    child = spawn(process.execPath, ['apps/worker/server.mjs'], { cwd: root, env: { ...process.env, PORT: '4346', VI_STORAGE_ROOT: storage, VI_SAMPLE_PATH: join(storage, 'sample.mp4'), ANTHROPIC_API_KEY: '', ANTHROPIC_MODEL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => { log += chunk; }); child.stderr.on('data', chunk => { log += chunk; });
    for (let attempt = 0; ; attempt++) {
      if (child.exitCode !== null || attempt === 600) throw new Error(`worker failed: ${log}`);
      try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* starting */ }
      await pause(100);
    }
  };
  const stop = async () => { const gone = new Promise(done => child.once('exit', done)), timer = setTimeout(() => child.kill('SIGKILL'), 5000); child.kill('SIGTERM'); const code = await gone; clearTimeout(timer); return code; };
  t.after(async () => { if (child?.exitCode === null) await stop(); await rm(storage, { recursive: true, force: true }); });
  const request = async (path, method = 'GET', value) => { const response = await fetch(`${base}${path}`, { method, ...(value === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }) }); return { status: response.status, value: await response.json() }; };
  const ok = async (...input) => { const result = await request(...input); assert.ok(result.status < 300, `${input[0]}: ${JSON.stringify(result.value).slice(0, 300)}`); return result.value; };
  const until = async (check, what) => { for (let attempt = 0; attempt < 3000; attempt++) { const value = await check(); if (value) return value; await pause(20); } assert.fail(`never happened: ${what}. ${JSON.stringify(await ok('/api/movie-ahead'))} ${log}`); };
  const ready = () => until(async () => (await ok('/api/movie-ahead')).state === 'ready', 'ready');
  const unfinished = async () => (await readdir(folder).catch(() => [])).filter(name => name.endsWith('.tmp'));
  const movie = async versionId => {
    const { id } = await ok('/api/clip-render', 'POST', { versionId }), record = await until(async () => { const now = await ok('/api/clip-render'); return now.status !== 'running' && now; }, 'the export ends');
    assert.equal(record.status, 'completed', record.error); return { ...record, work: JSON.parse(await readFile(join(storage, 'jobs', id, 'render-diagnostics.json'), 'utf8')) };
  };
  const active = state => state.project.activeVersionId, range = (frameIn, frameOut) => [{ frameIn, frameOut }];

  await start(); let state = await ok('/api/state');
  assert.deepEqual(await ok('/api/movie-ahead'), { on: true, state: 'none', share: 0 }, 'an original has no MP4 to make');
  state = await ok('/api/edits', 'POST', { versionId: active(state), add: [{ type: 'cut', ranges: range(100, 200) }, { type: 'subtitle', ranges: range(300, 420), text: '미리 만든 자막' }] });
  await ready(); assert.equal((await ok('/api/pulse')).movie.state, 'ready', 'the page hears of it with its usual question');
  const first = await movie(active(state)); assert.ok(first.work.parts > 0 && first.work.copiedFrames > 0);
  assert.deepEqual([first.work.encodedParts, first.work.encodedSounds], [0, 0], 'nothing was left to encode when the MP4 was asked for');

  // An export right after an edit makes the rest itself, and what comes out is just as complete.
  state = await ok('/api/edits', 'POST', { versionId: active(state), add: [{ type: 'subtitle', ranges: range(500, 1000), text: '방금 쓴 자막' }] });
  const second = await movie(active(state)); assert.ok(second.work.encodedParts > 0);
  // The same while the encoder is at work: its part is waited for or made again, never half used.
  state = await ok('/api/edits', 'POST', { versionId: active(state), add: [{ type: 'speed', ranges: range(200, 280), factor: 0.25 }] });
  await until(async () => (await unfinished()).length > 0, 'an encoder at work'); const third = await movie(active(state));
  assert.deepEqual(await unfinished(), []);
  const { streams: [picture] } = await probe(join(storage, 'media', `${third.id}.mp4`)); assert.equal(Number(picture.nb_frames), state.versions.find(version => version.id === active(state)).durationFrames);

  // A proposal nobody accepted is not prepared; accepted, it is.
  state = await ok('/api/edit-plans', 'POST', { versionId: state.versions[0].id, plan: { title: '제안', edits: [{ do: 'text', from: 1, to: 9, text: '제안 자막' }] } });
  await pause(1500); assert.equal((await ok('/api/movie-ahead')).state, 'none');
  const draft = state.drafts.find(item => item.proposal); await ok(`/api/drafts/${draft.id}`, 'PATCH', { accepted: true }); await ready();

  // Switched off it stays off, also after a restart, and leaves nothing half done.
  assert.equal((await request('/api/movie-ahead', 'PUT', { on: 'no' })).status, 400);
  state = await ok('/api/edits', 'POST', { versionId: active(await ok('/api/state')), add: [{ type: 'speed', ranges: range(600, 700), factor: 0.25 }] });
  await until(async () => (await unfinished()).length > 0, 'an encoder at work');
  assert.equal((await ok('/api/movie-ahead', 'PUT', { on: false })).on, false); await until(async () => !(await unfinished()).length, 'the encoder ends');
  assert.equal(await stop(), 0); await start(); await pause(1500); assert.deepEqual(await ok('/api/movie-ahead'), { on: false, state: 'none', share: 0 });
  await ok('/api/movie-ahead', 'PUT', { on: true }); await until(async () => (await unfinished()).length > 0, 'an encoder at work');
  assert.equal(await stop(), 0, 'closing the app does not wait for an encoder nobody asked for'); assert.deepEqual(await unfinished(), []);
});
