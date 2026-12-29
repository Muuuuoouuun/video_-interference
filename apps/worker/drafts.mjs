import { open } from 'node:fs/promises';
import { addStep, anchoredVersions, describeEdits, dropCovered, dropNormal, findDraft, headId } from '../../packages/core/drafts.mjs';
import { isVisualOp } from '../../packages/core/layer-snapshot.mjs';
import { SEGMENT_LIMIT, createGraphic, mapToOutput, mapToSource } from './engine.mjs';
import { validateRenderSelection } from './render-validation.mjs';

const EDIT_TYPES = ['cut', 'trim', 'speed', 'audio', 'subtitle'], EDIT_VALUES = ['factor', 'volume', 'text', 'color', 'size', 'look'], EDITS_AT_ONCE = SEGMENT_LIMIT, LABEL_LIMIT = 40;
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const given = (value, keys) => Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, value[key]]));
const onlyKeys = (value, keys) => isObject(value) && Object.keys(value).every(key => keys.includes(key));

/** Every PNG states its size in its first bytes. */
async function pngSize(path) {
  const file = await open(path);
  try { const { buffer } = await file.read(Buffer.alloc(24), 0, 24, 0); return { w: buffer.readUInt32BE(16), h: buffer.readUInt32BE(20) }; }
  finally { await file.close(); }
}
function mergeRanges(ranges) {
  const merged = [];
  for (const range of [...ranges].sort((left, right) => left.frameIn - right.frameIn)) {
    const last = merged.at(-1);
    if (last && range.frameIn <= last.frameOut) last.frameOut = Math.max(last.frameOut, range.frameOut); else merged.push({ frameIn: range.frameIn, frameOut: range.frameOut });
  }
  return merged;
}

/**
 * Edits that take effect without rendering. Quick edits, approved requests and accepted plans all become one more
 * immutable step of a draft, checked by the rules a render uses, so the exported MP4 always matches what was played.
 */
