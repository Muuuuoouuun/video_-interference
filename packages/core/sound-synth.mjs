/**
 * Small building blocks for sound effects made by code: oscillators, noise, moving filters, bells, a room. Everything is
 * computed from numbers alone, so the same effect always has the same samples and needs no file and no licence.
 */
export const RATE = 48000;
const TAU = Math.PI * 2;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const samplesOf = seconds => Math.round(seconds * RATE);
const at = (value, time) => typeof value === 'function' ? value(time) : value;

/** Repeatable random numbers from 0 to 1. */
export function randomFrom(seed) {
  let state = seed >>> 0;
  return () => { state = state + 0x6D2B79F5 | 0; let next = Math.imul(state ^ state >>> 15, 1 | state); next = next + Math.imul(next ^ next >>> 7, 61 | next) ^ next; return ((next ^ next >>> 14) >>> 0) / 4294967296; };
}

/** Curves over time, all in seconds. */
export const fall = (seconds, start = 0) => time => time < start ? 0 : Math.exp(-(time - start) / seconds);
export const strike = (seconds, attack = 0.002) => time => Math.min(1, time / attack) * Math.exp(-time / seconds);
export const swell = (peak, end, sharp = 2) => time => time <= 0 || time >= end ? 0 : time < peak ? Math.sin(Math.PI / 2 * time / peak) ** sharp : Math.cos(Math.PI / 2 * (time - peak) / (end - peak)) ** sharp;
export const gate = (length, edge = 0.005) => time => clamp(Math.min(time, length - time) / edge, 0, 1);
/** From one frequency to another along a musical (exponential) line. */
export const glide = (from, to, seconds, bend = 1) => time => from * (to / from) ** clamp(time / seconds, 0, 1) ** bend;
/** Through several points `[time, value]`, also along exponential lines. */
export function through(...points) {
  return time => {
    if (time <= points[0][0]) return points[0][1];
    for (let index = 1; index < points.length; index++) if (time < points[index][0]) { const [start, from] = points[index - 1], [end, to] = points[index]; return from * (to / from) ** ((time - start) / (end - start)); }
    return points.at(-1)[1];
  };
}

/** Removes the corner of a jump, so square and saw waves stay free of whistling. */
function blep(phase, step) {
  if (phase < step) { const x = phase / step; return x + x - x * x - 1; }
  if (phase > 1 - step) { const x = (phase - 1) / step; return x * x + x + x + 1; }
  return 0;
}
/** One tone. `frequency` and `level` are numbers or curves. */
export function tone(seconds, { frequency, level = 1, shape = 'sine', phase = 0 }) {
  const out = new Float32Array(samplesOf(seconds));
  let turn = phase % 1;
  for (let index = 0; index < out.length; index++) {
    const time = index / RATE, step = clamp(at(frequency, time) / RATE, 0, 0.49);
    let value;
    if (shape === 'sine') value = Math.sin(TAU * turn);
    else if (shape === 'triangle') value = 4 * Math.abs(turn - 0.5) - 1;
    else if (shape === 'saw') value = 2 * turn - 1 - blep(turn, step);
    else value = (turn < 0.5 ? 1 : -1) + blep(turn, step) - blep((turn + 0.5) % 1, step);
    out[index] = value * at(level, time);
    turn = (turn + step) % 1;
  }
  return out;
}
export function noise(seconds, random, level = 1) {
  const out = new Float32Array(samplesOf(seconds));
  for (let index = 0; index < out.length; index++) out[index] = (random() * 2 - 1) * at(level, index / RATE);
  return out;
}
/** A filter whose frequency and width may move while it sounds. Kinds: low, high, band. */
export function filter(input, kind, frequency, q = 0.707) {
  const out = new Float32Array(input.length);
  let first = 0, second = 0;
  for (let index = 0; index < input.length; index++) {
    const time = index / RATE, g = Math.tan(Math.PI * clamp(at(frequency, time), 10, RATE * 0.45) / RATE), k = 1 / at(q, time);
    const high = (input[index] - (k + g) * first - second) / (1 + g * (k + g)), band = g * high + first, low = g * band + second;
    first = g * high + band; second = g * band + low;
    out[index] = kind === 'low' ? low : kind === 'high' ? high : band * k;
  }
  return out;
}
/** Struck metal, glass or wood: partials `[ratio, level, seconds]` that die away on their own. */
export function bell(seconds, frequency, partials, attack = 0.001) {
  const out = new Float32Array(samplesOf(seconds));
  partials.forEach(([ratio, level, decay], index) => {
    if (frequency * ratio > RATE * 0.45) return;
    const part = tone(seconds, { frequency: frequency * ratio, level: time => level * Math.min(1, time / attack) * Math.exp(-time / decay), phase: index * 0.31 });
    for (let sample = 0; sample < out.length; sample++) out[sample] += part[sample];
  });
  return out;
}
export const shaped = (input, change) => input.map(change);
export const driven = (input, amount) => { const top = Math.tanh(amount); return input.map(value => Math.tanh(value * amount) / top); };
export const louder = (input, level) => input.map((value, index) => value * at(level, index / RATE));

