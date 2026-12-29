import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import sharp from 'sharp';
import { ffmpegPath, probe, run } from '../apps/worker/engine.mjs';
import { extractVersionFrames, versionPicture } from '../apps/worker/version-picture.mjs';
import { captionLayout } from '../packages/core/caption.mjs';
import { shownSourceFrame } from '../packages/core/live-version.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const base = 'http://127.0.0.1:4341', WIDTH = 320, HEIGHT = 180;
const pause = ms => new Promise(done => setTimeout(done, ms));
/** Every frame of the sample carries its number as ten black or white bars along the bottom. */
const NUMBERED = `geq=lum='if(gte(Y,140),if(mod(floor(N/pow(2,floor(X/32))),2),235,16),lum(X,Y))':cb='if(gte(Y,140),128,cb(X,Y))':cr='if(gte(Y,140),128,cr(X,Y))'`;
const numberOf = (pixels, at) => { let number = 0; for (let bit = 0; bit < 10; bit++) if (pixels[at + 160 * WIDTH + bit * 32 + 16] > 128) number += 2 ** bit; return number; };
const picture = path => sharp(path).removeAlpha().raw().toBuffer();

await test('drafts play, step back and forth, and export exactly what was played', { timeout: 120_000 }, async t => {
  const storage = await mkdtemp(join(tmpdir(), "video-interference dra'fts, "));
  await run(ffmpegPath, ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${WIDTH}x${HEIGHT}:rate=30:duration=13`, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=13', '-vf', NUMBERED, '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(storage, 'sample.mp4')]);
  const child = spawn(process.execPath, ['apps/worker/server.mjs'], { cwd: root, env: { ...process.env, PORT: '4341', VI_STORAGE_ROOT: storage, VI_SAMPLE_PATH: join(storage, 'sample.mp4'), ANTHROPIC_API_KEY: '', ANTHROPIC_MODEL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = ''; child.stdout.on('data', chunk => { log += chunk; }); child.stderr.on('data', chunk => { log += chunk; });
  t.after(async () => { child.kill('SIGTERM'); await new Promise(done => { child.once('exit', done); setTimeout(() => { child.kill('SIGKILL'); done(); }, 2000).unref(); }); await rm(storage, { recursive: true, force: true }); });
  for (let attempt = 0; ; attempt++) {
    if (child.exitCode !== null || attempt === 200) throw new Error(`worker failed: ${log}`);
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* starting */ }
    await pause(100);
  }
  const request = async (path, method = 'GET', value) => { const response = await fetch(`${base}${path}`, { method, ...(value === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) }) }); return { status: response.status, value: await response.json() }; };
  const ok = async (...input) => { const result = await request(...input); assert.ok(result.status < 300, `${input[0]}: ${JSON.stringify(result.value).slice(0, 300)}`); return result.value; };
  const active = state => state.versions.find(version => version.id === state.project.activeVersionId);
  const edit = (versionId, input) => ok('/api/edits', 'POST', { versionId, ...input });
  const seconds = (from, to) => [{ frameIn: from, frameOut: to }];

  let state = await ok('/api/state'); const original = active(state);
  assert.deepEqual([state.drafts, original.live, original.edits], [[], undefined, undefined]);

  // The first edit on the original starts a draft; the original is not touched.
  const began = performance.now();
  state = await edit(original.id, { add: [{ type: 'cut', ranges: seconds(60, 120) }] });
  assert.ok(performance.now() - began < 3000, 'no render is involved');
  let step = active(state); const [draft] = state.drafts;
  assert.deepEqual([step.live, step.status, step.durationFrames, step.mediaUrl, step.number, draft.number, draft.steps.length, draft.head, draft.baseVersionId], [true, 'ready', 330, original.mediaUrl, 2, 2, 2, 1, original.id]);
  assert.deepEqual(step.edits.map(item => [item.type, item.at, item.by]), [['cut', 60, 'user']]); assert.equal(state.jobs.length, 0);
  assert.equal(state.versions.find(version => version.id === original.id).durationFrames, 390);

  // Further edits speak the time of the step they were made on.
  state = await edit(step.id, { add: [{ type: 'speed', ranges: seconds(100, 160), factor: 1.5 }] });
  state = await edit(active(state).id, { add: [{ type: 'speed', ranges: seconds(200, 220), factor: 0.5 }, { type: 'subtitle', ranges: seconds(40, 90), text: '안녕하세요' }, { type: 'audio', ranges: seconds(0, 30), volume: 0 }] });
  step = active(state);
  assert.equal(step.durationFrames, 330); assert.equal(step.edits.length, 5);
  assert.deepEqual(step.edits.find(item => item.type === 'subtitle').ranges, [{ frameIn: 40, frameOut: 90 }]);
  const [caption] = step.graphics; assert.equal(step.graphics.length, 1);
  const { x, y, w, h } = captionLayout({ text: '안녕하세요' }, { width: WIDTH, height: HEIGHT });
  assert.deepEqual([caption.x, caption.y, caption.w, caption.h], [x, y, w, h], 'the image stands where the app draws the caption while it is written');
  const image = await fetch(`${base}${caption.url}`); assert.equal(image.headers.get('content-type'), 'image/png'); await image.arrayBuffer();

  // A changed caption keeps its place in the list, and the older step keeps its own.
  state = await edit(step.id, { change: [{ id: step.edits.find(item => item.type === 'subtitle').id, text: '반갑습니다', region: { x: 0.1, y: 0.05, w: 0.8, h: 0.15 } }] });
  const changed = active(state); assert.deepEqual(changed.edits.map(item => item.key), step.edits.map(item => item.key)); assert.notEqual(changed.graphics[0].id, caption.id);
  assert.equal(state.versions.find(version => version.id === step.id).graphics[0].id, caption.id);

  // Undo and redo only move; a comment written on a step survives when that step is replaced.
  const head = state.drafts[0].head;
  state = await ok(`/api/drafts/${draft.id}`, 'PATCH', { head: head - 1 }); assert.equal(active(state).id, step.id);
  state = await ok(`/api/drafts/${draft.id}`, 'PATCH', { head }); assert.equal(active(state).id, changed.id);
  const comment = await ok('/api/comments', 'POST', { versionId: changed.id, frameIn: 50, frameOut: 55, contextFrame: 52, text: '자막을 더 크게' });
  assert.deepEqual(comment.sourceRanges, [{ frameIn: 50, frameOut: 55 }]);
  state = await ok(`/api/drafts/${draft.id}`, 'PATCH', { head: head - 1 });
  state = await edit(active(state).id, { remove: [active(state).edits[0].id] });
  step = active(state); assert.equal(step.durationFrames, 390, 'the cut is back while later edits stay'); assert.equal(step.edits.length, 4);
  assert.ok(state.versions.some(version => version.id === changed.id), 'the commented step is kept'); assert.ok(!state.drafts[0].steps.includes(changed.id));
  state = await ok(`/api/drafts/${draft.id}`, 'PATCH', { head: state.drafts[0].head - 1 }); step = active(state);

  // Stills of a draft are the frames the finished MP4 has.
  const files = { [`${state.asset.id}_preview`]: { path: join(storage, 'media', `${state.asset.id}_preview.mp4`) }, ...Object.fromEntries(step.graphics.map(graphic => [graphic.id, { path: join(storage, 'jobs/graphic-cache', `${graphic.id.slice('graphic_'.length)}.png`) }])) };
  const frames = [0, 45, 59, 60, 75, 89, 90, 101, 102, 119, 139, 140, 200, 201, 202, 239, 240, 329], work = join(storage, 'check'); await mkdir(work);
  const [stills, made] = await Promise.all([
    extractVersionFrames({ picture: versionPicture(step, files), frames, directory: work, extension: 'png' }),
    (async () => {
      assert.equal((await request('/api/clip-render', 'POST', { versionId: step.id })).status, 202);
      for (let attempt = 0; attempt < 600; attempt++) { const value = await ok('/api/clip-render'); if (value.status !== 'running') return value; await pause(100); }
      throw new Error('export did not finish');
    })(),
  ]);
  assert.equal(made.status, 'completed', made.error); assert.equal(new Set(stills.paths).size, frames.length);
  const movie = join(storage, 'made.mp4'); await writeFile(movie, Buffer.from(await (await fetch(`${base}${made.mediaUrl}`)).arrayBuffer()));
  assert.equal(Number((await probe(movie)).streams.find(stream => stream.codec_type === 'video').nb_frames), 330);
  const raw = join(storage, 'made.gray'); await run(ffmpegPath, ['-y', '-v', 'error', '-i', movie, '-f', 'rawvideo', '-pix_fmt', 'gray', raw]);
  const pixels = await readFile(raw), size = WIDTH * HEIGHT;
  const wrong = []; for (let frame = 0; frame < 330; frame++) { const shown = numberOf(pixels, frame * size), expected = shownSourceFrame(step.timelineMap, frame); if (!(frame >= 40 && frame < 90) && shown !== expected) wrong.push([frame, shown, expected]); }
  assert.deepEqual(wrong, [], 'the player and the file agree on every frame');
  const exportWork = join(storage, 'check-export'); await mkdir(exportWork);
  const shown = await extractVersionFrames({ picture: { path: movie }, frames, directory: exportWork, extension: 'png' });
  for (const [index, frame] of frames.entries()) {
    const [still, exported] = await Promise.all([picture(stills.paths[index]), picture(shown.paths[index])]); let difference = 0;
    assert.equal(still.length, exported.length);
    for (let at = 0; at < still.length; at++) difference += Math.abs(still[at] - exported[at]);
    assert.ok(difference / still.length < 4, `frame ${frame} differs by ${difference / still.length}`);
  }
  const bundle = await ok(`/api/comments/${comment.id}/context-bundle`, 'POST', {}); assert.equal(bundle.sceneCount, 3);
  const strip = await ok('/api/filmstrip'); assert.deepEqual([strip.versionId, strip.frames.length], [state.asset.id, 48]);
  assert.equal((await request(`/api/versions/${step.id}/filmstrip`)).status, 409);
  const exported = await ok('/api/feedback-exports', 'POST', { versionId: step.id }); assert.equal(exported.commentCount, 3);
  const manifest = await ok(exported.manifestUrl); assert.ok(JSON.parse(await readFile(join(storage, 'overviews', (await readdir(join(storage, 'overviews'))).find(name => /^[0-9a-f]+\.json$/.test(name))), 'utf8')).shots.cuts.includes(60), 'the joint counts as a scene change');
  const valid = new Ajv2020({ strict: false }).compile(JSON.parse(await readFile(join(root, 'schema/feedback-handoff.schema.json'), 'utf8'))); assert.ok(valid(manifest), JSON.stringify(valid.errors));

  // Approved requests become the next step at once, and undoing it makes them open again.
  const op = state.ops.find(item => item.type === 'speed'); await ok(`/api/ops/${op.id}`, 'PATCH', { status: 'approved' });
  state = await edit(step.id, { opIds: [op.id] });
  assert.equal(state.ops.find(item => item.id === op.id).status, 'applied'); assert.equal(active(state).edits.at(-1).by, 'request');
  state = await ok(`/api/drafts/${draft.id}`, 'PATCH', { head: state.drafts[0].head - 1 }); assert.equal(state.ops.find(item => item.id === op.id).status, 'approved');

  // A plan written by an AI is only a proposal: it plays, but no file is made before a person accepts it.
  const plan = '이렇게 줄이면 좋겠습니다.\n```json\n{"kind":"video-edit-plan","schemaVersion":1,"title":"짧은 버전","edits":[{"do":"cut","from":"0:01","to":"0:02","why":"멈춤"},{"do":"text","from":3,"to":4,"text":"제목","position":"top"}]}\n```';
  const refused = await request('/api/edit-plans', 'POST', { versionId: original.id, plan: { edits: [{ do: 'cut', from: 5, to: 99 }] } });
  assert.equal(refused.status, 422); assert.equal(refused.value.problems[0].at, 'edits[0]');
  assert.deepEqual(await ok('/api/edit-plans', 'POST', { versionId: original.id, plan, check: true }), { ok: true, title: '짧은 버전', editCount: 2 });
  state = await ok('/api/edit-plans', 'POST', { versionId: original.id, plan });
  const proposed = state.drafts.find(item => item.id === state.draftId);
  assert.deepEqual([proposed.label, proposed.proposal.editCount, proposed.proposal.acceptedAt, active(state).durationFrames, active(state).edits[0].by, active(state).edits[0].why], ['짧은 버전', 2, undefined, 360, 'plan', '멈춤']);
  assert.equal((await request('/api/clip-render', 'POST', { versionId: active(state).id })).status, 409);
  state = await ok(`/api/drafts/${proposed.id}`, 'PATCH', { accepted: true }); assert.ok(state.drafts.at(-1).proposal.acceptedAt);
  state = await ok(`/api/drafts/${proposed.id}`, 'PATCH', { deleted: true }); assert.equal(state.project.activeVersionId, original.id);
  state = await ok(`/api/drafts/${proposed.id}`, 'PATCH', { deleted: false, label: '되살림' }); assert.deepEqual([active(state).draftId, active(state).label], [proposed.id, '되살림']);

  // Another take from the same place, and everything that cannot be done.
  state = await edit(step.id, { newDraft: true, label: '다른 방향' });
  assert.deepEqual([active(state).number, active(state).durationFrames, state.drafts.at(-1).steps.length], [4, 330, 1]);
  for (const [status, input] of [[409, { add: [{ type: 'cut', ranges: seconds(0, 330) }] }], [400, { add: [{ type: 'cut', ranges: seconds(0, 331) }] }], [400, { add: [{ type: 'speed', ranges: seconds(0, 30), factor: 9 }] }], [409, { remove: ['op_none'] }], [400, {}], [400, { add: [{ type: 'subtitle', ranges: seconds(0, 30), text: ' ' }] }], [409, { opIds: ['op_none'] }]]) {
    const result = await request('/api/edits', 'POST', { versionId: active(state).id, ...input }); assert.ok([status, 400].includes(result.status), JSON.stringify([input, result.value]));
  }
  assert.equal(active(await ok('/api/state')).id, active(state).id, 'a refused edit changes nothing');
});
