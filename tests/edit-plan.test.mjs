import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import { findPlan, hasPlan, planBase, planGuide, planProblems, readEditPlan } from '../packages/core/edit-plan.mjs';
import { planBrief } from '../packages/core/plan-brief.mjs';

const segment = (sourceIn, sourceOut, outputIn) => ({ sourceIn, sourceOut, outputIn, outputOut: outputIn + sourceOut - sourceIn, speed: 1, volume: 1 });
const original = { id: 'v1', assetId: 'asset', number: 1, parentVersionId: null, durationFrames: 1200, timelineMap: [segment(0, 1200, 0)], status: 'ready', label: '원본' };
// Seconds 10 to 20 are gone in this draft.
const draft = { ...original, id: 'd1', number: 2, draftId: 'draft', live: true, label: '시안 1', durationFrames: 900, timelineMap: [segment(0, 300, 0), segment(600, 1200, 300)] };
const comment = (id, frameIn, frameOut, text, extra = {}) => ({ id, versionId: 'v1', frameIn, frameOut, contextFrame: frameIn, kind: 'request', text, drawings: [], attachmentIds: [], sourceRanges: [{ frameIn, frameOut }], ...extra });
const cut = { do: 'cut', from: 0, to: 1 };

test('a focused brief keeps the original comment number, never includes unrelated transcripts, and can revise an answer', () => {
  const state = { project: { name: '쇼츠' }, versions: [original, draft], comments: [
    comment('unrelated', 60, 90, '보내면 안 되는 메모', { voiceAssetId: 'voice' }),
    comment('focus', 640, 680, '두 번째 자막'),
    comment('removed', 340, 370, '잘린 장면'),
  ], attachments: [{ id: 'voice', transcript: { text: '비공개 녹취' } }] };
  const brief = planBrief(state, draft, { feedbackId: 'focus', voice: true });
  assert.deepEqual([brief.feedback, brief.hidden, brief.voices], [1, 0, 0]);
  assert.match(brief.text, /"id":"focus","number":2/);
  assert.doesNotMatch(brief.text, /비공개 녹취|보내면 안 되는 메모|잘린 장면|## 이전 편집안/);
  assert.equal(planBrief(state, draft, { feedbackId: 'removed' }).feedback, 0);
  const revision = JSON.stringify({ base: draft.id, edits: [{ do: 'cut', from: 0, to: 999 }] });
  const revised = planBrief(state, draft, { feedbackId: 'focus', revision, wish: '시간 고치기' });
  assert.ok(revised.text.includes(JSON.stringify(revision)));
  assert.match(revised.text, /시간 고치기/);
  const problems = readEditPlan(revision, { durationFrames: draft.durationFrames }).errors;
  assert.ok(problems.length && revised.text.endsWith(planProblems(problems)));
});

test('the guide shows a plan the app itself accepts, and is never mistaken for an answer', () => {
  const guide = planGuide({ name: '데모', label: '원본', base: 'v1', durationFrames: 1200, feedback: [{ id: 'c1', from: '0:01.00', to: '0:02.00', feedback: '짧게' }] });
  const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(guide)[1]);
  assert.equal(example.base, 'v1'); assert.deepEqual(readEditPlan(example, { durationFrames: 1200 }).errors, []);
  assert.match(guide, /"id":"c1"/); assert.match(guide, /0:40\.00/);
  assert.equal(findPlan(guide), null); assert.equal(hasPlan(guide), false);
  assert.match(readEditPlan(guide, { durationFrames: 1200 }).errors[0].message, /AI에게 보낼 글입니다/);
  // A whole conversation copied at once starts with the guide; the answer below it is what counts.
  assert.deepEqual(findPlan(`${guide}\n\n답입니다.\n\`\`\`json\n${JSON.stringify({ edits: [cut] })}\n\`\`\``), { edits: [cut] });
});

