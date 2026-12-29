import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// What the draft controls say in each state, as markup. Clicking and playing are not part of these tests.
let server, cache, parts;
before(async () => {
  cache = await mkdtemp(join(tmpdir(), 'draft-markup-'));
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), cacheDir: cache, envDir: cache, server: { middlewareMode: true, hmr: false, ws: false, watch: { ignored: ['**/*'] } }, appType: 'custom', esbuild: { jsx: 'automatic' } });
  parts = Object.fromEntries(await Promise.all(['DraftTabs', 'EditList', 'VideoExport', 'PlanDialog'].map(async name => [name, (await server.ssrLoadModule(`/apps/web/src/components/${name}.tsx`))[name]])));
});
after(async () => { await server?.close(); if (cache) await rm(cache, { recursive: true, force: true }); });
const markup = (name, props) => renderToStaticMarkup(React.createElement(parts[name], props));
const buttons = html => [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attributes, inner]) => ({ label: /aria-label="([^"]*)"/.exec(attributes)?.[1] ?? inner.replace(/<[^>]*>/g, ''), disabled: /\sdisabled=""/.test(attributes), current: /aria-current="true"/.test(attributes) }));

const map = [{ sourceIn: 0, sourceOut: 900, outputIn: 0, outputOut: 900, speed: 1, volume: 1 }];
const original = { id: 'v1', assetId: 'asset', number: 1, durationFrames: 900, timelineMap: map, status: 'ready', label: '원본', mediaUrl: '/media/v1' };
const step = { ...original, id: 's1', number: 2, draftId: 'd1', live: true, label: '짧은 버전' };
const cut = { id: 'cut', key: 'cut', type: 'cut', params: {}, sourceRanges: [{ frameIn: 600, frameOut: 900 }], ranges: [], at: 600, by: 'plan', why: '반복', commentId: 'c1' };
const text = { id: 'text', key: 'text', type: 'subtitle', params: { text: '안녕' }, sourceRanges: [{ frameIn: 30, frameOut: 90 }], ranges: [{ frameIn: 30, frameOut: 90 }], at: 30, by: 'user' };
const draft = { id: 'd1', number: 2, label: '짧은 버전', baseVersionId: 'v1', steps: ['s0', 's1'], head: 1, proposal: { title: '짧은 버전' } };
const workspace = extra => ({ list: [original, step], drafts: [draft], draft, edits: [cut, text], selected: null, blocked: '', onSelect() {}, onEdit() {}, onPatch() {}, onNew() {}, onOpen() {}, onPlan() {}, onRefresh() {}, ...extra });
const clips = extra => ({ items: [], media: [], render: null, renderStale: false, uploading: null, onRender() {}, onCancelRender() {}, ...extra });

test('tabs show the original and each draft, and mark what an AI proposed until it is accepted', () => {
  const html = markup('DraftTabs', { drafts: workspace(), version: step, disabled: false, onOpen() {} });
  assert.deepEqual(buttons(html).slice(0, 3).map(item => [item.label, item.current, item.disabled]), [['원본', false, false], ['짧은 버전제안', true, false], ['새 시안', false, false]]);
  const accepted = { ...draft, proposal: { title: '짧은 버전', acceptedAt: 'now' } };
  assert.equal(markup('DraftTabs', { drafts: workspace({ drafts: [accepted], draft: accepted }), version: step, disabled: false, onOpen() {} }).includes('<small>제안'), false);
  const blocked = buttons(markup('DraftTabs', { drafts: workspace({ blocked: 'MP4를 만드는 중입니다.' }), version: original, disabled: false, onOpen() {} }));
  assert.deepEqual([blocked[1].disabled, blocked[2].disabled], [false, true], 'other versions can still be watched');
});

