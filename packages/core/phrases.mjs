import { SILENT, findPauses, quietLevel } from './silence.mjs';

/** A breath between two phrases is this long at least. Shorter gaps are part of a word. */
const BREATH = 8;
/** Who says less than this between two breaths has not said a phrase; it goes with the one before or after. */
const SHORT = 18;
/** Talk without a breath, music or a quiet film is divided so that no phrase gets longer than this. */
const LONG = 210;
/** So far from where it would be even, a division may lie at a quieter place. */
const AROUND = 30;

/**
 * The stretches of a version a person means by "here": what is said between two breaths, or without speech the time from
 * one cut to the next. They follow each other without gaps from the first frame to the last, so every frame has one.
 *
 * `levels` are the decibels of every frame as `versionLevels` answers them, `cuts` the first frames of new scenes. Both
 * come from arithmetic on this computer. A phrase ends in the middle of a breath: it can be cut out without a click, and
 * what is left still breathes.
 */
export function findPhrases(levels, cuts = [], frames = levels.length) {
  if (frames <= 0) return [];
  const quiet = levels.length ? quietLevel(levels) : null, phrases = [];
  const breaths = quiet === null ? [] : findPauses(levels, { minFrames: BREATH, quiet }).filter(breath => breath.frameIn > 0 && breath.frameOut < frames);
  const end = levels.findLastIndex(level => quiet !== null && level >= quiet) + 1;
  let start = 0, voice = Math.max(0, levels.findIndex(level => quiet !== null && level >= quiet));
  for (const breath of breaths) {
    if (breath.frameIn - voice < SHORT || end - breath.frameOut < SHORT) continue;
    const edge = Math.round((breath.frameIn + breath.frameOut) / 2);
    phrases.push({ frameIn: start, frameOut: edge }); start = edge; voice = breath.frameOut;
  }
  phrases.push({ frameIn: start, frameOut: frames });
  return phrases.flatMap(phrase => divide(phrase, cuts, levels));
}

/** Where nobody breathes, the picture says where something new begins, and then the quietest moment does. */
function divide({ frameIn, frameOut }, cuts, levels) {
  if (frameOut - frameIn <= LONG) return [{ frameIn, frameOut }];
  const edges = [frameIn];
  for (const cut of [...cuts].sort((left, right) => left - right)) if (cut - edges.at(-1) >= SHORT && frameOut - cut >= SHORT) edges.push(cut);
  edges.push(frameOut);
  return edges.slice(1).flatMap((end, index) => {
    const start = edges[index], count = Math.ceil((end - start) / LONG), places = [start];
    for (let step = 1; step < count; step++) {
      const even = start + Math.round(step * (end - start) / count); let place = even;
      for (let away = 1; away <= AROUND; away++) for (const frame of [even - away, even + away]) if ((levels[frame] ?? SILENT) < (levels[place] ?? SILENT)) place = frame;
      places.push(place);
    }
    places.push(end);
    return places.slice(1).map((out, at) => ({ frameIn: places[at], frameOut: out }));
  });
}

/** Which phrase a frame lies in, by halving: an hour of video has thousands. */
export function phraseIndex(phrases, frame) {
  let low = 0, high = phrases.length - 1;
  while (low < high) { const middle = (low + high + 1) >> 1; if (phrases[middle].frameIn <= frame) low = middle; else high = middle - 1; }
  return low;
}

/**
 * What a key marks: the phrase under the playhead, and when that is marked already, one more in the direction given.
 * `marked` is the stretch marked now, or null. Answers a stretch in frames.
 */
export function markPhrase(phrases, frame, marked = null, direction = 1) {
  if (!phrases.length) return null;
  const here = phrases[phraseIndex(phrases, frame)];
  if (!marked) return { ...here };
  const first = phraseIndex(phrases, marked.frameIn), last = phraseIndex(phrases, marked.frameOut - 1);
  // Only a stretch made of whole phrases grows; one that was pulled by hand is replaced.
  if (phrases[first].frameIn !== marked.frameIn || phrases[last].frameOut !== marked.frameOut || frame < marked.frameIn || frame > marked.frameOut) return { ...here };
  return direction > 0 ? { frameIn: marked.frameIn, frameOut: phrases[Math.min(phrases.length - 1, last + 1)].frameOut } : { frameIn: phrases[Math.max(0, first - 1)].frameIn, frameOut: marked.frameOut };
}
