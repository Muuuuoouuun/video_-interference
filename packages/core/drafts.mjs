import { mapToOutput, placeOf } from './live-version.mjs';

/**
 * A draft is a chain of immutable live versions that share one number. `steps[0]` is the state it started from and
 * `steps[head]` is what it shows, so undo and redo only move `head`. Everything anchored to a step stays exact.
 */
export const DRAFT_STEP_LIMIT = 100;
export const EDIT_SPEEDS = Object.freeze([0.5, 0.75, 1.25, 1.5, 2, 3, 4]);

export const headId = draft => draft.steps[draft.head];
export const findDraft = (drafts, version) => version?.draftId ? drafts?.find(draft => draft.id === version.draftId) : undefined;
/** Steps of one draft are one version to the person looking at it. */
export const isSameVersion = (left, right) => Boolean(left && right && (left.id === right.id || (left.draftId && left.draftId === right.draftId)));

/** What a version is called wherever one is chosen: the original, a draft by its own name, or a rendered result. */
export const versionName = version => version.draftId ? version.label : version.number === 1 ? '원본' : `v${version.number} 편집본`;

/** What a version list offers: every rendered version, and each draft once, as it is now. */
export function listVersions(versions, drafts = []) {
  const heads = new Set(drafts.filter(draft => !draft.deletedAt).map(headId));
  return versions.filter(version => version.status === 'ready' && (!version.draftId || heads.has(version.id))).sort((left, right) => left.number - right.number);
}

/** The version to compare a version with: what a draft started from, or the parent of a rendered version. */
export function comparisonBase(version, versions, drafts = []) {
  const draft = findDraft(drafts, version);
  return versions.find(item => item.id === (draft ? draft.baseVersionId : version?.parentVersionId) && item.status === 'ready');
}

/** Adds a step after the one on screen. Steps that were undone, and the oldest beyond the limit, fall out. */
export function addStep(draft, versionId) {
  const steps = [...draft.steps.slice(0, draft.head + 1), versionId], dropped = draft.steps.slice(draft.head + 1);
  if (steps.length > DRAFT_STEP_LIMIT) dropped.push(...steps.splice(0, steps.length - DRAFT_STEP_LIMIT));
  return { steps, head: steps.length - 1, dropped };
}

/** Versions something was made on. They stay for its place even when no draft lists them any more. */
export function anchoredVersions(state) {
  const ids = new Set([state.project?.activeVersionId, state.clipRender?.versionId]);
  for (const list of [state.comments, state.markers, state.clips, state.ops]) for (const item of list ?? []) ids.add(item.versionId);
  for (const draft of state.drafts ?? []) { ids.add(draft.baseVersionId); for (const id of draft.steps) ids.add(id); }
  return ids;
}

/** Each operation of a version with the place it has there now, for a list to look through, change and take back. */
export function describeEdits(version, ops) {
  return ops.filter(op => op.type !== 'note').map(op => {
    const removes = op.type === 'cut' || op.type === 'trim';
    return {
      id: op.id, key: op.layerId ?? op.id, type: op.type, params: op.params, ...(op.region ? { region: op.region } : {}), ...(op.commentId ? { commentId: op.commentId } : {}),
      ranges: removes ? [] : mapToOutput(version.timelineMap, op.sourceRanges), at: placeOf(version.timelineMap, op.sourceRanges[0].frameIn),
      sourceRanges: op.sourceRanges, by: op.interpreter === 'plan' ? 'plan' : op.commentId ? 'request' : 'user', ...(op.aiNote ? { why: op.aiNote } : {}),
    };
  });
}

const covers = (outer, inner) => inner.every(range => outer.some(item => item.frameIn <= range.frameIn && item.frameOut >= range.frameOut));
/** Settings nobody can see or hear any more because a newer one covers them completely. */
export function dropCovered(ops, added) {
  return ops.filter(op => !['speed', 'audio'].includes(op.type) || !added.some(next => next.type === op.type && covers(next.sourceRanges, op.sourceRanges)));
}
const isNormal = op => op.type === 'speed' && op.params.factor === 1 || op.type === 'audio' && op.params.volume === 1;
const overlap = (left, right) => left.some(one => right.some(other => one.frameIn < other.frameOut && other.frameIn < one.frameOut));
/** Back to normal speed or level is no edit of its own, unless it takes a part out of another one. */
export function dropNormal(ops) {
  return ops.filter((op, index) => !isNormal(op) || ops.slice(0, index).some(earlier => earlier.type === op.type && !isNormal(earlier) && overlap(earlier.sourceRanges, op.sourceRanges)));
}
