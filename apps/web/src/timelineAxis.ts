import { buildSequence, endToSequence, toSequence, type Sequence } from '../../../packages/core/clip-sequence.mjs';
import { time } from './format';

/** Places version frames on the timeline, which is wider than the version by the videos inserted into it. */
export interface TimelineAxis {
  sequence: Sequence;
  /** Joined frames across the full width. It stays put while an insert is dragged, so nothing slips under the pointer. */
  frames: number;
}
export const plainAxis = (durationFrames: number): TimelineAxis => ({ sequence: buildSequence(durationFrames), frames: durationFrames });
export const axisPercent = (axis: TimelineAxis, position: number) => `${position / axis.frames * 100}%`;
export const axisLeft = (axis: TimelineAxis, frame: number) => axisPercent(axis, toSequence(axis.sequence, frame));
export function axisSpan(axis: TimelineAxis, frameIn: number, frameOut: number) {
  const start = toSequence(axis.sequence, frameIn);
  return { left: axisPercent(axis, start), width: axisPercent(axis, endToSequence(axis.sequence, frameOut) - start) };
}

/** Closer labels than this share of the width would run into each other. */
const LABEL_ROOM = 0.075;
/** Version times above the scenes they belong to. Inserted stretches carry no numbers of their own. */
export function axisLabels(axis: TimelineAxis): { key: number; text: string; left: string; transform: string }[] {
  const { sequence } = axis, labels: { key: number; text: string; left: string; transform: string }[] = [];
  let previous = -1;
  for (const fraction of [0, .25, .5, .75, 1]) {
    const frame = Math.round(sequence.baseFrames * fraction), at = (fraction === 1 ? endToSequence(sequence, frame) : toSequence(sequence, frame)) / axis.frames;
    if (previous >= 0 && at - previous < LABEL_ROOM) continue;
    previous = at;
    labels.push({ key: fraction, text: time(frame).split('.')[0], left: `${at * 100}%`, transform: `translateX(${at < 0.02 ? 0 : at > 0.98 ? -100 : -50}%)` });
  }
  return labels;
}
