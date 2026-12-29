import { buildSequence } from './clip-sequence.mjs';

const FPS = 30;
/** Leaving a scene this much early is not visible; leaving it late would flash the scene behind the insert. */
const ENTER_EARLY = 0.012;
/** An inserted video further away than this is still jumping to its place and cannot be the clock yet. */
const FOLLOW_SECONDS = 0.25;

/**
 * Time on the joined timeline while it plays. The version's own video is the clock between inserts; inside one, that
 * video waits on its cut and the inserted video is the clock. The clock only decides, the caller moves the elements.
 */
export function createSequenceClock() {
  let sequence = buildSequence(1), index = 0, inside = false, offset = 0, ticked = null;
  const seconds = frames => frames / FPS;
  const last = gap => seconds(Math.max(0, gap.length - 1));
  const passed = frame => sequence.gaps.filter(gap => gap.at <= frame).length;
  const leave = frame => { inside = false; offset = 0; ticked = null; index = passed(frame); };
  /** Moves on when an insert was shortened or split under the playhead. */
  function settle() {
    while (offset >= seconds(sequence.gaps[index].length) - 1e-6) {
      if (sequence.gaps[index + 1]?.at !== sequence.gaps[index].at) { offset = last(sequence.gaps[index]); return; }
      offset = Math.max(0, offset - seconds(sequence.gaps[index].length)); index++;
    }
  }
  return {
    get sequence() { return sequence; },
    /** The insert the playhead is in, or null while the version itself is on screen. */
    get gap() { return inside ? sequence.gaps[index] : null; },
    /** Seconds into that insert. */
    get offset() { return inside ? offset : 0; },
    /** The end of the joined timeline was reached inside an insert, so playing again starts over. */
    get finished() { return inside && index === sequence.gaps.length - 1 && sequence.gaps[index].at >= sequence.baseFrames && offset >= last(sequence.gaps[index]) - 1e-6; },
    /** Takes changed inserts. The playhead stays in the insert it is in; otherwise `frame` says which ones are behind it. */
    configure(next, frame) {
      const id = inside ? sequence.gaps[index].id : null;
      sequence = next;
      const found = id === null ? -1 : next.gaps.findIndex(gap => gap.id === id);
      if (found < 0) { leave(frame); return; }
      index = found; settle();
    },
    /** The playhead goes to a version frame, behind every insert in front of it. */
    seek(frame) { leave(frame); },
    enter(gapIndex, atSeconds = 0) { inside = true; index = gapIndex; offset = atSeconds; ticked = null; settle(); },
    /** Joined seconds. The scene in front of an insert ends exactly at its cut, however late this is asked. */
    seconds(baseSeconds) {
      if (inside) return seconds(sequence.gaps[index].start) + offset;
      const next = sequence.gaps[index], previous = sequence.gaps[index - 1];
      const at = Math.max(previous ? seconds(previous.at) : 0, next ? Math.min(baseSeconds, seconds(next.at)) : baseSeconds);
      return at + seconds(previous ? previous.start + previous.length - previous.at : 0);
    },
    /**
     * One step of playback. 'enter': a new insert begins, hold the version's video at its cut. 'prepare': the insert
     * ends within `lead` seconds, start the version's video unheard. 'resume': it is on screen again. 'finish': the
     * last insert ended behind the last scene.
     */
    advance({ baseSeconds, baseEnded = false, insert = null, now, rate = 1, lead = 0, stopAt = Infinity }) {
      if (!inside) {
        const next = sequence.gaps[index];
        if (!next || next.at >= stopAt || !baseEnded && baseSeconds < seconds(next.at) - ENTER_EARLY * rate) return null;
        inside = true; offset = 0; ticked = now;
        return 'enter';
      }
      const gap = sequence.gaps[index], elapsed = ticked === null ? 0 : Math.max(0, now - ticked) / 1000 * rate;
      ticked = now;
      // A file that cannot play leaves a black gap of the right length instead of stopping everything.
      if (!insert || insert.broken) offset += elapsed;
      else if (insert.moving && Math.abs(insert.seconds - offset) <= FOLLOW_SECONDS + elapsed) offset = Math.max(offset, insert.seconds);
      const length = seconds(gap.length), joined = sequence.gaps[index + 1]?.at === gap.at, end = gap.at >= sequence.baseFrames;
      if (offset < length - 1e-6) return !joined && !end && offset >= length - lead * rate ? 'prepare' : null;
      if (joined) { index++; offset = 0; return 'enter'; }
      if (end) { offset = last(gap); return 'finish'; }
      inside = false; index++; offset = 0; ticked = null;
      return 'resume';
    },
  };
}
