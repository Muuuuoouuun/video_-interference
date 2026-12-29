import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { workerUrl } from './worker-url.mjs';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createVertexImageJobs } from '../apps/worker/vertex-image-jobs.mjs';
import { createVertexAudioJobs } from '../apps/worker/vertex-audio-jobs.mjs';
import { createVertexVideoJobs } from '../apps/worker/vertex-video-jobs.mjs';

test('status readers never need a file handle while an active job is publishing its result', async t => {
  const storageRoot = await mkdtemp(join(tmpdir(), 'vi-job-status-'));
  t.after(() => rm(storageRoot, { recursive: true, force: true }));
  for (const [kind, create] of [['image', createVertexImageJobs], ['audio', createVertexAudioJobs], ['video', createVertexVideoJobs]]) {
    const jobs = create({ storageRoot, project: 'sample-project-123', enabled: true, generate: () => new Promise(() => {}) });
    const requestId = randomUUID();
    const started = await jobs.submit({ requestId, prompt: 'fixture' });
    const file = join(storageRoot, `vertex-${kind}-jobs`, requestId, 'status.json');
    await rename(file, file + '.held');
    const copy = await jobs.status(requestId);
    assert.deepEqual(copy, started);
    copy.status = 'changed by caller';
    assert.deepEqual(await jobs.status(requestId), started);
  }
});

async function until(base, kind, id, expected) {
  let last;
  for (let i = 0; i < 100; i++) {
    const response = await fetch(`${base}/api/vertex-${kind}/jobs/${id}`), body = await response.json();
    last = body.status ?? response.status;
    if (body.status === expected) return body;
    if (body.status === 'failed' || body.status === 'interrupted') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`${kind} did not reach ${expected}, last state was ${last}`);
}

test('a local-only editor ignores inherited model and generation settings', async t => {
  const storage = await mkdtemp(join(tmpdir(), 'local-editor-'));
  const calls = join(storage, 'calls.txt');
  const child = spawn(process.execPath, ['--import', './tests/vertex-app-fetch-stub.mjs', 'apps/worker/server.mjs'], {
    env: {
      ...process.env, PORT: '0', VI_STORAGE_ROOT: storage, VI_SAMPLE_PATH: join(storage, 'absent.mp4'),
      VI_LOCAL_ONLY: '1', VI_INTERPRETER_PROVIDER: 'vertex', VI_VERTEX_GENERATION_ENABLED: '1',
      VERTEX_PROJECT_ID: 'sample-project-123', GOOGLE_APPLICATION_CREDENTIALS: '/nonexistent', VI_TEST_VERTEX_CALLS: calls,
      ANTHROPIC_API_KEY: 'unused', ANTHROPIC_MODEL: 'unused', VI_ANTHROPIC_ENV_FILE: '',
    }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const closed = new Promise(resolve => child.once('exit', resolve));
      if (child.connected) child.disconnect(); else child.kill();
      await closed;
    }
    await rm(storage, { recursive: true, force: true });
  });
  const base = await workerUrl(child);
  const { capabilities } = await (await fetch(base + '/api/state')).json();
  assert.equal(capabilities.localOnly, true);
  assert.equal(capabilities.interpreter, 'local-rules');
  assert.equal(capabilities.planModel, undefined);
  for (const kind of ['image', 'audio', 'video']) {
    const url = `${base}/api/vertex-${kind}/jobs`;
    assert.equal((await (await fetch(url)).json()).enabled, false);
    const response = await fetch(url, {
      method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: randomUUID(), prompt: 'local-only test' }),
    });
    assert.equal(response.status, 403);
  }
  await assert.rejects(readFile(calls), { code: 'ENOENT' });
});

test('local app routes execute mocked image/audio once and resume video only by status check', async t => {
  const storage = await mkdtemp(join(tmpdir(), 'vertex-app-api-')), calls = join(storage, 'calls.txt');
  let base, child;
  const start = async () => {
    child = spawn(process.execPath, ['--import', './tests/vertex-app-fetch-stub.mjs', 'apps/worker/server.mjs'], { cwd: process.cwd(), env: { ...process.env, PORT: '0', VI_STORAGE_ROOT: storage, VI_SAMPLE_PATH: join(storage, 'absent.mp4'), VI_VERTEX_GENERATION_ENABLED: '1', VERTEX_PROJECT_ID: 'sample-project-123', GOOGLE_APPLICATION_CREDENTIALS: '/nonexistent', VI_TEST_VERTEX_CALLS: calls }, stdio: ['ignore', 'pipe', 'pipe'] });
    base = await workerUrl(child);
  };
  const stop = async () => { if (!child || child.exitCode !== null) return; const exited = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM'); await exited; };
  t.after(async () => { await stop(); await rm(storage, { recursive: true, force: true }); });
  await start();
  const post = (kind, id, extra = {}) => fetch(`${base}/api/vertex-${kind}/jobs`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: id, prompt: 'synthetic prompt', ...extra }) });
  assert.equal((await fetch(`${base}/api/vertex-image/jobs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await post('image', randomUUID(), { project: 'other' })).status, 400);
  for (const kind of ['image', 'audio']) {
    const id = randomUUID(); assert.equal((await post(kind, id)).status, 202);
    const complete = await until(base, kind, id, 'completed');
    const resultUrl = kind === 'image' ? complete.imageUrl : complete.audioUrl;
    assert.equal((await fetch(`${base}${resultUrl}`)).status, 200);
    assert.equal((await post(kind, id)).status, 409);
  }
  const id = randomUUID(); assert.equal((await post('video', id)).status, 202); await until(base, 'video', id, 'pending');
  await stop(); await start(); assert.equal((await until(base, 'video', id, 'pending')).status, 'pending');
  const checked = await fetch(`${base}/api/vertex-video/jobs/${id}/check`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(checked.status, 202); await until(base, 'video', id, 'pending');
  const lines = (await readFile(calls, 'utf8')).trim().split('\n');
  assert.deepEqual(lines.sort(), ['audio', 'image', 'video-check', 'video-submit'].sort());
});
