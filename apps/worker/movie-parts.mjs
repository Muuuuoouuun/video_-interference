import { sequencePieces } from '../../packages/core/clip-sequence.mjs';
import { shownSourceFrame } from '../../packages/core/live-version.mjs';

/** About eight seconds. Longer parts would encode much more than what changed, shorter ones start an encoder too often. */
export const PART_FRAMES = 240;

/**
 * The finished picture as parts that are encoded one by one. Their edges lie on frames of the original, so an edit
 * changes the parts it touches, and the ones behind it only move: those are taken from an earlier export.
 *
 * `start` counts joined frames, `frameIn` version frames. `scenes` say which pictures of the original (`from`–`to`)
 * fill `frames` frames; with a changed speed, `origin` and `step` say where in the sped scene the part begins.
 * A part without version frames (`gap`) stands where a video was inserted and shows black under it.
 */
export function movieParts(timelineMap, sequence) {
  const parts = [], pieces = sequencePieces(sequence);
  let segment = 0;
  for (const piece of pieces) {
    let part = null, cell = -1;
    for (let frame = piece.frameIn; frame < piece.frameOut; frame++) {
      while (frame >= timelineMap[segment].outputOut) segment++;
      const { sourceIn, outputIn, speed } = timelineMap[segment], shown = shownSourceFrame([timelineMap[segment]], frame), here = Math.floor(shown / PART_FRAMES);
      if (!part || here !== cell || part.frames === PART_FRAMES) { part = { start: piece.start + frame - piece.frameIn, frameIn: frame, frames: 0, scenes: [] }; parts.push(part); cell = here; }
      part.frames++;
      const scene = part.scenes.at(-1);
      if (scene?.segment === segment) { scene.frames++; scene.to = shown + 1; }
      else part.scenes.push({ segment, from: shown, to: shown + 1, speed, frames: 1, ...(speed === 1 ? {} : { origin: sourceIn, step: frame - outputIn }) });
    }
  }
  for (const gap of sequence.gaps) for (let into = 0; into < gap.length; into += PART_FRAMES) {
    parts.push({ start: gap.start + into, gap: true, frames: Math.min(PART_FRAMES, gap.length - into), scenes: [] });
  }
  for (const part of parts) for (const scene of part.scenes) delete scene.segment;
  return parts.sort((left, right) => left.start - right.start);
}

/** The stretch of a half-open range that falls into one part, counted from the part's own start; null outside it. */
export function withinPart({ frameIn, frameOut }, start, frames) {
  const range = { frameIn: Math.max(0, frameIn - start), frameOut: Math.min(frames, frameOut - start) };
  return range.frameOut > range.frameIn ? range : null;
}
