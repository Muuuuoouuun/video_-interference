/**
 * The joined timeline: one version with inserted videos between its scenes, so everything behind an insert is pushed
 * back by its length. Version frames stay the only coordinates that are saved and shown with feedback; joined frames
 * say where something stands on the timeline and when it plays. Without inserts both are the same number.
 *
 * A gap opens in front of version frame `at` and is `length` frames long; `at === baseFrames` is behind the last scene.
 * Boundaries are half-open canonical 30 fps frames.
 */
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** `inserts` are ordered `{ id, at, length }`. */
export function buildSequence(baseFrames, inserts = []) {
  let shift = 0;
  const gaps = inserts.map(({ id, at, length }) => { const gap = { id, at, start: at + shift, length }; shift += length; return gap; });
  return { baseFrames, frames: baseFrames + shift, gaps };
}

/** Joined frame at which a version frame is shown. */
export function toSequence(sequence, frame) {
  let position = frame;
  for (const gap of sequence.gaps) if (gap.at <= frame) position += gap.length;
  return position;
}

/** Joined end of a half-open version range: an insert behind its last frame is not part of it. */
export function endToSequence(sequence, frameOut) {
  return frameOut > 0 ? toSequence(sequence, frameOut - 1) + 1 : 0;
}

/** The version frame that stands for a gap: the scene right behind it, or the last frame at the end. */
export function gapFrame(sequence, gap) {
  return Math.min(gap.at, sequence.baseFrames - 1);
}

/** What is at a joined frame: a version frame, or `offset` frames into gap number `index`. */
export function fromSequence(sequence, position) {
  const at = clamp(position, 0, sequence.frames - 1);
  let shift = 0;
  for (const [index, gap] of sequence.gaps.entries()) {
    if (at < gap.start) break;
    if (at < gap.start + gap.length) return { frame: gapFrame(sequence, gap), index, offset: at - gap.start };
    shift += gap.length;
  }
  return { frame: at - shift, index: -1, offset: 0 };
}

/** The version boundary (0–baseFrames) nearest to a joined one. Anywhere in a gap means the cut it sits in. */
export function boundaryFromSequence(sequence, position) {
  const at = clamp(position, 0, sequence.frames);
  let shift = 0;
  for (const gap of sequence.gaps) {
    if (at < gap.start) break;
    if (at <= gap.start + gap.length) return gap.at;
    shift += gap.length;
  }
  return at - shift;
}

/**
 * A joined frame as something that can be saved: version frame `startFrame`, or, over inserted video, `into` frames
 * behind the front of what is inserted there. Trimming or adding inserts behind it then leaves the clip where it is.
 */
export function anchorInSequence(sequence, position) {
  const { index } = fromSequence(sequence, position);
  if (index < 0) return { startFrame: boundaryFromSequence(sequence, position), into: null };
  const { at } = sequence.gaps[index];
  return { startFrame: at, into: clamp(position, 0, sequence.frames - 1) - sequence.gaps.find(gap => gap.at === at).start };
}

/** The joined frame a saved anchor means now. Once too little is inserted there, that is the scene behind it. */
export function anchorToSequence(sequence, startFrame, into = null) {
  const scene = toSequence(sequence, startFrame), front = sequence.gaps.find(gap => gap.at === startFrame)?.start;
  return into === null || front === undefined ? scene : Math.min(scene, front + into);
}

/**
 * Where a video dropped at a joined frame goes: a cut of the version and, when other inserts already sit in that cut,
 * the one it belongs next to. Dropping on the last frame means behind it.
 */
export function insertPlace(sequence, position) {
  const { frame, index, offset } = fromSequence(sequence, position);
  if (index >= 0) {
    const gap = sequence.gaps[index], after = position >= sequence.frames || offset >= gap.length / 2;
    return { startFrame: gap.at, beside: { id: gap.id, side: after ? 'after' : 'before' } };
  }
  const startFrame = position >= sequence.frames - 1 && sequence.baseFrames > 1 ? sequence.baseFrames : frame;
  const neighbour = sequence.gaps.findLast(gap => gap.at === startFrame);
  return { startFrame, beside: neighbour ? { id: neighbour.id, side: 'after' } : null };
}

/** The version's own scenes as pieces of the joined timeline. */
export function sequencePieces(sequence) {
  const cuts = [...new Set([0, ...sequence.gaps.map(gap => gap.at), sequence.baseFrames])].sort((a, b) => a - b);
  return cuts.slice(0, -1).map((frameIn, index) => ({ frameIn, frameOut: cuts[index + 1], start: toSequence(sequence, frameIn) }));
}
