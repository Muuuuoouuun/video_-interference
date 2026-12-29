import test from 'node:test';
import assert from 'node:assert/strict';
import { askForPlan, planModelName } from '../apps/worker/plan-model.mjs';

const keys = ['VI_INTERPRETER_PROVIDER', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'VERTEX_PROJECT_ID'], initial = keys.map(key => [key, process.env[key]]);
const settings = values => { for (const key of keys) if (values[key] === undefined) delete process.env[key]; else process.env[key] = values[key]; };
test.after(() => settings(Object.fromEntries(initial)));
const reply = (value, status = 200) => async () => new Response(JSON.stringify(value), { status });

test('without a connected model nothing can be asked', () => { settings({}); assert.equal(planModelName(), undefined); });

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
