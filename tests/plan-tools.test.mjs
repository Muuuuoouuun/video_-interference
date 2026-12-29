import { workerUrl } from './worker-url.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ffmpegPath, run } from '../apps/worker/engine.mjs';
import { planBrief, REVISION_LIMIT } from '../packages/core/plan-brief.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const META = 'io.modelcontextprotocol/';
const collect = child => { const out = { stdout: '', stderr: '' }; child.stdout.on('data', chunk => { out.stdout += chunk; }); child.stderr.on('data', chunk => { out.stderr += chunk; }); return out; };

await test('an AI reads the project and hands in drafts through the command, the tool connection and the app', { timeout: 120_000 }, async t => {
  const storage = await mkdtemp(join(tmpdir(), 'video-interference pl\'an, '));
  await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=9', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', join(storage, 'sample.mp4')]);
  // Stands in for the model service, so nothing leaves this computer.
  const stub = `globalThis.fetch = async (url, options) => { const sent = JSON.parse(options.body).messages[0].content; return new Response(JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: url + '|' + sent.length + '|' + /짧게 해 줘/.test(sent) }] })); };`;
  let base;
  const start = async (env, preload = []) => {
    const child = spawn(process.execPath, [...preload, 'apps/worker/server.mjs'], { cwd: root, env: { ...process.env, PORT: '0', VI_STORAGE_ROOT: storage, VI_SAMPLE_PATH: join(storage, 'sample.mp4'), VI_INTERPRETER_PROVIDER: '', ANTHROPIC_API_KEY: '', ANTHROPIC_MODEL: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const stop = () => new Promise(done => { if (child.exitCode !== null || child.signalCode !== null) return done(); child.once('exit', done); child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 3000).unref(); });
    t.after(stop);
    base = await workerUrl(child);
    return stop;
  };
  t.after(() => rm(storage, { recursive: true, force: true }));
  const call = async (path, method = 'GET', value, headers = {}) => { const response = await fetch(`${base}${path}`, { method, headers: { ...(value === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) }); return { status: response.status, value: await response.json() }; };
  const plan = (args, input) => new Promise(done => { const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/edit-plan.mjs', '--storage', storage, '--port', new URL(base).port, ...args], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] }), out = collect(child); child.once('close', code => done({ code, ...out })); child.stdin.on('error', () => {}); child.stdin.end(input ?? ''); });
  let stop = await start({});
  const { value: before } = await call('/api/state'), original = before.versions[0], comment = (await call('/api/comments', 'POST', { versionId: original.id, frameIn: 30, frameOut: 90, contextFrame: 30, kind: 'note', text: '여기는 빼도 돼요', drawings: [], attachmentIds: [] })).value;
  assert.ok(comment.id, JSON.stringify(comment));
  const drafts = async () => (await call('/api/state')).value.drafts.map(draft => draft.label);

  await t.test('the command writes the text, checks an answer and opens it as a draft of its own', async () => {
    const hash = async () => createHash('sha256').update(await readFile(join(storage, 'project.sqlite'))).digest('hex'), untouched = await hash();
    const guide = await plan(['--guide', '--wish', '10초로']);
    assert.equal(guide.code, 0, guide.stderr); assert.match(guide.stdout, /여기는 빼도 돼요/); assert.match(guide.stdout, /10초로/); assert.ok(guide.stdout.includes(`"base": "${original.id}"`));
    assert.match(guide.stdout, /## 장면이 바뀌는 곳 1곳\n[^\n]*\n0:04\.00/, 'measured on this computer when the video was opened'); assert.equal(guide.stdout.includes('말이 멈춘 곳'), false, 'this video has no sound');
    const answer = `네!\n\`\`\`json\n${JSON.stringify({ base: original.id, title: '명령으로', edits: [{ do: 'cut', from: '0:01', to: '0:03', feedbackId: comment.id }] })}\n\`\`\``;
    assert.deepEqual(JSON.parse((await plan(['-', '--check'], answer)).stdout), { ok: true, title: '명령으로', edits: 1 });
    assert.equal(await hash(), untouched, 'reading and checking never write to the project'); assert.deepEqual(await drafts(), []);
    assert.deepEqual(JSON.parse((await plan(['-'], answer)).stdout), { ok: true, draft: '명령으로', edits: 1, before: '0:13.00', after: '0:11.00' });
    assert.deepEqual(await drafts(), ['명령으로']);
    const wrong = await plan(['-'], '{"edits":[{"do":"cut","from":"0:50","to":"1:00"}]}'); assert.equal(wrong.code, 1); assert.match(wrong.stderr, /- edits\[0\]: 영상 길이\(0:13\.00\)/); assert.equal(wrong.stdout, '');
    for (const [args, message] of [[['--guide', '--version', '시안 9'], /‘시안 9’ 버전을 찾지 못했습니다\. 있는 버전: 원본, 명령으로/], [['none.json'], /읽지 못했습니다/], [['--what'], /알 수 없는 인자/]]) { const result = await plan(args); assert.equal(result.code, 1); assert.match(result.stderr, message); }
    assert.match((await plan(['--guide', '--version', '명령으로'])).stdout, /기준: 명령으로/); assert.match((await plan([])).stdout, /npm run plan/);
  });

  await t.test('a draft from outside leaves the screen alone and is noticed', async () => {
    const pulse = (await call('/api/pulse')).value;
    const sent = await call('/api/edit-plans', 'POST', { plan: { title: '밖에서', edits: [{ do: 'speed', from: 0, to: 6, rate: 2 }] }, open: false });
    assert.deepEqual([sent.status, sent.value.ok, sent.value.label, sent.value.editCount, sent.value.durationFrames, sent.value.baseDurationFrames], [200, true, '밖에서', 1, 300, 390]);
    const { value: state } = await call('/api/state'); assert.equal(state.project.activeVersionId, original.id);
    assert.deepEqual((await call('/api/pulse')).value, { ...pulse, drafts: pulse.drafts + 1 });
    // A step stays the base of its plan, also after further edits on that draft.
    const step = state.drafts.find(draft => draft.label === '밖에서').steps.at(-1);
    await call('/api/edits', 'POST', { versionId: step, add: [{ type: 'cut', ranges: [{ frameIn: 0, frameOut: 60 }] }] });
    const later = await call('/api/edit-plans', 'POST', { plan: { base: step, edits: [{ do: 'cut', from: 9, to: 10 }] } });
    assert.equal(later.status, 200); assert.equal(later.value.versions.find(version => version.id === later.value.project.activeVersionId).durationFrames, 270, 'opened from the app it is shown at once');
    assert.equal((await call('/api/edit-plans', 'POST', { plan: { base: 'nowhere', edits: [{ do: 'cut', from: 0, to: 1 }] } })).status, 404);
    assert.equal((await call('/api/edit-plans', 'POST', { plan: {}, open: 'yes' })).status, 400);
    await call('/api/project', 'PATCH', { activeVersionId: original.id });
  });

  await t.test('AI tools of both protocol generations read, look and propose', async () => {
    const { command, args } = (await call('/api/state')).value.capabilities.planTool, child = spawn(command, args, { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] }), errors = collect(child), waiting = new Map(), stray = [];
    t.after(() => child.kill('SIGKILL'));
    createInterface({ input: child.stdout }).on('line', line => { const message = JSON.parse(line); assert.equal(message.jsonrpc, '2.0'); if (waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); } else stray.push(message); });
    let next = 0; const send = value => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`);
    const ask = (method, params) => new Promise(done => { const id = ++next; waiting.set(id, done); send({ id, method, params }); });
    const modern = { _meta: { [`${META}protocolVersion`]: '2026-07-28', [`${META}clientCapabilities`]: {} } }, tool = async (name, args, params) => (await ask('tools/call', { name, arguments: args, ...params }));

    const discovered = (await ask('server/discover', modern)).result; assert.equal(discovered.resultType, 'complete'); assert.ok(discovered.supportedVersions.includes('2026-07-28')); assert.equal(discovered._meta[`${META}serverInfo`].name, 'video-interference');
    const unsupported = (await ask('tools/list', { _meta: { [`${META}protocolVersion`]: '2099-01-01' } })).error; assert.equal(unsupported.code, -32022); assert.equal(unsupported.data.requested, '2099-01-01');
    const opened = (await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result; assert.equal(opened.protocolVersion, '2025-06-18'); assert.equal('resultType' in opened, false);
    send({ method: 'notifications/initialized' }); assert.equal((await ask('initialize', { protocolVersion: 'old' })).result.protocolVersion, '2025-11-25');
    assert.deepEqual((await ask('ping')).result, {}); assert.equal((await ask('resources/list')).error.code, -32601); assert.equal((await tool('nope', {})).error.code, -32602);
    const { tools, ttlMs, cacheScope } = (await ask('tools/list', modern)).result; assert.deepEqual(tools.map(item => [item.name, item.annotations.readOnlyHint]), [['read_feedback', true], ['look_at', true], ['propose_edits', false]]); assert.ok(ttlMs > 0); assert.equal(cacheScope, 'private');

    const read = (await tool('read_feedback', {})).result.content[0].text; assert.match(read, /여기는 빼도 돼요/); assert.match(read, /- 원본 \(0:13\.00\) · 앱에서 열려 있음\n- 명령으로 \(0:11\.00\)/); assert.ok(read.includes(`(base: ${original.id})`));
    const look = (await tool('look_at', { times: ['0:01', '0:05'] }, modern)).result; assert.equal(look.resultType, 'complete'); assert.equal(look.content[1].mimeType, 'image/jpeg');
    const { data, info } = await sharp(Buffer.from(look.content[1].data, 'base64')).raw().toBuffer({ resolveWithObject: true }), pixel = (x, y) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
    assert.equal(info.width, 960); const [red, , redBlue] = pixel(240, 135), [blueRed, , blue] = pixel(720, 135); assert.ok(red > 200 && redBlue < 60 && blue > 200 && blueRed < 60, 'the pictures of those times, in order');
    for (const times of [[], ['1:00'], Array(13).fill('0:01'), 'x']) assert.equal((await tool('look_at', { times })).result.isError, true);

    const count = (await drafts()).length, wrong = (await tool('propose_edits', { title: 'x', edits: [{ do: 'speed', from: '0:01', to: '0:02' }] })).result; assert.equal(wrong.isError, true); assert.match(wrong.content[0].text, /edits\[0\]\.rate/); assert.equal((await drafts()).length, count);
    const proposed = (await tool('propose_edits', { title: '도구로', base: original.id, edits: [{ do: 'cut', from: '0:04', to: '0:06.5', why: '반복' }] })).result; assert.equal(proposed.isError, undefined); assert.match(proposed.content[0].text, /‘도구로’.*0:13\.00 → 0:10\.50/);
    assert.deepEqual((await drafts()).at(-1), '도구로'); assert.equal((await call('/api/state')).value.project.activeVersionId, original.id);

    // A canceled request stays without an answer; what was asked before the tool closes its end still gets one.
    child.stdin.write('not json\n'); send({ id: 'dropped', method: 'tools/call', params: { name: 'look_at', arguments: { times: ['0:02'] } } }); send({ method: 'notifications/cancelled', params: { requestId: 'dropped' } });
    const last = tool('read_feedback', { version: '도구로' }), ended = new Promise(done => child.once('close', done)); child.stdin.end();
    assert.match((await last).result.content[0].text, /기준: 도구로/); assert.equal(await ended, 0); assert.deepEqual(stray.map(message => message.error?.code), [-32700]); assert.equal(errors.stderr, '');
  });

  await t.test('a model is only asked by the button in the app, with the text shown there', async () => {
    const input = { versionId: original.id, wish: '짧게 해 줘', scan: true }, page = { origin: base };
    assert.equal((await call('/api/edit-plans/ask', 'POST', input)).status, 403);
    assert.equal((await call('/api/edit-plans/ask', 'POST', input, page)).status, 409); assert.equal((await call('/api/state')).value.capabilities.planModel, undefined);
    await stop(); stop = await start({ ANTHROPIC_API_KEY: 'key', ANTHROPIC_MODEL: 'model' }, ['--import', `data:text/javascript,${encodeURIComponent(stub)}`]);
    assert.equal((await call('/api/state')).value.capabilities.planModel, 'Claude');
    page.origin = base;
    const asked = await call('/api/edit-plans/ask', 'POST', input, page);
    assert.equal(asked.status, 200);
    const [url, length, wished] = asked.value.answer.split('|');
    assert.equal(url, 'https://api.anthropic.com/v1/messages'); assert.equal(Number(length), (await plan(['--guide', '--wish', '짧게 해 줘', '--version', '원본'])).stdout.length - 1); assert.equal(wished, 'true');
    const scan = await call('/api/scan'); assert.deepEqual([scan.value.levels, scan.value.cuts, scan.value.durationFrames], [null, [120], 390]);
    assert.equal((await call('/api/edit-plans/ask', 'POST', { ...input, extra: 1 }, page)).status, 400); assert.equal((await call('/api/edit-plans/ask', 'POST', { versionId: 'none' }, page)).status, 404);
    const request = updates => call('/api/edit-plans/ask', 'POST', { ...input, scan: false, ...updates }, page);
    const focused = { feedbackId: comment.id, revision: JSON.stringify({ base: original.id, edits: [{ do: 'cut', from: 1, to: 2 }] }) };
    const snapshot = (await call('/api/state')).value;
    const preview = planBrief(snapshot, original, { ...focused, wish: input.wish }).text;
    const revision = await request({ ...focused, preview });
    assert.equal(revision.status, 200);
    assert.equal(Number(revision.value.answer.split('|')[1]), preview.length);
    assert.equal((await request({ ...focused, preview: preview + 'stale' })).status, 409);
    assert.equal((await request({ feedbackId: 'missing' })).status, 409);
    assert.equal((await request({ feedbackId: [] })).status, 400);
    assert.equal((await request({ revision: 'a'.repeat(REVISION_LIMIT + 1) })).status, 400);
    assert.equal((await request({ revision: '{"base":"different","edits":[]}' })).status, 409);
    assert.deepEqual(await drafts(), snapshot.drafts.map(draft => draft.label), 'asking never saves or accepts edits');
  });

  await stop();
  const alone = await plan(['-'], '{"edits":[{"do":"cut","from":0,"to":1}]}'); assert.equal(alone.code, 1); assert.match(alone.stderr, /앱에 연결하지 못했습니다/);
});