test('the edit list plays in order, gives the reason and offers the right way back', () => {
  const props = { heading: '편집', drafts: workspace(), disabled: false, feedbackNumber: id => id === 'c1' ? 4 : null, onOpen() {}, onOpenFeedback() {} }, html = markup('EditList', props), labels = buttons(html).map(item => item.label);
  assert.ok(html.indexOf('안녕') < html.indexOf('10초 삭제'), 'sorted by time'); assert.match(html, /<em>반복<\/em>/);
  assert.deepEqual(labels.filter(label => /지우기|되살리기|피드백|버리기|쓰기/.test(label)), ['버리기', '이대로 쓰기', '안녕 지우기', '피드백 4 보기', '10초 삭제 되살리기']);
  assert.equal(markup('EditList', { ...props, drafts: workspace({ draft: { ...draft, proposal: undefined } }) }).includes('이대로 쓰기'), false);
  assert.match(markup('EditList', { ...props, drafts: workspace({ edits: [] }) }), /아직 편집이 없습니다/);
  assert.ok(buttons(markup('EditList', { ...props, disabled: true })).filter(item => /지우기|되살리기|버리기|쓰기/.test(item.label)).every(item => item.disabled));
});

test('a file is only offered where one is needed', () => {
  const rendered = { ...original, id: 'v3', number: 3, mediaUrl: '/media/v3' };
  assert.equal(markup('VideoExport', { version: original, clips: clips(), disabled: false }), '');
  assert.match(markup('VideoExport', { version: rendered, clips: clips(), disabled: false }), /href="\/media\/v3\?download=1"[^>]*>.*MP4 받기/);
  assert.match(markup('VideoExport', { version: step, clips: clips(), disabled: false }), /<button[^>]*>.*MP4 만들기/);
  assert.match(markup('VideoExport', { version: original, clips: clips({ items: [{}] }), disabled: false }), /MP4 만들기/);
  const waiting = markup('VideoExport', { version: step, clips: clips(), disabled: false, blocked: '먼저 쓸지 정해 주세요.' }); assert.equal(buttons(waiting)[0].disabled, true); assert.match(waiting, /title="먼저 쓸지 정해 주세요\."/);
  const running = markup('VideoExport', { version: step, clips: clips({ render: { status: 'running', progress: 42 } }), disabled: false }); assert.match(running, /만드는 중 42%/); assert.equal(buttons(running)[0].label, 'MP4 만들기 취소');
  const done = { status: 'completed', progress: 100, mediaUrl: '/media/made' };
  assert.match(markup('VideoExport', { version: step, clips: clips({ render: done }), disabled: false }), /href="\/media\/made\?download=1"/);
  assert.match(markup('VideoExport', { version: step, clips: clips({ render: done, renderStale: true }), disabled: false }), /MP4 만들기/);
  const pending = markup('VideoExport', { version: step, clips: clips({ render: done, uploading: {} }), disabled: false });
  assert.doesNotMatch(pending, /href=/, 'the previous download is hidden while auditioning a new clip');
  assert.match(pending, /클립 추가 중/);
});

test('the AI dialog shows exactly what it would hand on and only offers a model that is connected', () => {
  const state = { project: { name: '데모' }, asset: { id: 'asset', hasAudio: false, durationFrames: 900 }, versions: [original, step], comments: [{ id: 'c1', versionId: 'v1', frameIn: 60, frameOut: 90, contextFrame: 60, text: '이 부분 짧게', drawings: [], attachmentIds: [], sourceRanges: [{ frameIn: 60, frameOut: 90 }] }], attachments: [], capabilities: {} };
  const props = { open: true, state, version: original, pasted: '', blocked: '', onClose() {}, onOpenPlan: async () => true }, html = markup('PlanDialog', props);
  assert.match(html, /이 부분 짧게/); assert.match(html, /피드백 1개의 글과 시간만 담깁니다\. 영상·이미지는 없습니다/); assert.equal(html.includes('바로 요청'), false); assert.equal(html.includes('mcp add'), false);
  assert.equal(buttons(html).at(-1).label, '시안으로 열기'); assert.equal(buttons(html).at(-1).disabled, true);
  const connected = markup('PlanDialog', { ...props, state: { ...state, capabilities: { planModel: 'Claude', planTool: { command: '/usr/bin/node', args: ['/My Files/mcp-server.mjs', '--port', '4318'] } } } });
  assert.match(connected, /Claude<!-- -->에 바로 요청|Claude에 바로 요청/); assert.ok(connected.includes('claude mcp add video-interference -- /usr/bin/node &quot;/My Files/mcp-server.mjs&quot; --port 4318'));
  assert.equal(markup('PlanDialog', { ...props, open: false }).includes('이 부분 짧게'), false, 'nothing is prepared while it is closed');
});
