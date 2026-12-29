import { sequencePieces } from '../../packages/core/clip-sequence.mjs';
import { shownFrameInSegment } from '../../packages/core/live-version.mjs';

/** About eight seconds. Longer parts would encode much more than what changed, shorter ones start an encoder too often. */
export const PART_FRAMES = 240;

// Jump to the next source cell without walking its frames. At fractional speeds
// the last frame may repeat, so use the same rounding rule as playback.
function sceneEnd(segment, first, limit, edge) {
  if (segment.speed === 1) return Math.min(limit, segment.outputIn + edge - segment.sourceIn);
  if (shownFrameInSegment(segment, limit - 1) < edge) return limit;
  let low = first + 1, high = limit - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (shownFrameInSegment(segment, mid) < edge) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * The finished picture as parts that are encoded one by one. Their edges lie on frames of the original, so an edit
 * changes the parts it touches, and the ones behind it only move: those are taken from an earlier export.
 *
 * `start` counts joined frames, `frameIn` version frames. `scenes` say which pictures of the original (`from`–`to`)
 * fill `frames` frames; with a changed speed, `origin` and `step` say where in the sped scene the part begins.
 * A part without version frames (`gap`) stands where a video was inserted and shows black under it.
 */
export function movieParts(timelineMap, sequence) {
  const parts = [];
  let index = 0;
  for (const piece of sequencePieces(sequence)) {
    let frame = piece.frameIn, part, edge = 0;
    while (frame < piece.frameOut) {
      while (frame >= timelineMap[index].outputOut) index++;
      const segment = timelineMap[index], from = shownFrameInSegment(segment, frame);
      if (!part || from >= edge || part.frames === PART_FRAMES) {
        edge = (Math.floor(from / PART_FRAMES) + 1) * PART_FRAMES;
        part = { start: piece.start + frame - piece.frameIn, frameIn: frame, frames: 0, scenes: [] };
        parts.push(part);
      }
      const limit = Math.min(piece.frameOut, segment.outputOut, frame + PART_FRAMES - part.frames);
      const end = sceneEnd(segment, frame, limit, edge);
      const scene = { from, to: shownFrameInSegment(segment, end - 1) + 1, speed: segment.speed, frames: end - frame };
      if (segment.speed !== 1) {
        scene.origin = segment.sourceIn;
        scene.step = frame - segment.outputIn;
      }
      part.scenes.push(scene);
      part.frames += scene.frames;
      frame = end;
    }
  }
  for (const gap of sequence.gaps) for (let into = 0; into < gap.length; into += PART_FRAMES) {
    parts.push({ start: gap.start + into, gap: true, frames: Math.min(PART_FRAMES, gap.length - into), scenes: [] });
  }
  return parts.sort((left, right) => left.start - right.start);
}

/** The stretch of a half-open range that falls into one part, counted from the part's own start; null outside it. */
export function withinPart({ frameIn, frameOut }, start, frames) {
  const range = { frameIn: Math.max(0, frameIn - start), frameOut: Math.min(frames, frameOut - start) };
  return range.frameOut > range.frameIn ? range : null;
}