export function createDraftEditor({ data, save, uid, now, fail, graphicDirectory, validateParameters, validateRegion }) {
  let tail = Promise.resolve();
  /** One edit after the other, each on the result of the last. */
  const inOrder = action => { const task = tail.then(action); tail = task.catch(() => {}); return task; };
  const snapshotOf = version => data.snapshots[version.id] ?? [];

  /** The same image the exported MP4 gets, so a caption looks alike while editing and in the file. */
  async function graphicsFor(asset, snapshot, timelineMap) {
    const graphics = [];
    for (const op of snapshot.filter(isVisualOp)) {
      const ranges = mapToOutput(timelineMap, op.sourceRanges);
      if (!ranges.length) continue;
      const { path, x, y, key } = await createGraphic(asset, op, graphicDirectory, data.files), id = `graphic_${key}`;
      data.files[id] ??= { path, mimeType: 'image/png', name: `${id}.png` };
      graphics.push({ id, opId: op.id, url: `/media/${id}`, x, y, ...await pngSize(path), ranges });
    }
    return graphics;
  }
  async function liveVersion(asset, { snapshot, timelineMap, ...fields }) {
    return { id: uid('version'), assetId: asset.id, durationFrames: timelineMap.at(-1).outputOut, mediaUrl: asset.mediaUrl, thumbnailUrl: asset.thumbnailUrl, opIds: snapshot.map(op => op.id), timelineMap, createdAt: now(), status: 'ready', live: true, graphics: await graphicsFor(asset, snapshot, timelineMap), ...fields };
  }

  function readRanges(ranges, end, message) {
    if (!Array.isArray(ranges) || !ranges.length || ranges.length > EDITS_AT_ONCE || ranges.some(range => !onlyKeys(range, ['frameIn', 'frameOut']) || !Number.isInteger(range.frameIn) || !Number.isInteger(range.frameOut) || range.frameIn < 0 || range.frameOut <= range.frameIn || range.frameOut > end)) throw fail(message);
    return mergeRanges(ranges);
  }
  function newOp(workspace, version, edit, interpreter) {
    if (!onlyKeys(edit, ['type', 'ranges', ...EDIT_VALUES, 'region', 'why', 'commentId']) || !EDIT_TYPES.includes(edit.type)) throw fail('편집 형식이 유효하지 않습니다.');
    const ranges = readRanges(edit.ranges, version.durationFrames, '편집 구간이 영상 범위를 벗어났습니다.');
    if (edit.why !== undefined && (typeof edit.why !== 'string' || edit.why.length > 500)) throw fail('편집 이유는 500자 이하로 적어 주세요.');
    if (edit.commentId !== undefined && !workspace.comments.some(comment => comment.id === edit.commentId && !comment.deletedAt)) throw fail('편집이 가리키는 피드백을 찾지 못했습니다.');
    const op = { id: uid('op'), commentId: edit.commentId ?? '', versionId: version.id, type: edit.type, frameIn: ranges[0].frameIn, frameOut: ranges.at(-1).frameOut, sourceRanges: mergeRanges(ranges.flatMap(range => mapToSource(version.timelineMap, range.frameIn, range.frameOut))), params: {}, status: 'applied', aiNote: edit.why?.trim() ?? '', createdAt: now(), interpreter };
    op.params = validateParameters(op, { speed: { factor: edit.factor }, audio: { volume: edit.volume }, subtitle: { text: edit.text, kind: 'text', ...given(edit, ['color', 'size', 'look']) } }[edit.type] ?? {});
    if (edit.region !== undefined) op.region = validateRegion(op, edit.region);
    return op;
  }
  /** The same edit with other values. It keeps its place in the list, and older steps keep the old values. */
  function changedOp(workspace, op, change) {
    const values = given(change, EDIT_VALUES);
    const next = { ...structuredClone(op), id: uid('op'), layerId: op.layerId ?? op.id };
    if (Object.keys(values).length) next.params = validateParameters(op, values);
    if (change.region !== undefined) next.region = validateRegion(op, change.region);
    if (change.sourceRanges !== undefined) next.sourceRanges = readRanges(change.sourceRanges, workspace.asset.durationFrames, '편집 구간이 원본 범위를 벗어났습니다.');
    return next;
  }
  function approvedOps(workspace, ids) {
    const selected = ids.map(id => workspace.ops.find(op => op.id === id));
    if (selected.some(op => !op || op.status !== 'approved' || op.type === 'note' || !workspace.comments.some(comment => comment.id === op.commentId && !comment.deletedAt))) throw fail('승인한 요청만 적용할 수 있습니다.', 409);
    return selected;
  }

  /** Requests applied by a step that was undone are only approved again; a redo applies them again. */
  function settleRequests(workspace, draft) {
    draft.steps.forEach((id, index) => {
      const applied = !draft.deletedAt && index <= draft.head, ids = new Set(workspace.versions.find(version => version.id === id)?.appliedOpIds);
      for (const op of workspace.ops) if (ids.has(op.id)) {
        op.status = applied ? 'applied' : 'approved';
        const comment = workspace.comments.find(item => item.id === op.commentId); if (comment) comment.status = op.status;
      }
    });
  }
  /** Forgets steps no draft lists any more, except those that comments, markers or clips are anchored to. */
  function prune(workspace, ids) {
    const kept = anchoredVersions(workspace);
    for (const id of ids) if (!kept.has(id)) { workspace.versions = workspace.versions.filter(version => version.id !== id); delete data.snapshots[id]; }
  }

  function editDraft(workspace, input, assertCurrent, { interpreter = 'manual', proposal, open = true } = {}) {
    return inOrder(async () => {
      assertCurrent();
      const lists = ['add', 'change', 'remove', 'opIds'];
      if (!onlyKeys(input, ['versionId', 'newDraft', 'label', ...lists]) || lists.some(key => input[key] !== undefined && (!Array.isArray(input[key]) || input[key].length > EDITS_AT_ONCE)) || (input.label !== undefined && typeof input.label !== 'string')) throw fail('편집 요청 형식이 유효하지 않습니다.');
      const version = workspace.versions.find(item => item.id === input.versionId && item.status === 'ready');
      if (!version) throw fail('편집할 버전을 찾지 못했습니다.', 404);
      const { add = [], change = [], remove = [], opIds = [] } = input, base = snapshotOf(version);
      if (!input.newDraft && !add.length && !change.length && !remove.length && !opIds.length) throw fail('적용할 편집이 없습니다.');
      const changes = new Map(change.map(item => [item?.id, item]));
      if (change.some(item => !onlyKeys(item, ['id', ...EDIT_VALUES, 'region', 'sourceRanges'])) || [...changes.keys(), ...remove].some(id => !base.some(op => op.id === id))) throw fail('바꿀 편집을 이 시안에서 찾지 못했습니다. 최신 시안에서 다시 선택해 주세요.', 409);
      const approved = approvedOps(workspace, opIds), added = add.map(edit => newOp(workspace, version, edit, interpreter));
      const moved = [], inherited = base.filter(op => !remove.includes(op.id)).map(op => {
        const values = changes.get(op.id);
        if (!values) return structuredClone(op);
        const next = changedOp(workspace, op, values);
        if (values.sourceRanges && !['cut', 'trim'].includes(op.type)) moved.push(next);
        return next;
      });
      const kept = new Set(dropNormal([...dropCovered(inherited, added), ...added])), fresh = added.filter(op => kept.has(op));
      const { snapshot, timelineMap } = validateRenderSelection(workspace.asset.durationFrames, inherited.filter(op => kept.has(op)), [...approved, ...fresh]);
      if (moved.some(op => !mapToOutput(timelineMap, op.sourceRanges).length)) throw fail('옮긴 구간이 영상에 남아 있지 않습니다. 다른 구간을 골라 주세요.', 409);

      // Setting something to the value it already has leaves everything as it was.
      const changesSomething = snapshot.length !== base.length || snapshot.some((op, index) => op.id !== base[index].id);

      // Only the step on screen is continued. An earlier step, a rendered version or a wish for another take starts a new draft.
      const current = findDraft(workspace.drafts, version), continued = !input.newDraft && current && !current.deletedAt && headId(current) === version.id;
      if (!input.newDraft && !changesSomething) return current ?? null;
      const number = continued ? current.number : Math.max(...workspace.versions.map(item => item.number)) + 1, draftId = continued ? current.id : uid('draft');
      const label = (input.label?.trim() || proposal?.title || (continued ? current.label : `시안 ${(workspace.drafts ?? []).length + 1}`)).slice(0, LABEL_LIMIT);
      const steps = [];
      if (!continued) steps.push({ version: await liveVersion(workspace.asset, { snapshot: base, timelineMap: version.timelineMap, number, label, draftId, parentVersionId: version.id, appliedOpIds: [] }), snapshot: structuredClone(base) });
      if (changesSomething) steps.push({ version: await liveVersion(workspace.asset, { snapshot, timelineMap, number, label, draftId, parentVersionId: steps[0]?.version.id ?? version.id, appliedOpIds: [...approved, ...fresh].map(op => op.id) }), snapshot });
      assertCurrent(); approvedOps(workspace, opIds);
      if (continued && headId(current) !== version.id) throw fail('시안이 그사이 바뀌었습니다. 다시 시도해 주세요.', 409);

      for (const step of steps) { workspace.versions.push(step.version); data.snapshots[step.version.id] = step.snapshot; }
      let draft = current, dropped = [];
      if (continued) { const next = addStep(current, steps[0].version.id); dropped = next.dropped; Object.assign(current, { steps: next.steps, head: next.head, updatedAt: now() }); }
      else {
        draft = { id: draftId, number, label, baseVersionId: version.id, steps: steps.map(step => step.version.id), head: steps.length - 1, createdAt: now(), updatedAt: now(), ...(proposal ? { proposal: { title: proposal.title, editCount: added.length, createdAt: now() } } : {}) };
        (workspace.drafts ??= []).push(draft);
      }
      if (open) workspace.project.activeVersionId = headId(draft);
      prune(workspace, dropped); settleRequests(workspace, draft); save();
      return draft;
    });
  }

  function patchDraft(workspace, id, input, assertCurrent) {
    return inOrder(async () => {
      assertCurrent();
      const draft = workspace.drafts?.find(item => item.id === id);
      if (!draft) throw fail('시안을 찾지 못했습니다.', 404);
      if (!onlyKeys(input, ['head', 'label', 'deleted', 'accepted']) || !Object.keys(input).length) throw fail('시안 변경 형식이 유효하지 않습니다.');
      if (input.head !== undefined && (!Number.isInteger(input.head) || input.head < 0 || input.head >= draft.steps.length)) throw fail('더 되돌리거나 다시 실행할 편집이 없습니다.', 409);
      if (input.label !== undefined && (typeof input.label !== 'string' || !input.label.trim() || input.label.trim().length > LABEL_LIMIT)) throw fail(`시안 이름은 1~${LABEL_LIMIT}자로 적어 주세요.`);
      if (input.deleted !== undefined && typeof input.deleted !== 'boolean' || input.accepted !== undefined && input.accepted !== true) throw fail('시안 변경 형식이 유효하지 않습니다.');
      const active = workspace.versions.find(version => version.id === workspace.project.activeVersionId), shown = active?.draftId === draft.id;
      if (input.head !== undefined) { draft.head = input.head; if (!draft.deletedAt) workspace.project.activeVersionId = headId(draft); }
      if (input.label !== undefined) { draft.label = input.label.trim(); for (const version of workspace.versions) if (version.draftId === draft.id) version.label = draft.label; }
      if (input.accepted && draft.proposal && !draft.proposal.acceptedAt) draft.proposal.acceptedAt = now();
      if (input.deleted === true && !draft.deletedAt) { draft.deletedAt = now(); if (shown) workspace.project.activeVersionId = replacementFor(workspace, draft); }
      if (input.deleted === false && draft.deletedAt) { delete draft.deletedAt; workspace.project.activeVersionId = headId(draft); }
      draft.updatedAt = now(); settleRequests(workspace, draft); save();
      return draft;
    });
  }
  /** What to show when the draft on screen goes away: what it started from, as that is now. */
  function replacementFor(workspace, draft) {
    const base = workspace.versions.find(version => version.id === draft.baseVersionId && version.status === 'ready'), other = findDraft(workspace.drafts, base);
    if (base && !other) return base.id;
    if (other && !other.deletedAt) return headId(other);
    return other ? replacementFor(workspace, other) : workspace.versions.find(version => version.status === 'ready' && !version.live).id;
  }

  /** Adds the edit list to the step each draft shows. Older steps do not need one. */
  function withEdits(workspace) {
    const heads = new Set((workspace.drafts ?? []).map(headId));
    return workspace.versions.map(version => version.live && heads.has(version.id) ? { ...version, edits: describeEdits(version, snapshotOf(version)) } : version);
  }
  return { editDraft, patchDraft, withEdits };
}
