/**
 * Short sounds that start on the sample. A media element answers play() some 20 to 100 ms later and only the page's next
 * frame can correct it; a decoded sound is handed to the browser's mixer ahead of time together with the moment it is due.
 * Everything here is plain arithmetic: `mixer` seconds are the mixer's own clock, `seconds` are the joined timeline.
 */
const FPS = 30;
/** Longer sounds stay in a media element: a minute of decoded stereo takes 23 MB. */
export const SOUND_MAX_FRAMES = 30 * FPS;
/** Sounds are handed over this long before their turn; a hidden tab looks only once a second. */
export const SOUND_AHEAD = 1.25;
/**
 * A running video says where it is in steps of one sound buffer, so single readings scatter by some 8 ms and the middle
 * of the last two seconds by 2. One further off than JUMP is a real jump, a joint or a stall.
 */
const JUMP = 0.025, READINGS = 120, STEADY = 3;
/** Right after play() a video says it is further than what is heard. How much is learned at every start; this is for the first one. */
const FIRST_LAG = [0.05, 0.035, 0.022, 0.012], LEARN_AFTER = 30;
/** How far the clock may move before a sound that waits is handed over again, and before one that is heard is. */
const WAITING_OFF = 0.003, HEARD_OFF = 0.06;
/** Playback that begins on a sound, or this shortly before it, plays the sound from its first sample, however late the video got going. */
const WHOLE = 0.15;

export const playsDecoded = clip => clip.kind === 'audio' && clip.mediaFrames <= SOUND_MAX_FRAMES;

/** Where the timeline is on the mixer's clock, from many readings of a video that runs. */
export function createTransport() {
  let offsets = [], rate = 1, last = null, seen = 0, first = [], lag = [...FIRST_LAG];
  const restart = () => { offsets = []; last = null; seen = 0; first = []; };
  const middle = () => { const sorted = [...offsets].sort((left, right) => left - right); return sorted[sorted.length >> 1]; };
  return {
    /** The video says it is at `seconds` while the mixer is at `mixer`. */
    read(seconds, mixer, nextRate = 1) {
      const offset = mixer - seconds / nextRate;
      if (nextRate !== rate) restart();
      rate = nextRate;
      // A video that was asked to play stands still for a moment; those readings would put every sound too early.
      const moved = last !== null && seconds > last.seconds + 1e-4;
      last = { seconds, mixer };
      if (!moved) return;
      if (seen < lag.length) { first[seen] = offset; offsets = [offset + lag[seen++]]; return; }
      if (seen++ === lag.length || Math.abs(offset - middle()) > JUMP) offsets = [];
      offsets.push(offset); if (offsets.length > READINGS) offsets.shift();
      if (offsets.length === LEARN_AFTER && first.length) { const settled = middle(); lag = lag.map((value, index) => value + (settled - first[index] - value) / 2); first = []; }
    },
    /** Enough readings agree. */
    get steady() { return seen > lag.length && offsets.length >= STEADY; },
    get known() { return offsets.length > 0; },
    get rate() { return rate; },
    mixerAt: seconds => middle() + seconds / rate,
    reset: restart,
  };
}

/** One sound as the mixer needs it: when, from where in the file, how long, and its level over time. */
export function planSound(clip, { transport, mixer, from }) {
  const start = clip.frameIn / FPS, end = clip.frameOut / FPS, rate = transport.rate, due = transport.mixerAt(start);
  let when = due, skipped = 0;
  if (due < mixer) {
    when = mixer;
    // Begun on the sound: its attack is worth more than a few late milliseconds. Begun inside it: go on where it would be.
    skipped = start >= from - 0.02 && mixer - due < WHOLE ? 0 : (mixer - due) * rate;
  }
  const length = end - start - skipped;
  if (length <= 0) return null;
  const rise = clip.fadeIn / FPS, fall = clip.fadeOut / FPS, total = end - start;
  const level = at => Math.min(rise ? Math.min(1, at / rise) : 1, fall ? Math.max(0, Math.min(1, (total - at) / fall)) : 1);
  // Straight lines between these points are the exporter's linear fades.
  const corners = [skipped, rise, total - fall, total].filter((at, index, all) => at >= skipped && at <= total && all.indexOf(at) === index).sort((left, right) => left - right);
  return { when, offset: clip.trimIn / FPS + skipped, length, rate, due, levels: rise || fall ? corners.map(at => ({ at: when + (at - skipped) / rate, level: level(at) })) : null };
}

/** What identifies a sound that was handed over. A change of anything here means handing it over again; its level does not. */
export const soundKey = clip => [clip.mediaId, clip.frameIn, clip.frameOut, clip.trimIn, clip.fadeIn, clip.fadeOut].join();

/** Which sounds are due soon or heard now, and which that were handed over no longer fit. */
export function dueSounds(clips, { seconds, rate, until = Infinity }) {
  return clips.filter(clip => clip.frameOut / FPS > seconds && clip.frameIn / FPS < Math.min(until, seconds + SOUND_AHEAD * rate));
}
export function soundIsOff(clip, voice, transport, mixer) {
  const moved = Math.abs(transport.mixerAt(clip.frameIn / FPS) - voice.due);
  return moved > (voice.when > mixer ? WAITING_OFF : HEARD_OFF);
}