test('of two plans in one answer the later one counts', () => {
  const block = value => `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
  assert.equal(findPlan(`${block({ title: '처음', edits: [cut] })}\n다시 보니 고칠 곳이 있습니다.\n${block({ title: '고친 것', edits: [cut] })}`).title, '고친 것');
});

test('pasting is only taken for a plan when it carries edits', () => {
  assert.equal(hasPlan(JSON.stringify({ edits: [cut] })), true); assert.equal(hasPlan(JSON.stringify([cut])), true);
  for (const text of ['', '오늘 할 일', '{"do": "it"}', '{"edits":[{"do":"blur"}]}', '{"edits":"do"}']) assert.equal(hasPlan(text), false, text);
});

test('a plan names the version it was written for', () => {
  const plan = { base: 'version_ab-1', edits: [cut] };
  assert.equal(planBase(JSON.stringify(plan)), 'version_ab-1'); assert.equal(planBase({ edits: [cut] }), null); assert.equal(planBase({ base: '../x', edits: [cut] }), null);
  assert.equal(readEditPlan(plan, { durationFrames: 1200 }).plan.base, 'version_ab-1');
  assert.deepEqual(readEditPlan({ base: 7, edits: [cut] }, { durationFrames: 1200 }).errors.map(error => error.at), ['base']);
});

test('problems can be handed back as text', () => {
  const { errors } = readEditPlan({ edits: [{ do: 'speed', from: 0, to: 1 }, { do: 'cut', from: '0:50', to: '1:00' }] }, { durationFrames: 1200 });
  assert.equal(planProblems(errors), '편집안에 고칠 곳이 있습니다. 아래를 모두 고친 전체 JSON을 다시 주세요.\n- edits[0].rate: 0.25~4 사이의 배율이어야 합니다.\n- edits[1]: 영상 길이(0:40.00)를 벗어났습니다.');
});

test('the published format agrees with what the app accepts', async () => {
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(JSON.parse(await readFile(new URL('../schema/edit-plan.schema.json', import.meta.url), 'utf8')));
  const edit = value => ({ edits: [{ from: 1, to: '0:02.5', ...value }] });
  const good = [edit({ do: 'cut' }), edit({ do: 'keep', why: '좋은 부분', feedbackId: 'c1' }), edit({ do: 'speed', rate: 0.25 }), edit({ do: 'volume', gain: 0 }), edit({ do: 'text', text: '제목', position: 'top', color: '#ff00AA', size: 3 }), edit({ do: 'cut', from: '30f', to: '75f' }), { kind: 'video-edit-plan', schemaVersion: 1, base: 'v1', title: '짧게', edits: [cut] }];
  const bad = [{}, { edits: [] }, { kind: 'other', edits: [cut] }, { schemaVersion: 2, edits: [cut] }, { base: 'a b', edits: [cut] }, { title: 'x'.repeat(81), edits: [cut] }, { edits: [null] }, edit({ do: 'blur' }), edit({ do: 'cut', rate: 2 }), edit({ do: 'cut', from: -1 }), edit({ do: 'cut', to: 'soon' }), edit({ do: 'cut', from: undefined }),
    edit({ do: 'speed' }), edit({ do: 'speed', rate: 9 }), edit({ do: 'speed', rate: 2, gain: 1 }), edit({ do: 'volume', gain: 3 }), edit({ do: 'volume' }), edit({ do: 'text' }), edit({ do: 'text', text: '   ' }), edit({ do: 'text', text: 'x'.repeat(301) }), edit({ do: 'text', text: 'a', position: 'left' }), edit({ do: 'text', text: 'a', color: 'white' }), edit({ do: 'text', text: 'a', size: 4 }), edit({ do: 'cut', why: 5 })];
  for (const [plans, expected] of [[good, true], [bad, false]]) for (const value of plans) {
    const plan = JSON.parse(JSON.stringify(value)), read = readEditPlan(plan, { durationFrames: 1200, feedbackIds: ['c1'] });
    assert.equal(validate(plan), expected, `format: ${JSON.stringify(plan).slice(0, 120)} ${JSON.stringify(validate.errors)}`);
    assert.equal(Boolean(read.plan), expected, `app: ${JSON.stringify(plan).slice(0, 120)} ${JSON.stringify(read.errors)}`);
  }
});

test('the text for an AI places feedback where it is in the chosen version', () => {
  const state = { project: { name: '데모' }, versions: [original, draft], attachments: [{ id: 'memo', transcript: { text: '조금 더 빠르게' } }], comments: [
    comment('late', 900, 960, '여기 음악 줄이기', { supplements: [{ text: '아주 작게' }], sceneDescription: '시장 골목', voiceAssetId: 'memo' }), comment('gone', 400, 500, '지울 장면'),
    comment('point', 60, 61, '제목 넣기', { drawings: [{ kind: 'rect', color: '#FF0000', points: [{ x: 0.1, y: 0.1 }, { x: 0.4, y: 0.3 }] }] }), comment('across', 270, 660, '이어지는 부분'), comment('deleted', 0, 30, '없음', { deletedAt: 'now' })] };
  const brief = planBrief(state, draft, { wish: '20초로 줄여 줘', edits: [{ type: 'cut', params: {}, ranges: [] }, { type: 'speed', params: { factor: 1.5 }, ranges: [{ frameIn: 30, frameOut: 60 }] }, { type: 'subtitle', params: { text: '안녕' }, ranges: [{ frameIn: 0, frameOut: 30 }] }, { type: 'subtitle', params: {}, ranges: [{ frameIn: 0, frameOut: 30 }] }] });
  assert.deepEqual([brief.feedback, brief.hidden, brief.voices], [3, 1, 1]);
  const rows = brief.text.split('\n').filter(line => line.startsWith('{"id"')).map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => [row.id, row.number, row.at ?? `${row.from}-${row.to}`]), [['point', 3, '0:02.00'], ['across', 4, '0:09.00-0:12.00'], ['late', 1, '0:20.00-0:22.00']], 'in playing order, with the numbers shown in the app');
  assert.equal(rows[2].feedback, '여기 음악 줄이기\n아주 작게'); assert.equal(rows[2].scene, '시장 골목'); assert.match(rows[0].drawings[0], /^빨간 박스.*왼쪽/); assert.equal('voice' in rows[2], false);
  assert.match(brief.text, /20초로 줄여 줘/); assert.match(brief.text, /사라진 장면의 피드백 1개는 뺐습니다/); assert.match(brief.text, /"base": "d1"/);
  assert.match(brief.text, /이미 들어 있는 편집 2개[\s\S]*\{"do":"speed","from":"0:01\.00","to":"0:02\.00","rate":1\.5\}[\s\S]*"text":"안녕"/);
  assert.equal(brief.text.includes('조금 더 빠르게'), false, 'an automatic transcript is only included when asked');
  assert.match(planBrief(state, draft, { voice: true }).text, /"voice":"\(자동 받아쓰기\) 조금 더 빠르게"/);
  // An AI tool gets the base in one line and the format from the tool itself.
  const forTool = planBrief(state, draft, { tool: 'propose_edits' }).text;
  assert.match(forTool, /propose_edits로 보내 주세요/); assert.match(forTool, /\(base: d1\)/); assert.equal(forTool.includes('```'), false);
});
