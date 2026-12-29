import { sequencePieces } from '../../packages/core/clip-sequence.mjs';
import { shownSourceFrame } from '../../packages/core/live-version.mjs';
import { PART_FRAMES } from './movie-parts.mjs';

/** Pictures in a group of the copy made at import: half a second, as video sites recommend for uploads. */
export const GROUP_FRAMES = 15;
/** A part is only divided at an edge of the original's grid once it has this many pictures; shorter ones are not worth an encoder of their own. */
const WORTH = 90;

/**
 * The finished picture as stretches that are copied and parts that have to be encoded.
 *
 * The copy made at import has the settings of a finished movie and closed groups of pictures. A group that is shown
 * whole, at its own speed and with nothing over it is therefore finished already (`copy`: pictures `from`–`to` of the
 * copy). What remains are the groups an edit touches: around a cut, under a caption or a laid video, with another speed.
 * Those come as the parts that `movie-parts.mjs` describes, and get longer only while everything around them changes.
 *
 * `graphics` are ranges in version frames, `clips` in joined frames; whatever lies there is drawn over the picture.
 */
export function movieGroups(timelineMap, sequence, { sourceFrames, graphics = [], clips = [], group = GROUP_FRAMES }) {
  const covered = new Uint8Array(sequence.frames), pieces = [];
  for (const { frameIn, frameOut } of clips) covered.fill(1, Math.max(0, frameIn), Math.min(sequence.frames, frameOut));
  const versionPieces = sequencePieces(sequence);
  for (const { frameIn, frameOut } of graphics) for (const piece of versionPieces) covered.fill(1, piece.start + Math.max(0, frameIn - piece.frameIn), Math.max(piece.start, piece.start + Math.min(piece.frameOut, frameOut) - piece.frameIn));

  let segment = 0;
  for (const piece of versionPieces) {
    let part = null, cell = -1, copy = null;
    for (let frame = piece.frameIn; frame < piece.frameOut;) {
      while (frame >= timelineMap[segment].outputOut) segment++;
      const { sourceIn, outputIn, outputOut, speed } = timelineMap[segment], shown = shownSourceFrame([timelineMap[segment]], frame), start = piece.start + frame - piece.frameIn;
      const whole = Math.min(group, sourceFrames - shown);
      if (speed === 1 && shown % group === 0 && frame + whole <= Math.min(outputOut, piece.frameOut) && !covered.subarray(start, start + whole).includes(1)) {
        if (copy?.copy.to === shown) { copy.copy.to += whole; copy.frames += whole; } else pieces.push(copy = { start, frames: whole, copy: { from: shown, to: shown + whole } });
        part = null; frame += whole; continue;
      }
      const here = Math.floor(shown / PART_FRAMES);
      // Everything between the first and the last picture of a part is read, so scenes from far apart do not share one.
      if (!part || part.frames === PART_FRAMES || here !== cell && (part.frames >= WORTH || Math.abs(shown - part.scenes[0].from) >= PART_FRAMES)) pieces.push(part = { start, frameIn: frame, frames: 0, scenes: [] });
      copy = null; cell = here; part.frames++; frame++;
      const scene = part.scenes.at(-1);
      if (scene?.segment === segment) { scene.frames++; scene.to = shown + 1; }
      else part.scenes.push({ segment, from: shown, to: shown + 1, speed, frames: 1, ...(speed === 1 ? {} : { origin: sourceIn, step: frame - 1 - outputIn }) });
    }
  }
  for (const gap of sequence.gaps) for (let into = 0; into < gap.length; into += PART_FRAMES) pieces.push({ start: gap.start + into, gap: true, frames: Math.min(PART_FRAMES, gap.length - into), scenes: [] });
  for (const part of pieces) for (const scene of part.scenes ?? []) delete scene.segment;
  return pieces.sort((left, right) => left.start - right.start);
}
