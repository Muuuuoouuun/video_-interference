import test from 'node:test';
import assert from 'node:assert/strict';
import { addStep, anchoredVersions, comparisonBase, describeEdits, DRAFT_STEP_LIMIT, dropCovered, isSameVersion, listVersions } from '../packages/core/drafts.mjs';
import { findPlan, planGuide, readEditPlan, readPlanTime, TEXT_POSITIONS, writePlanTime } from '../packages/core/edit-plan.mjs';
import { projectComment } from '../packages/core/comment-projection.mjs';

const map = [{ sourceIn: 0, sourceOut: 100, outputIn: 0, outputOut: 100, speed: 1, volume: 1 }, { sourceIn: 160, sourceOut: 300, outputIn: 100, outputOut: 240, speed: 1, volume: 1 }];
const version = (id, extra = {}) => ({ id, assetId: 'asset', number: 1, parentVersionId: null, durationFrames: 240, timelineMap: map, status: 'ready', label: id, ...extra });
const draft = (id, steps, head, extra = {}) => ({ id, number: 2, label: id, baseVersionId: 'v1', steps, head, ...extra });

test('a version list shows each draft once, as it is now, and never a deleted one', () => {
  const versions = [version('v1'), version('a0', { draftId: 'a', number: 2 }), version('a1', { draftId: 'a', number: 2 }), version('b0', { draftId: 'b', number: 3 }), version('broken', { status: 'failed', number: 4 })];
  const drafts = [draft('a', ['a0', 'a1'], 0), draft('b', ['b0'], 0, { number: 3, deletedAt: 'now' })];
  assert.deepEqual(listVersions(versions, drafts).map(item => item.id), ['v1', 'a0']);
  drafts[0].head = 1; assert.deepEqual(listVersions(versions, drafts).map(item => item.id), ['v1', 'a1']);
  assert.equal(comparisonBase(versions[2], versions, drafts).id, 'v1'); assert.equal(isSameVersion(versions[1], versions[2]), true); assert.equal(isSameVersion(versions[0], versions[1]), false);
});

test('a new edit replaces what was undone and old steps make room', () => {
  assert.deepEqual(addStep(draft('a', ['s0', 's1', 's2'], 1), 's3'), { steps: ['s0', 's1', 's3'], head: 2, dropped: ['s2'] });
  const full = draft('a', Array.from({ length: DRAFT_STEP_LIMIT }, (_, index) => `s${index}`), DRAFT_STEP_LIMIT - 1), next = addStep(full, 'new');
  assert.equal(next.steps.length, DRAFT_STEP_LIMIT); assert.equal(next.head, DRAFT_STEP_LIMIT - 1); assert.deepEqual(next.dropped, ['s0']); assert.equal(next.steps.at(-1), 'new');
});

test('versions that feedback, markers or clips are anchored to are never forgotten', () => {
  const kept = anchoredVersions({ project: { activeVersionId: 'active' }, comments: [{ versionId: 'c' }], markers: [{ versionId: 'm' }], clips: [{ versionId: 'clip' }], ops: [], drafts: [draft('a', ['s0'], 0)], clipRender: { versionId: 'made' } });
  for (const id of ['active', 'c', 'm', 'clip', 's0', 'v1', 'made']) assert.ok(kept.has(id), id);
});

test('the edit list says where each edit is now, also for what was removed', () => {
  const op = (id, type, sourceRanges, params = {}, extra = {}) => ({ id, type, sourceRanges, params, commentId: '', aiNote: '', interpreter: 'manual', ...extra });
  const edits = describeEdits(version('v'), [op('cut', 'cut', [{ frameIn: 100, frameOut: 160 }]), op('text', 'subtitle', [{ frameIn: 90, frameOut: 170 }], { text: '안녕' }, { layerId: 'first' }), op('hidden', 'speed', [{ frameIn: 110, frameOut: 120 }], { factor: 2 }, { interpreter: 'plan', aiNote: '느림' }), op('asked', 'audio', [{ frameIn: 0, frameOut: 10 }], { volume: 0 }, { commentId: 'c1' })]);
  assert.deepEqual(edits.map(edit => [edit.id, edit.key, edit.at, edit.ranges, edit.by]), [
    ['cut', 'cut', 100, [], 'user'], ['text', 'first', 90, [{ frameIn: 90, frameOut: 100 }, { frameIn: 100, frameOut: 110 }], 'user'],
    ['hidden', 'hidden', 100, [], 'plan'], ['asked', 'asked', 0, [{ frameIn: 0, frameOut: 10 }], 'request'],
  ]);
  assert.equal(edits[2].why, '느림'); assert.equal('why' in edits[0], false);
});

test('a setting nobody can hear or see any more leaves the list; a partly covered one stays', () => {
  const op = (id, type, frameIn, frameOut) => ({ id, type, sourceRanges: [{ frameIn, frameOut }] });
  const left = dropCovered([op('a', 'speed', 10, 20), op('b', 'speed', 10, 60), op('c', 'audio', 10, 20), op('d', 'cut', 10, 20)], [op('new', 'speed', 0, 30)]);
  assert.deepEqual(left.map(item => item.id), ['b', 'c', 'd']);
});