/** Two channels that voices are laid into at a time, a level and a side (-1 left, 1 right; may move). */
export function stage(seconds) {
  const left = new Float32Array(samplesOf(seconds)), right = new Float32Array(left.length);
  return {
    left, right,
    add(voice, { time = 0, level = 1, side = 0 } = {}) {
      const start = samplesOf(time);
      for (let index = 0; index < voice.length && start + index < left.length; index++) {
        const angle = (clamp(at(side, index / RATE), -1, 1) + 1) * Math.PI / 4, value = voice[index] * level * Math.SQRT2;
        left[start + index] += value * Math.cos(angle); right[start + index] += value * Math.sin(angle);
      }
      return this;
    },
  };
}

/** A room around the sound: eight echoes that feed each other and lose their highs. */
export function room(sound, { seconds = 0.8, mix = 0.2, bright = 5000, from = 0 } = {}) {
  const lengths = [1117, 1361, 1559, 1783, 1987, 2203, 2411, 2663], lines = lengths.map(length => new Float32Array(length)), places = lengths.map(() => 0), dull = lengths.map(() => 0);
  const keep = lengths.map(length => 10 ** (-3 * length / RATE / seconds)), soften = Math.exp(-TAU * bright / RATE), out = new Float32Array(8);
  for (let index = samplesOf(from); index < sound.left.length; index++) {
    let sum = 0;
    for (let line = 0; line < 8; line++) { out[line] = lines[line][places[line]]; sum += out[line]; }
    const wetLeft = out[0] - out[2] + out[4] - out[6], wetRight = out[1] - out[3] + out[5] - out[7], inLeft = sound.left[index], inRight = sound.right[index];
    for (let line = 0; line < 8; line++) {
      const value = (line % 2 ? inRight : inLeft) * 0.35 + (out[line] - sum / 4) * keep[line];
      dull[line] = value + (dull[line] - value) * soften;
      lines[line][places[line]] = dull[line]; places[line] = (places[line] + 1) % lengths[line];
    }
    sound.left[index] = inLeft + wetLeft * mix; sound.right[index] = inRight + wetRight * mix;
  }
  return sound;
}

/** How loud the loudest quarter second is, weighted roughly like hearing (lows count less, presence a little more). */
export function loudness({ left, right }) {
  const window = samplesOf(0.25), power = new Float64Array(left.length);
  for (const channel of [left, right]) {
    const heard = filter(channel, 'high', 90), presence = filter(channel, 'high', 1800);
    for (let index = 0; index < power.length; index++) power[index] += (heard[index] + presence[index] * 0.45) ** 2;
  }
  let sum = 0, most = 0;
  for (let index = 0; index < power.length; index++) { sum += power[index]; if (index >= window) sum -= power[index - window]; most = Math.max(most, sum); }
  return 10 * Math.log10(most / Math.min(window, Math.max(1, power.length)) + 1e-12);
}

/** The same on a phone or laptop, whose speakers hardly give anything below 250 Hz. */
export const smallSpeaker = ({ left, right }) => loudness({ left: filter(filter(left, 'high', 260), 'high', 260), right: filter(filter(right, 'high', 260), 'high', 260) });

/** Same loudness for every effect on big and small speakers alike, no thump at the start or the end, never above full level. */
export function finish(sound, { target = -14, edge = 0.012 } = {}) {
  const channels = [sound.left, sound.right].map(channel => filter(channel, 'high', 24));
  const whole = { left: channels[0], right: channels[1] }, gain = 10 ** ((target - 0.6 * loudness(whole) - 0.4 * smallSpeaker(whole)) / 20), tail = samplesOf(edge), ceiling = 0.89;
  for (const channel of channels) for (let index = 0; index < channel.length; index++) {
    const value = channel[index] * gain, size = Math.abs(value), knee = 0.6;
    // Below the knee nothing changes; above it peaks bend towards the ceiling.
    const held = size <= knee ? size : knee + (ceiling - knee) * Math.tanh((size - knee) / (ceiling - knee));
    channel[index] = Math.sign(value) * held * Math.min(1, (channel.length - 1 - index) / tail);
  }
  return { left: channels[0], right: channels[1] };
}
