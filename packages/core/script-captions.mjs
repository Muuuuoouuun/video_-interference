/**
 * Turns pasted text into captions. Subtitle files (SRT, WebVTT) and transcripts with a time in front of each line bring
 * their own times. A plain script has none: its lines are spread over the stretches where somebody speaks, in proportion
 * to how long they take to say, and change at a pause where one is near. That is arithmetic on loudness and letters, not
 * speech recognition, so whoever shows the result says that the places are an estimate (`kind: 'spread'`).
 */
const FPS = 30;
/** Letters a caption may have before it is divided; a Hangul syllable counts as one, a Latin letter as about half. */
export const CAPTION_LETTERS = 26;
/** A caption comes a little before its first word and stays a little after the last one. */
const LEAD = 2, HOLD = 7, JOIN = 14, SHORTEST = 15;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const lettersOf = text => Array.from(text).reduce((sum, sign) => sum + (/[\u1100-\ud7ff\u3040-\u9fff\uf900-\ufaff]/u.test(sign) ? 1 : /\s/u.test(sign) ? 0.35 : 0.55), 0);

/** About how many syllables a text has when it is read out. */
export function spokenLength(text) {
  let length = 0;
  for (const [word] of String(text).normalize('NFC').matchAll(/[\uac00-\ud7a3]|\d[\d.,]*|[a-z']+|\p{L}/giu)) {
    if (/^\d/.test(word)) length += word.replace(/[.,]/g, '').length * 1.6;
    // Letters of an abbreviation are read one by one: AI, MP4, URL.
    else if (/^[A-Z]{2,5}$/.test(word)) length += word.length * 1.6;
    else if (/^[a-z']/i.test(word)) length += Math.max(1, (word.toLowerCase().replace(/(?<=[a-z]{2})e$/, '').match(/[aeiouy]+/g) ?? []).length);
    else length++;
  }
  return length;
}

/** Words that lean on the one before them, so a caption does not begin with one: "할 수 | 있다" and not "할 | 수 있다". */
const LEANING = /^(수|것|것이|것은|것을|건|게|걸|때|때는|때문에|줄|뿐|만큼|대로|채|채로|지|등|중|중에|번|개|명|분|년|월|일|시|초|원|및|적|적이|편|데)[.,!?…]*$/u;
/** English words that belong to what follows them, so a caption does not end with one. */
const POINTING = /^(a|an|the|and|or|but|if|when|because|that|which|who|of|in|on|at|to|for|from|with|by|as|is|are|was|were|i|we|you|he|she|it|they|my|your|our|his|her|their|this|not|do|does|can|will|would)$/i;
/** Divides a line that is too long to be read at a glance: where a clause ends if possible, else into like parts. */
function divide(line, limit) {
  const words = line.split(/\s+/u), size = lettersOf(line), count = Math.ceil(size / limit - 0.02);
  if (count < 2 || words.length < 2) return [line];
  // best[i]: the cheapest way to divide the first i words.
  const target = size / count, best = [{ cost: 0, from: 0 }];
  for (let end = 1; end <= words.length; end++) {
    let choice = { cost: Infinity, from: end - 1 };
    for (let from = end - 1; from >= 0; from--) {
      const length = lettersOf(words.slice(from, end).join(' ')), last = words[end - 1], next = words[end];
      if (length > limit && end - from > 1) break;
      const place = next === undefined ? 0 : /[,;:、，]$/u.test(last) ? -0.12 : LEANING.test(next) || POINTING.test(last) ? 0.5 : /(고|며|면|서|니까|지만|는데|은데|려고|도록)$/u.test(last) ? -0.05 : 0.08;
      const cost = best[from].cost + ((length - target) / limit) ** 2 + place;
      if (cost < choice.cost) choice = { cost, from };
    }
    best.push(choice);
  }
  const parts = [];
  for (let end = words.length; end > 0; end = best[end].from) parts.unshift(words.slice(best[end].from, end).join(' '));
  return parts;
}
/** The captions of a script: every line break and every end of a sentence begins a new one. */
export function splitScript(text, limit = CAPTION_LETTERS) {
  return String(text).replace(/\r\n?/g, '\n').split(/\n+/).map(line => line.trim().replace(/\s+/gu, ' ')).filter(Boolean).flatMap(line => {
    const sentences = [];
    for (const sentence of line.split(/(?<=[^\d\s][.?!…。？！]["'”’)\]]?)\s+/u)) {
      // "네." alone would only flash by.
      const joined = sentences.length ? `${sentences.at(-1)} ${sentence}` : sentence;
      if (sentences.length && (lettersOf(sentences.at(-1)) < 5 || lettersOf(sentence) < 4) && lettersOf(joined) <= limit) sentences[sentences.length - 1] = joined; else sentences.push(sentence);
    }
    return sentences.flatMap(sentence => divide(sentence, limit));
  });
}

const CLOCK = String.raw`(?:(\d{1,2}):)?(\d{1,3}):(\d{2})(?:[.,](\d{1,3}))?`;
const CUE = new RegExp(String.raw`^\s*${CLOCK}\s*-->\s*${CLOCK}`), STAMP = new RegExp(String.raw`^\s*[[(]?${CLOCK}[\])]?(?:\s*[-–:]\s*|\s+|$)`);
const framesOf = ([hours, minutes, seconds, part]) => Math.round((Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(`0.${part ?? 0}`)) * FPS);
const clean = text => text.replace(/<[^<>\n]*>/g, '').replace(/\{\\[^{}\n]*\}/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();

/** Captions that say when they are shown, or null for a text without times. */
export function readTimedText(text) {
  const lines = String(text).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split('\n'), cues = [];
  if (lines.some(line => CUE.test(line))) {
    for (let index = 0; index < lines.length; index++) {
      const match = CUE.exec(lines[index]);
      if (!match) continue;
      const words = [];
      for (index++; index < lines.length && lines[index].trim() && !CUE.test(lines[index]); index++) words.push(lines[index]);
      // Without an empty line in between, the number of the next cue is not part of this text.
      if (index < lines.length && CUE.test(lines[index])) { index--; if (/^\s*\d+\s*$/.test(words.at(-1) ?? '')) words.pop(); }
      const content = clean(words.join('\n')), frameIn = framesOf(match.slice(1, 5)), frameOut = framesOf(match.slice(5, 9));
      if (content && frameOut > frameIn) cues.push({ frameIn, frameOut, text: content });
    }
    return cues.length ? cues.sort((left, right) => left.frameIn - right.frameIn) : null;
  }
  // A transcript as copied from a video page: a time, then what is said from there on.
  let stamps = 0, words = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const match = STAMP.exec(line);
    if (match) { stamps++; cues.push({ frameIn: framesOf(match.slice(1, 5)), frameOut: null, text: line.slice(match[0].length).trim() }); }
    else if (cues.length) cues.at(-1).text = `${cues.at(-1).text} ${line.trim()}`.trim(); else words++;
  }
  const spoken = cues.filter(cue => cue.text);
  if (stamps < 2 || words > 2 || spoken.length < 2 || cues.some((cue, index) => index && cue.frameIn < cues[index - 1].frameIn)) return null;
  return spoken.map((cue, index) => {
    const readable = cue.frameIn + Math.round((1.2 + spokenLength(cue.text) / 3.5) * FPS), next = cues.find(other => other.frameIn > cue.frameIn)?.frameIn ?? Infinity;
    return { ...cue, text: clean(cue.text), frameOut: Math.min(readable, next), index };
  }).map(({ frameIn, frameOut, text: content }) => ({ frameIn, frameOut, text: content })).filter(cue => cue.text && cue.frameOut > cue.frameIn);
}

/** The stretches of `within` that are not pauses. A cough or a click between two pauses does not count as speech. */
export function speechRuns(pauses, within) {
  const runs = [];
  let from = within.frameIn;
  for (const pause of [...pauses].sort((left, right) => left.frameIn - right.frameIn)) {
    if (pause.frameOut <= from || pause.frameIn >= within.frameOut) continue;
    if (pause.frameIn - from >= 8) runs.push({ frameIn: from, frameOut: pause.frameIn });
    from = Math.max(from, pause.frameOut);
  }
  if (within.frameOut - from >= 8) runs.push({ frameIn: from, frameOut: within.frameOut });
  return runs.length ? runs : [{ ...within }];
}

/**
 * What a place for a change costs, in the same measure as a line that takes longer or shorter than its share. A sentence
 * ends at a pause, the longer the likelier; inside a sentence one draws breath only shortly.
 */
const LOOSE = 5, ENDING = 2.5;
const pauseGain = (length, ends) => ends ? 1.5 + Math.min(length, 45) / 8 : 1 + Math.min(length, 9) / 9 - Math.max(0, Math.min(length, 45) - 12) / 12;
/** What a pause in the middle of a line costs. */
const pauseInside = length => Math.min(length, 45) / 14;
/**
 * Spreads lines over the speech. Works in frames of speech, with the pauses left out, and looks for the changes that
 * give every line about its share of the time and lie at pauses. Exact for these rules; nothing is tried at random.
 */
function spread(lines, runs) {
  const starts = [0]; for (const run of runs) starts.push(starts.at(-1) + run.frameOut - run.frameIn);
  const total = starts.at(-1), weights = lines.map(line => Math.max(1, spokenLength(line))), sum = weights.reduce((left, right) => left + right, 0);
  const pauses = runs.slice(1).map((run, index) => ({ at: starts[index + 1], length: run.frameIn - runs[index].frameOut }));
  // passed(at): what all pauses before a place cost together, so the ones inside a line are a difference of two.
  const sums = [0]; for (const pause of pauses) sums.push(sums.at(-1) + pauseInside(pause.length));
  let seen = 0; const passed = pauses.length ? at => { while (seen < pauses.length && pauses[seen].at < at) seen++; while (seen > 0 && pauses[seen - 1].at >= at) seen--; return sums[seen]; } : () => 0;
  const step = Math.max(3, Math.round(total / 4000)), reach = Math.max(240, total * 0.12);
  let row = [{ at: 0, after: 0, cost: 0, before: null }], expected = 0;
  for (const [index, weight] of weights.entries()) {
    const share = weight / sum * total, next = [], last = index === weights.length - 1, ends = /[.?!…。？！]["'”’)\]]?$/u.test(lines[index]);
    expected += share;
    const places = last ? [{ at: total, cost: 0, after: 0 }] : pauses.filter(pause => Math.abs(pause.at - expected) <= reach * 2).map(pause => ({ at: pause.at, cost: -pauseGain(pause.length, ends), after: pauseInside(pause.length) }));
    if (!last) for (let at = Math.max(step, Math.round((expected - reach) / step) * step); at <= Math.min(total - 1, expected + reach); at += step) places.push({ at, cost: ends ? ENDING : 0, after: 0 });
    places.sort((left, right) => left.at - right.at);
    // A line takes neither a fraction nor a multiple of its share, so most pairs need no look, unless nothing else is left.
    const longest = share * 3 + 90; let first = 0;
    for (const place of places) {
      const before = passed(place.at); let choice = null;
      while (first < row.length - 1 && place.at - row[first].at > longest) first++;
      for (let from = first; from < row.length; from++) {
        const state = row[from], length = place.at - state.at;
        if (length < 1) break;
        const cost = state.cost + (length - share) ** 2 / (LOOSE * share) + Math.max(0, before - state.after) + place.cost;
        if (!choice || cost < choice.cost) choice = { at: place.at, after: before + place.after, cost, before: state };
      }
      if (choice) next.push(choice);
    }
    if (!next.length) return null;
    row = next;
  }
  const changes = [];
  for (let state = row[0]; state; state = state.before) changes.unshift(state.at);
  const real = (at, side) => {
    // A change at a pause ends one line in front of it and begins the next one behind it.
    const run = side === 'end' ? starts.findIndex((start, index) => index > 0 && at <= start) - 1 : Math.min(runs.length - 1, starts.findLastIndex(start => start <= at));
    return runs[run].frameIn + at - starts[run];
  };
  return lines.map((text, index) => ({ text, frameIn: real(changes[index], 'start'), frameOut: real(changes[index + 1], 'end') }));
}

/** Leaves no caption too short to be seen, no flicker between two of them and nothing outside `within`. */
function settle(captions, within) {
  const result = [];
  for (const caption of captions) {
    const frameIn = clamp(caption.frameIn, result.at(-1)?.frameOut ?? within.frameIn, within.frameOut), frameOut = clamp(Math.max(caption.frameOut, frameIn + SHORTEST), frameIn, within.frameOut);
    if (frameOut > frameIn) result.push({ ...caption, frameIn, frameOut });
  }
  return result;
}

/**
 * Captions for a version, in its frames. `pauses` are its quiet stretches (`findPauses` with a short minimum), or empty
 * when it has no sound. `within` limits them to a selected stretch. `perSecond` says how fast one would have to speak;
 * above about 11 syllables the text is not what is being said there.
 */
export function scriptCaptions(text, { durationFrames, pauses = [], within = { frameIn: 0, frameOut: durationFrames }, limit = CAPTION_LETTERS }) {
  const timed = readTimedText(text);
  if (timed) {
    const inside = timed.filter(cue => cue.frameIn < durationFrames), captions = [];
    for (const cue of inside) {
      const frameOut = Math.min(cue.frameOut, durationFrames), parts = lettersOf(cue.text) > limit * 1.7 ? splitScript(cue.text.replace(/\n/g, ' '), limit) : [cue.text];
      const total = parts.reduce((sum, part) => sum + Math.max(1, spokenLength(part)), 0);
      let from = cue.frameIn, said = 0;
      for (const part of parts) { said += Math.max(1, spokenLength(part)); const to = Math.round(cue.frameIn + (frameOut - cue.frameIn) * said / total); captions.push({ text: part, frameIn: from, frameOut: to }); from = to; }
    }
    return { kind: 'timed', captions: captions.filter(caption => caption.frameOut > caption.frameIn), dropped: timed.length - inside.length, perSecond: null };
  }
  const lines = splitScript(text, limit);
  if (!lines.length) return { kind: 'spread', captions: [], dropped: 0, perSecond: 0 };
  const runs = speechRuns(pauses, within), seconds = runs.reduce((sum, run) => sum + run.frameOut - run.frameIn, 0) / FPS;
  const perSecond = lines.reduce((sum, line) => sum + spokenLength(line), 0) / seconds;
  if (lines.length * SHORTEST > within.frameOut - within.frameIn) return { kind: 'spread', captions: [], dropped: lines.length, perSecond };
  const placed = spread(lines, runs) ?? [];
  const shown = placed.map((caption, index) => {
    const before = placed[index - 1]?.frameOut ?? within.frameIn, after = placed[index + 1]?.frameIn ?? within.frameOut;
    const frameIn = Math.max(before, caption.frameIn - LEAD), end = Math.min(after - LEAD, caption.frameOut + HOLD);
    return { ...caption, frameIn, frameOut: after - LEAD - caption.frameOut <= JOIN && index < placed.length - 1 ? Math.max(caption.frameOut, after - LEAD) : Math.max(caption.frameOut, Math.min(end, within.frameOut)) };
  });
  return { kind: 'spread', captions: settle(shown, within), dropped: 0, perSecond };
}
