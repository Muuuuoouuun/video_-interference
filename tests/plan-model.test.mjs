import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { videoApiKey } from '../apps/worker/claude.mjs';
import { askForPlan, planModelName } from '../apps/worker/plan-model.mjs';

const keys = ['VI_INTERPRETER_PROVIDER', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'VERTEX_PROJECT_ID'], initial = keys.map(key => [key, process.env[key]]);
const settings = values => { for (const key of keys) if (values[key] === undefined) delete process.env[key]; else process.env[key] = values[key]; };
test.after(() => settings(Object.fromEntries(initial)));
const reply = (value, status = 200) => async () => new Response(JSON.stringify(value), { status });

test('without a connected model nothing can be asked', () => { settings({}); assert.equal(planModelName(), undefined); });

test('the video key is isolated from other projects and missing credentials keep editing local', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vi-keys-')), file = join(directory, '.env');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const previous = process.env.ANTHROPIC_API_KEY_VIDEO;
  assert.equal(videoApiKey(file), undefined);
  await writeFile(file, 'ANTHROPIC_API_KEY=unrelated\nANTHROPIC_API_KEY_OTHER=another\n');
  assert.equal(videoApiKey(file), undefined);
  await writeFile(file, 'ANTHROPIC_API_KEY=unrelated\nANTHROPIC_API_KEY_VIDEO=" dedicated " # video only\n');
  assert.equal(videoApiKey(file), 'dedicated');
  assert.equal(process.env.ANTHROPIC_API_KEY_VIDEO, previous);
  settings({ VI_INTERPRETER_PROVIDER: 'anthropic', ANTHROPIC_MODEL: 'model' });
  assert.equal(planModelName(), undefined);
  settings({ VI_INTERPRETER_PROVIDER: 'anthropic', ANTHROPIC_MODEL: 'model', ANTHROPIC_API_KEY: 'key' });
  assert.equal(planModelName(), 'Claude');
  settings({ VI_INTERPRETER_PROVIDER: 'local-rules', ANTHROPIC_MODEL: 'model', ANTHROPIC_API_KEY: 'key' });
  assert.equal(planModelName(), undefined);
});

test('Claude billing, refusal, bad payloads and network failures are actionable and never echo provider data', async () => {
  settings({ VI_INTERPRETER_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'private-key', ANTHROPIC_MODEL: 'model' });
  for (const [fetchImpl, hint] of [
    [reply({ error: { message: 'Your credit balance is too low. private-key' } }, 400), /잔액/],
    [reply({ error: { message: 'private-key' } }, 429), /요청 한도/],
    [reply({ stop_reason: 'refusal', content: [{ type: 'text', text: 'private-key' }] }), /답하지 않았습니다/],
    [reply({ content: { text: 'private-key' } }), /끝까지/],
    [async () => { throw new Error('private-key'); }, /네트워크/],
  ]) {
    let calls = 0;
    await assert.rejects(askForPlan('private-prompt', {}, { fetchImpl: async (...args) => {
      calls++; assert.equal(args[1].redirect, 'error'); return fetchImpl(...args);
    } }), error => hint.test(error.message) && !error.message.includes('private-'));
    assert.equal(calls, 1, 'no retries or provider change');
  }
});

test('the connection check stays offline by default and its live probe uses only the dedicated key and a fixed example', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'vi-probe-')), file = join(directory, '.env');
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(file, 'ANTHROPIC_API_KEY_VIDEO=mock-video\nUNRELATED_KEY=ignored\n');
  const mock = `globalThis.fetch = async (url, { headers, body }) => {
    const { messages, max_tokens } = JSON.parse(body);
    if (url !== 'https://api.anthropic.com/v1/messages' || headers['x-api-key'] !== 'mock-video'
      || process.env.UNRELATED_KEY || max_tokens !== 256 || typeof messages[0].content !== 'string') throw new Error('unexpected request');
    console.log('stub invoked');
    const text = JSON.stringify({ edits: [{ do: 'cut', from: 0, to: 1 }] });
    return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
  };`;
  const check = (...args) => spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(mock), 'scripts/check-claude.mjs', ...args], {
    encoding: 'utf8', env: { ...process.env, UNRELATED_KEY: '', VI_ANTHROPIC_ENV_FILE: file, VI_INTERPRETER_PROVIDER: 'anthropic',
      ANTHROPIC_MODEL: 'model', ANTHROPIC_API_KEY: 'other-account' },
  });
  const offline = check();
  assert.equal(offline.status, 0, offline.stderr);
  assert.doesNotMatch(offline.stdout, /stub invoked/);
  const live = check('--live');
  assert.equal(live.status, 0, live.stderr);
  assert.equal(live.stdout.match(/stub invoked/g)?.length, 1);
  assert.match(live.stdout, /30프레임/);
  assert.doesNotMatch(live.stdout, /mock-video|other-account/);
  await writeFile(file, 'ANTHROPIC_API_KEY=wrong-project\n');
  const missing = check('--live');
  assert.equal(missing.status, 1);
  assert.doesNotMatch(missing.stdout, /stub invoked/);
});

test('Claude receives exactly the text that is shown, and its answer comes back word for word', async () => {
  settings({ ANTHROPIC_API_KEY: 'key', ANTHROPIC_MODEL: 'some-model' }); assert.equal(planModelName(), 'Claude');
  let sent; const answer = await askForPlan('보이는 글', {}, { fetchImpl: async (url, options) => { sent = { url, body: JSON.parse(options.body) }; return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: '네.\n' }, { type: 'text', text: '{"edits":[]}' }] })); } });
  assert.equal(sent.url, 'https://api.anthropic.com/v1/messages'); assert.equal(sent.body.model, 'some-model'); assert.deepEqual(sent.body.messages, [{ role: 'user', content: '보이는 글' }]);
  assert.equal(answer, '네.\n{"edits":[]}');
});

test('an unfinished or refused answer is an error, never half a plan', async () => {
  settings({ ANTHROPIC_API_KEY: 'key', ANTHROPIC_MODEL: 'some-model' });
  await assert.rejects(askForPlan('글', {}, { fetchImpl: reply({ stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"edits":[' }] }) }), /끝까지 쓰지 못했습니다/);
  await assert.rejects(askForPlan('글', {}, { fetchImpl: reply({ error: 'secret' }, 401) }), error => /요청 실패 \(401\)/.test(error.message) && !error.message.includes('secret'));
  const controller = new AbortController(), waiting = askForPlan('글', { signal: controller.signal }, { fetchImpl: (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
  controller.abort(new Error('그만')); await assert.rejects(waiting, /그만/);
});

test('Vertex receives only the text and may answer in sentences around the plan', async () => {
  settings({ VI_INTERPRETER_PROVIDER: 'vertex', VERTEX_PROJECT_ID: 'test-project-123' }); assert.equal(planModelName(), 'Vertex AI');
  let body; const getAuthHeaders = async () => ({ authorization: 'Bearer temporary' });
  const answer = await askForPlan('보이는 글', {}, { getAuthHeaders, fetchImpl: async (url, options) => { body = JSON.parse(options.body); return new Response(JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '설명과 함께 {"edits":[]}' }] } }] })); } });
  assert.equal(answer, '설명과 함께 {"edits":[]}'); assert.deepEqual(body.contents[0].parts, [{ text: '보이는 글' }]);
  assert.equal(body.systemInstruction, undefined); assert.equal(body.generationConfig.responseMimeType, undefined);
  await assert.rejects(askForPlan('글', {}, { getAuthHeaders, fetchImpl: reply({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"ed' }] } }] }) }), /끝까지 쓰지 못했습니다/);
});
