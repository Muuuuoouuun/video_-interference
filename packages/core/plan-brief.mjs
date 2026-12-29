import { projectComment } from './comment-projection.mjs';
import { versionName } from './drafts.mjs';
import { describeDrawing } from './drawing-text.mjs';
import { planGuide, writePlanTime } from './edit-plan.mjs';
import { FEEDBACK_CATEGORY_LABELS, feedbackCategory } from './feedback-category.mjs';
import { sceneChanges } from './live-version.mjs';
import { findPauses, versionLevels } from './silence.mjs';

/** A scene that was cut inside runs on without a gap, so it is one place again. */
const joined = ranges => ranges.reduce((list, range) => { const last = list.at(-1); if (last?.frameOut === range.frameIn) last.frameOut = range.frameOut; else list.push({ frameIn: range.frameIn, frameOut: range.frameOut }); return list; }, []);
const span = range => ({ from: writePlanTime(range.frameIn), to: writePlanTime(range.frameOut) });
const place = ranges => ranges.length > 1 ? { parts: ranges.map(span) } : ranges[0].frameOut - ranges[0].frameIn === 1 ? { at: writePlanTime(ranges[0].frameIn) } : span(ranges[0]);
const has = (key, value) => value?.length ? { [key]: value } : {};

/** Edits that can still be seen or heard, in the words a plan uses. A removed scene has no time any more. */
function planEdits(edits) {
  return edits.filter(edit => edit.ranges.length).flatMap(({ type, params, ranges }) => {
    const at = { from: writePlanTime(ranges[0].frameIn), to: writePlanTime(ranges.at(-1).frameOut) };
    if (type === 'speed') return [{ do: 'speed', ...at, rate: params.factor }];
    if (type === 'audio') return [{ do: 'volume', ...at, gain: params.volume }];
    return params.text ? [{ do: 'text', ...at, text: params.text }] : [];
  });
}

/** More places than this say no more about a video, they only make the text longer. */
const PLACES = 150;
/** Pauses and scene changes of a version from what was measured on the original. */
function measured({ levels, cuts }, { timelineMap }, sourceFrames) {
  const pauses = levels ? findPauses(versionLevels(timelineMap, levels)) : [], length = range => range.frameOut - range.frameIn;
  const longest = pauses.length > PLACES ? new Set([...pauses].sort((left, right) => length(right) - length(left)).slice(0, PLACES)) : null;
  return { pauses: longest ? pauses.filter(range => longest.has(range)) : pauses, changes: cuts ? sceneChanges(timelineMap, cuts, sourceFrames).slice(0, PLACES) : [] };
}

/**
 * This project as text an AI can plan edits from: feedback at its place in `version`, what is edited there already and
 * the wish. No video, picture or sound is part of it. Automatic transcripts of voice memos only come along when asked.
 * `scan` is what was measured on the original: with it the text also says where the talk pauses and the picture changes.
 */
export function planBrief({ project, versions, comments, attachments = [] }, version, { wish = '', voice = false, edits = version.edits ?? [], scan, tool } = {}) {
  const active = comments.filter(comment => !comment.deletedAt), rows = [];
  let hidden = 0, voices = 0;
  active.forEach((comment, index) => {
    const ranges = joined(projectComment(comment, versions.find(item => item.id === comment.versionId), version).ranges);
    if (!ranges.length) { hidden++; return; }
    const spoken = attachments.filter(item => (item.id === comment.voiceAssetId || comment.attachmentIds?.includes(item.id)) && item.transcript?.text).map(item => item.transcript.text.trim()).join('\n');
    if (spoken) voices++;
    rows.push({ start: ranges[0].frameIn, row: {
      id: comment.id, number: index + 1, ...place(ranges), type: FEEDBACK_CATEGORY_LABELS[feedbackCategory(comment)], ...has('scene', comment.sceneDescription?.trim()),
      ...has('feedback', [comment.text, ...(comment.supplements ?? []).map(item => item.text)].map(text => text?.trim()).filter(Boolean).join('\n')),
      ...has('drawings', (comment.drawings ?? []).map(describeDrawing)), ...(voice ? has('voice', spoken && `(자동 받아쓰기) ${spoken}`) : {}),
    } });
  });
  const feedback = rows.sort((left, right) => left.start - right.start).map(item => item.row);
  const { pauses, changes } = scan ? measured(scan, version, scan.durationFrames) : { pauses: [], changes: [] };
  const text = planGuide({ name: project.name, label: versionName(version), base: version.id, durationFrames: version.durationFrames, wish, feedback, hidden, edits: planEdits(edits), pauses, changes, tool });
  return { text, feedback: feedback.length, hidden, voices, pauses: pauses.length, changes: changes.length };
}
