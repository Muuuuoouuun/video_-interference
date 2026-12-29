import { shownSourceFrame } from './live-version.mjs';

/**
 * Thumbnails along a timeline. The strip holds pictures of one file; each place of the timeline shows the picture
 * nearest to what plays there, so cutting or speeding up a scene needs no new pictures.
 *
 * `pieces` are the stretches between inserted videos. A tile never runs over a joint, so scenes stay apart.
 */
export function stripTiles({ timelineMap, durationFrames, frames, pieces, slots = 12 }) {
  const edges = new Set([0, durationFrames]);
  for (let index = 1; index < slots; index++) edges.add(Math.round(durationFrames * index / slots));
  const joints = new Set();
  timelineMap.forEach((segment, index) => { const before = timelineMap[index - 1]; if (before && before.sourceOut !== segment.sourceIn) joints.add(segment.outputIn); });
  for (const joint of joints) {
    // A sliver beside a joint would only be a stripe of colour.
    for (const edge of edges) if (edge > 0 && edge < durationFrames && !joints.has(edge) && Math.abs(edge - joint) < durationFrames / slots / 3) edges.delete(edge);
    edges.add(joint);
  }
  const cuts = [...new Set([...edges, ...pieces.flatMap(piece => [piece.frameIn, piece.frameOut])])].sort((left, right) => left - right);
  const tiles = [];
  for (const piece of pieces) for (let index = 0; index + 1 < cuts.length; index++) {
    const frameIn = Math.max(cuts[index], piece.frameIn), frameOut = Math.min(cuts[index + 1], piece.frameOut);
    if (frameOut <= frameIn) continue;
    const source = shownSourceFrame(timelineMap, Math.floor((frameIn + frameOut) / 2));
    tiles.push({ frameIn, frameOut, start: piece.start + frameIn - piece.frameIn, cell: nearest(frames, source ?? 0), joint: joints.has(frameIn) });
  }
  return tiles;
}

function nearest(frames, target) {
  let best = 0;
  for (let index = 1; index < frames.length; index++) if (Math.abs(frames[index] - target) < Math.abs(frames[best] - target)) best = index;
  return best;
}
