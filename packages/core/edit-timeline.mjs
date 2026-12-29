import { mapToSource, segmentAt } from './live-version.mjs';
import { snapFrame } from './timeline-clips.mjs';

/** Edits as things to see and take hold of on the timeline. All frames are version frames, half-open. */
const LANES = ['subtitle', 'overlay', 'speed', 'audio'];
export const SPAN_MIN_FRAMES = 3;

/** One bar for every stretch an edit covers. A caption over a cut can have several; those are not dragged. */
export const editBars = edits => edits.filter(edit => LANES.includes(edit.type)).flatMap(edit => edit.ranges.map((range, index) => ({ id: `${edit.key}:${index}`, edit, frameIn: range.frameIn, frameOut: range.frameOut, movable: edit.ranges.length === 1 })));

/** Rows of bars that do not overlap, one kind below the other. */
export function layoutEditLanes(bars) {
  return LANES.flatMap(type => {
    const rows = [];
    for (const bar of bars.filter(item => item.edit.type === type).sort((left, right) => left.frameIn - right.frameIn || left.frameOut - right.frameOut)) {
      const row = rows.find(items => items.at(-1).frameOut <= bar.frameIn);
      if (row) row.push(bar); else rows.push([bar]);
    }
    return rows.map(items => ({ type, bars: items }));
  });
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
/** A drag on the body or an edge of a stretch. `delta` is the pointer distance in frames since it was taken hold of. */
export function dragSpan({ frameIn, frameOut }, mode, delta, { durationFrames, points = [], threshold = 0 }) {
  const length = frameOut - frameIn;
  if (mode === 'start') return { frameIn: clamp(Math.round(snapFrame(frameIn + delta, points, threshold)), 0, frameOut - Math.min(SPAN_MIN_FRAMES, length)), frameOut };
  if (mode === 'end') return { frameIn, frameOut: clamp(Math.round(snapFrame(frameOut + delta, points, threshold)), frameIn + Math.min(SPAN_MIN_FRAMES, length), durationFrames) };
  const raw = frameIn + delta, start = snapFrame(raw, points, threshold), end = snapFrame(raw + length, points, threshold);
  const byStart = start !== raw, byEnd = end !== raw + length;
  const at = clamp(Math.round(byStart && (!byEnd || Math.abs(start - raw) <= Math.abs(end - raw - length)) ? start : byEnd ? end - length : raw), 0, durationFrames - length);
  return { frameIn: at, frameOut: at + length };
}

/** The edit that took out the scene missing at a joint, or undefined for one that an earlier version already had. */
export function jointEdit(joint, edits) {
  const shared = edit => edit.sourceRanges.reduce((sum, range) => sum + Math.max(0, Math.min(range.frameOut, joint.sourceOut) - Math.max(range.frameIn, joint.sourceIn)), 0);
  const cuts = edits.filter(edit => edit.type === 'cut' && shared(edit) > 0).sort((left, right) => shared(right) - shared(left));
  return cuts[0] ?? edits.findLast(edit => edit.type === 'trim');
}

/** The range of an edit that ends the scene in front of a joint ('start') or begins the scene behind it ('end'), or -1. */
function edgeRange(joint, edit, edge, durationFrames) {
  if (edge === 'start' ? joint.at <= 0 : joint.at >= durationFrames) return -1;
  // A cut names what is missing, a kept range what is left, so their ends meet a joint the other way round.
  const [near, far] = edit.type === 'cut' ? ['frameIn', 'frameOut'] : ['frameOut', 'frameIn'];
  return edit.sourceRanges.findIndex(range => edge === 'start' ? range[near] === joint.sourceIn : range[far] === joint.sourceOut);
}
/**
 * How far a side of a joint can move, in version frames: positive brings scenes back, negative takes more out.
 * Null where the edit does not decide that side. At least one frame of the scene stays.
 */
export function jointLimits(joint, edit, edge, version, parts) {
  if (edgeRange(joint, edit, edge, version.durationFrames) < 0) return null;
  const scene = stretchBeside(joint.at, parts, version.durationFrames, edge === 'start' ? 'before' : 'after'), { speed } = segmentAt(version.timelineMap, edge === 'start' ? joint.at - 1 : joint.at);
  return { min: 1 - (scene.frameOut - scene.frameIn), max: Math.max(1, Math.round((joint.sourceOut - joint.sourceIn) / speed)) };
}
/** Where in the original a side of a joint stands after it has moved by `frames`: the end of the scene in front, or the start of the one behind. */
export function jointSide(joint, edge, frames, version) {
  const at = edge === 'start' ? joint.at + frames : joint.at - frames, speed = segmentAt(version.timelineMap, edge === 'start' ? joint.at - 1 : joint.at)?.speed ?? 1;
  // Scenes still on the timeline know their place in the original; missing ones come back at the pace of the scene beside them.
  if (frames < 0) return mapToSource(version.timelineMap, at, at + 1)[0].frameIn;
  return clamp(edge === 'start' ? joint.sourceIn + Math.round(frames * speed) : joint.sourceOut - Math.round(frames * speed), joint.sourceIn, joint.sourceOut);
}
/** The ranges of an edit after a side of a joint has moved by `frames`. Empty once everything it took out is back. */
export function trimJoint(joint, edit, edge, frames, version) {
  const index = edgeRange(joint, edit, edge, version.durationFrames);
  if (index < 0) return null;
  const side = jointSide(joint, edge, frames, version);
  const name = (edit.type === 'cut') === (edge === 'start') ? 'frameIn' : 'frameOut';
  return edit.sourceRanges.map((range, position) => position === index ? { ...range, [name]: side } : range).filter(range => range.frameOut > range.frameIn);
}

/** The ranges of an edit with everything back that is missing at one joint. Empty when that was all it took out. */
export function restoreJoint(joint, edit, sourceFrames) {
  if (edit.type === 'cut') return edit.sourceRanges.flatMap(({ frameIn, frameOut }) => [{ frameIn, frameOut: Math.min(frameOut, joint.sourceIn) }, { frameIn: Math.max(frameIn, joint.sourceOut), frameOut }]).filter(range => range.frameOut > range.frameIn);
  const kept = [];
  for (const range of [...edit.sourceRanges, { frameIn: joint.sourceIn, frameOut: joint.sourceOut }].sort((left, right) => left.frameIn - right.frameIn)) {
    const last = kept.at(-1);
    if (last && range.frameIn <= last.frameOut) last.frameOut = Math.max(last.frameOut, range.frameOut); else kept.push({ ...range });
  }
  return kept.length === 1 && kept[0].frameIn === 0 && kept[0].frameOut >= sourceFrames ? [] : kept;
}

/**
 * The stretch from the playhead to the nearest place where the timeline is parted: 'before' reaches back, 'after'
 * reaches on. `parts` are joints and places of inserted videos. Null where there is nothing on that side.
 */
export function stretchBeside(frame, parts, durationFrames, side) {
  if (side === 'before') return frame > 0 ? { frameIn: Math.max(0, ...parts.filter(part => part < frame)), frameOut: frame } : null;
  return frame < durationFrames ? { frameIn: frame, frameOut: Math.min(durationFrames, ...parts.filter(part => part > frame)) } : null;
}