test('feedback written on one step of a draft is shown on the next', () => {
  const next = version('s2', { timelineMap: [{ sourceIn: 0, sourceOut: 50, outputIn: 0, outputOut: 50, speed: 1, volume: 1 }, { ...map[1], outputIn: 50, outputOut: 190 }], durationFrames: 190 });
  const comment = { id: 'c', versionId: 'v', frameIn: 110, frameOut: 130, contextFrame: 112, sourceRanges: [{ frameIn: 170, frameOut: 190 }] };
  const shown = projectComment(comment, version('v'), next);
  assert.deepEqual(shown.ranges.map(range => [range.frameIn, range.frameOut]), [[60, 80]]); assert.equal(shown.contextFrame, 62);
});

test('plan times are read the way people and models write them', () => {
  assert.deepEqual([12.5, '12.5', '12.5s', '0:12.5', '1:02', '1:00:00', '375f', 0].map(readPlanTime), [375, 375, 375, 375, 1860, 108000, 375, 0]);
  for (const value of ['', 'soon', '1:2:3:4', -1, NaN, null, {}, '12,5']) assert.equal(readPlanTime(value), null, String(value));
  assert.equal(writePlanTime(1865), '1:02.17'); assert.equal(readPlanTime(writePlanTime(1865)), 1865);
});

test('a plan is found inside a chatty answer', () => {
  const plan = { edits: [{ do: 'cut', from: 0, to: 1 }] };
  assert.deepEqual(findPlan(`네, 편집안입니다.\n\n\`\`\`json\n${JSON.stringify(plan, null, 2)}\n\`\`\`\n확인해 주세요!`), plan);
  assert.deepEqual(findPlan(`설명 ${JSON.stringify(plan)} 끝`), plan); assert.deepEqual(findPlan(JSON.stringify(plan.edits)), plan.edits); assert.equal(findPlan('편집하지 않는 편이 좋겠습니다.'), null);
});

test('a plan becomes the same edits the app makes itself', () => {
  const { plan, errors } = readEditPlan({ kind: 'video-edit-plan', schemaVersion: 1, title: ' 짧게 ', edits: [
    { do: 'keep', from: '0:05', to: '0:08' }, { do: 'cut', from: 1, to: 2.5, why: '반복', feedbackId: 'c1' }, { do: 'keep', from: 0, to: 3 }, { do: 'speed', from: 0, to: 1, rate: 1.5 }, { do: 'volume', from: 0, to: 1, gain: 0 }, { do: 'text', from: 0, to: 1, text: '제목', position: 'top', color: '#FFFFFF' },
  ] }, { durationFrames: 240, feedbackIds: ['c1'] });
  assert.deepEqual(errors, []); assert.equal(plan.title, '짧게');
  assert.deepEqual(plan.edits, [
    { type: 'trim', ranges: [{ frameIn: 0, frameOut: 90 }, { frameIn: 150, frameOut: 240 }] }, { type: 'cut', ranges: [{ frameIn: 30, frameOut: 75 }], why: '반복', commentId: 'c1' },
    { type: 'speed', ranges: [{ frameIn: 0, frameOut: 30 }], factor: 1.5 }, { type: 'audio', ranges: [{ frameIn: 0, frameOut: 30 }], volume: 0 },
    { type: 'subtitle', ranges: [{ frameIn: 0, frameOut: 30 }], text: '제목', region: TEXT_POSITIONS.top, color: '#FFFFFF' },
  ]);
});

test('every mistake in a plan is reported with its place at once', () => {
  const { plan, errors } = readEditPlan({ title: 3, edits: [{ do: 'blur', from: 0, to: 1 }, { do: 'cut', from: 'x', to: 1 }, { do: 'cut', from: 2, to: 1 }, { do: 'speed', from: 0, to: 1, rate: 9 }, { do: 'text', from: 0, to: 1, text: ' ' }, { do: 'cut', from: 0, to: 60 }, { do: 'cut', from: 0, to: 1, colour: 1, feedbackId: 'nope' }] }, { durationFrames: 240 });
  assert.equal(plan, null);
  assert.deepEqual(errors.map(error => error.at), ['title', 'edits[0].do', 'edits[1].from', 'edits[2]', 'edits[3].rate', 'edits[4].text', 'edits[5]', 'edits[6]', 'edits[6].feedbackId']);
  assert.equal(readEditPlan({ edits: [{ do: 'cut', from: 7, to: 8.4 }] }, { durationFrames: 240 }).plan.edits[0].ranges[0].frameOut, 240, 'a rounded length means the end');
  assert.match(readEditPlan('없음', { durationFrames: 240 }).errors[0].message, /찾지 못했습니다/);
});

test('the guide for an AI contains a plan the app itself accepts', () => {
  const guide = planGuide({ name: '데모', label: 'v1 원본', durationFrames: 1200, feedback: [{ id: 'c1', from: '0:01.00', to: '0:02.00', feedback: '짧게' }] });
  const example = /```json\n([\s\S]*?)```/.exec(guide)[1];
  assert.deepEqual(readEditPlan(example, { durationFrames: 1200 }).errors, []); assert.match(guide, /"id":"c1"/); assert.match(guide, /0:40\.00/);
});
