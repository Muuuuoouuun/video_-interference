/**
 * Finds the pauses of a talk from how loud each frame is. It is plain arithmetic on this computer: it hears level, not
 * words, so what it finds is shown first and only cut when a person says so.
 *
 * Levels are whole decibels below full scale, one per 30 fps frame: 0 is as loud as a file can be, -90 is nothing.
 */
export const SILENT = -90;
/** A pause as long as this or longer is offered at first. */
export const PAUSE_FRAMES = 21;
/** What stays of a pause: the last syllable dies away, and the next word is not cut into. */
const TAIL = 4, HEAD = 3;
/** A click or a tap this short does not end a pause. */
const BLIP = 2;

/**
 * How loud each frame of a version is, from the levels of the file it plays. A fast frame takes the loudest it passes.
 * `heard` counts changed volume in. Pauses are looked for without it: a scene that was muted on purpose is not one.
 */
export function versionLevels(timelineMap, levels, { heard = false } = {}) {
  const result = [];
  for (const { sourceIn, sourceOut, outputIn, outputOut, volume } of timelineMap) {
    const ratio = (sourceOut - sourceIn) / (outputOut - outputIn), gain = heard && volume !== 1 ? volume > 0 ? 20 * Math.log10(volume) : SILENT : 0;
    for (let step = 0; step < outputOut - outputIn; step++) {
      const from = sourceIn + Math.floor(step * ratio), to = Math.min(sourceOut, Math.max(from + 1, sourceIn + Math.ceil((step + 1) * ratio - 1e-6)));
      let level = SILENT;
      for (let frame = from; frame < to; frame++) level = Math.max(level, levels[frame] ?? SILENT);
      result.push(Math.max(SILENT, Math.min(0, level + gain)));
    }
  }
  return result;
}

/** The levels that these shares of all frames stay below. */
function shares(levels, ...places) {
  const sorted = [...levels].sort((left, right) => left - right);
  return places.map(share => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]);
}

/**
 * The level below which a frame counts as quiet, or null when nothing in it can be heard. It lies between the room and
 * the voice, and always clearly under the voice, so steady music has no pauses.
 */
export function quietLevel(levels) {
  const [room, loud] = shares(levels, 0.05, 0.95);
  if (loud === undefined || loud < -55) return null;
  return Math.round(Math.min(loud - 14, Math.max(loud - 32, room + 5, room + 0.35 * (loud - room))));
}

/** Pauses of at least `minFrames` as the stretches to take out, in frames of the version the levels belong to. */
export function findPauses(levels, { minFrames = PAUSE_FRAMES, quiet = quietLevel(levels) } = {}) {
  if (quiet === null) return [];
  const runs = [];
  for (let frame = 0; frame < levels.length; frame++) {
    if (levels[frame] >= quiet) continue;
    const last = runs.at(-1);
    if (last && frame - last.frameOut <= BLIP) last.frameOut = frame + 1; else runs.push({ frameIn: frame, frameOut: frame + 1 });
  }
  return runs.filter(run => run.frameOut - run.frameIn >= minFrames).map(({ frameIn, frameOut }) => ({
    // Before the first word and after the last one nothing has to stay.
    frameIn: frameIn === 0 ? 0 : frameIn + TAIL, frameOut: frameOut === levels.length ? frameOut : frameOut - HEAD,
  })).filter(range => range.frameOut > range.frameIn);
}

/** What lies this far below the loudest sound is drawn as nothing. */
const DRAWN = 48;
/** The level that fills the drawing, so a quiet recording can be read as well as a loud one. A single bang does not count. */
export const fullLevel = levels => Math.max(-36, shares(levels, 0.99)[0] ?? SILENT);
/** Where a level stands in a drawing of the sound, from 0 at the bottom to 1. */
export const soundHeight = (level, full) => Math.max(0, Math.min(1, 1 + (level - full) / DRAWN));
/** The sound from one frame to another as at most `bars` heights. Where frames share a bar the loudest one shows. */
export function soundBars(levels, frameIn, frameOut, bars, full = fullLevel(levels)) {
  const length = frameOut - frameIn, count = Math.max(0, Math.min(Math.round(bars), length));
  return Array.from({ length: count }, (_, index) => {
    let level = SILENT;
    for (let frame = frameIn + Math.floor(index * length / count); frame < frameIn + Math.floor((index + 1) * length / count); frame++) level = Math.max(level, levels[frame] ?? SILENT);
    return soundHeight(level, full);
  });
}
