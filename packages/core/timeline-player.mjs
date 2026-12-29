import { outputPosition, playbackRuns, shownSourceFrame, sourcePosition } from './live-version.mjs';

const FPS = 30;
/** A time computed from frames can fall a hair short of its frame, and the picture before it would show. */
const INSIDE_FRAME = 0.001;
/**
 * A scene is left this long before it ends: the page's change takes a screen refresh to arrive, and browsers put
 * pictures on screen ahead of `currentTime`, further ahead in slow motion. Leaving later can flash what was cut out;
 * one frame less at the end is not visible.
 */
const LEAVE_EARLY = 0.036, REFRESH = 0.017, LOOK_AHEAD = 0.021;
/** The scene behind a cut starts this long before its turn, unseen and unheard, so it is already moving when shown. */
const PREROLL = 0.3;
/** Where it should be when its turn comes: inside its first frame, never still in the part that was cut. */
const ARRIVE_AHEAD = 0.01, CLOSE_ENOUGH = 0.004;
/** Closer to its first frame than this, it is worth waiting for within the last picture. */
const NEARLY_THERE = 0.02;
/** Further ahead than this and too much of the scene would be missing. */
const MAX_AHEAD = 0.15;
/** Time from play() to a moving picture, and for a jump, measured every time; the first values are typical ones. */
const TYPICAL_START = 0.06, TYPICAL_SEEK = 0.08, MAX_DELAY = 0.4;
/** The element that just left the screen stays where it is until it is really hidden; its next picture would flash. */
const HIDDEN_AFTER = 70;
const MIN_RATE = 0.0625, MAX_RATE = 16;
const HAVE_METADATA = 1, HAVE_CURRENT_DATA = 2;
const FORWARDED = ['loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough', 'playing', 'waiting', 'timeupdate', 'seeked', 'play', 'pause', 'ended', 'error'];

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const browser = () => ({
  requestFrame: callback => requestAnimationFrame(callback), cancelFrame: id => cancelAnimationFrame(id),
  setTimer: (callback, ms) => setTimeout(callback, ms), clearTimer: id => clearTimeout(id), now: () => performance.now(),
});

/**
 * Plays one file through a list of edits and looks like a single <video> from outside: the same members and events, in
 * seconds of the edited timeline. Two elements take turns. While one shows a scene, the other already waits at the
 * scene behind the next cut and is swapped in without a seek. A file without edits is one scene and one element.
 *
 * `data-front` tells the page's styles what to show: "true" for the element on screen, "false" for the one behind, and
 * "next" for the one behind during playback. That one has to be drawn, however faintly: for a hidden video browsers
 * keep an old picture and would flash it at the cut.
 *
 * `amplify` raises sound above the element's own maximum; without it such scenes play at full level.
 */
export function createTimelinePlayer({ amplify = null, ...environment } = {}) {
  const { requestFrame, cancelFrame, setTimer, clearTimer, now } = { ...browser(), ...environment };
  const events = new EventTarget(), detach = [null, null], blessed = new WeakSet();
  let elements = [null, null], front = 0;
  let timeline = [], runs = [], durationFrames = 1;
  let run = 0, playing = false, ended = false, seeking = false, waiting = false;
  /** Version seconds while nothing moves; while playing, the element on screen is the clock. */
  let held = 0;
  let rate = 1, volume = 1, muted = false;
  /** The scene the element behind stands ready for, where it waits, and whether it is already moving. */
  let ready = { run: -1, at: 0, lead: 0, rolling: false, started: 0, sent: 0 };
  /** The last picture is being put back after the end, which nobody outside asked for. */
  let settling = false;
  /** Another picture of the file is on screen for a moment; the playhead has not moved. */
  let peeking = false;
  /** The element on screen and the time it was sent to, until it plays. Only a seek shows exactly that picture. */
  let standing = { element: null, time: 0 };
  /**
   * The newest place asked for while the element is still searching for an earlier one, whose version frame is `sought`.
   * A search that is broken off never shows its picture, so while the playhead is dragged nothing would ever appear: the
   * one under way finishes first.
   */
  let wanted = null, sought = -1;
  let startSeconds = TYPICAL_START, seekSeconds = TYPICAL_SEEK;
  let handle = null, timer = null, moving = null, watcher = null, shownFrame = -1;

  const screen = () => elements[front], behind = () => elements[1 - front];
  const dispatch = type => events.dispatchEvent(new Event(type));
  // A <video> reports from its own task, never from inside the call that caused it.
  const emit = (...types) => queueMicrotask(() => { for (const type of types) dispatch(type); });
  const setRate = (element, value) => { const next = clamp(value, MIN_RATE, MAX_RATE); if (Math.abs(element.playbackRate - next) > 0.001) element.playbackRate = next; };
  function setLevel(element, gain) {
    const level = Math.max(0, volume * gain), plain = Math.min(1, level);
    if (Math.abs(element.volume - plain) > 0.001) element.volume = plain;
    amplify?.set(element, Math.max(1, level));
  }
  const setMuted = (element, value) => { if (element.muted !== value) element.muted = value; };

  const segmentHere = () => {
    const source = screen().currentTime * FPS, { segments } = runs[run];
    return segments.findLast(segment => source >= segment.sourceIn - 0.02) ?? segments[0];
  };
  const position = () => outputPosition(segmentHere(), screen().currentTime * FPS) / FPS;
  const current = () => !playing || seeking || waiting || !screen() ? held : position();
  /** A scene that runs to the end of the file ends by itself, with its last picture on screen. */
  const reachesFileEnd = () => Math.abs((screen().duration || 0) * FPS - runs[run].sourceOut) < 1;
  const frameAt = seconds => clamp(Math.floor(seconds * FPS + 0.001), 0, durationFrames - 1);
  /** Seconds of watching left until the scene on screen ends. */
  function left() {
    const source = screen().currentTime * FPS;
    return runs[run].segments.reduce((sum, segment) => segment.sourceOut <= source ? sum : sum + (segment.sourceOut - Math.max(source, segment.sourceIn)) / segment.speed, 0) / FPS / rate;
  }

  /** How long before its end the scene on screen is left at its present pace. */
  const early = () => Math.max(LEAVE_EARLY, REFRESH + LOOK_AHEAD / (runs[run].segments.at(-1).speed * rate));

  function report() {
    if (!watcher) return;
    const frame = frameAt(current());
    if (frame !== shownFrame) { shownFrame = frame; watcher(frame); }
  }
  function applySettings() {
    const element = screen();
    if (!element || !runs.length) return;
    const segment = segmentHere();
    setRate(element, segment.speed * rate); setLevel(element, segment.volume); setMuted(element, muted);
  }

  function dismiss() { if (moving !== null) clearTimer(moving); moving = null; }
  /** Sends the element behind to the scene after the next cut and leaves it there. */
  function prepare() {
    const element = behind(), next = runs[run + 1];
    dismiss();
    if (!element) return;
    if (!element.paused) element.pause();
    setMuted(element, true); element.dataset.front = playing && next ? 'next' : 'false';
    ready = { ...ready, run: -1, rolling: false };
    if (!next || element.readyState < HAVE_METADATA) return;
    const pace = next.segments[0].speed * rate, start = next.sourceIn / FPS;
    // Close to the cut there is less time to get going, so it waits closer to its first frame.
    const time = clamp(left() - early() - startSeconds - (playing ? seekSeconds : 0), 0, PREROLL), at = Math.max(0, start - time * pace);
    ready = { run: run + 1, at: at + INSIDE_FRAME, lead: (start - at) / pace, rolling: false, started: 0, sent: now() };
    setRate(element, pace); setLevel(element, 0);
    if (Math.abs(element.currentTime - ready.at) > 0.0005 || element.seeking) element.currentTime = ready.at;
    else ready.sent = 0;
  }
  const inPlace = element => ready.run === run + 1 && !element.seeking && element.readyState >= HAVE_CURRENT_DATA;

  /** Starts the element behind in time and steers it, unseen, so it arrives exactly when its turn comes. */
  function approach(remaining) {
    const element = behind(), next = runs[run + 1];
    if (!element || !next || !inPlace(element)) return;
    const pace = next.segments[0].speed * rate;
    if (!ready.rolling) {
      if (remaining > ready.lead + startSeconds + early()) return;
      ready.rolling = true; ready.started = now();
      void Promise.resolve(element.play()).catch(() => { ready.rolling = false; });
      return;
    }
    const moved = element.currentTime - ready.at;
    if (moved <= 0) return;
    if (ready.started) { startSeconds = clamp((now() - ready.started) / 1000 - moved / pace, 0, MAX_DELAY); ready.started = 0; }
    const ahead = (element.currentTime - next.sourceIn / FPS) / pace + remaining - early() - ARRIVE_AHEAD;
    setRate(element, Math.abs(ahead) < CLOSE_ENOUGH ? pace : pace * clamp(1 - ahead / Math.max(remaining, 0.05), 0.5, 2));
  }

  function swap() {
    const old = screen(), fresh = behind(), pace = runs[run + 1].segments[0];
    front = 1 - front; run++;
    fresh.dataset.front = 'true'; old.dataset.front = 'false';
    setRate(fresh, pace.speed * rate); setLevel(fresh, pace.volume); setMuted(fresh, muted);
    setMuted(old, true); if (!old.paused) old.pause();
    if (fresh.paused) void Promise.resolve(fresh.play()).catch(() => {});
    if (waiting) { waiting = false; emit('playing'); }
    ready = { ...ready, run: -1, rolling: false };
    dismiss(); moving = setTimer(prepare, HIDDEN_AFTER);
    emit('timeupdate');
  }
  /** The scene on screen is over. Its last picture stays until the next scene can be shown. */
  function leave(remaining) {
    const old = screen(), fresh = behind(), start = runs[run + 1].sourceIn / FPS;
    if (!fresh) return;
    const ahead = fresh.currentTime - start;
    if (inPlace(fresh) && ahead >= 0 && ahead <= MAX_AHEAD) { swap(); return; }
    if (remaining > 0.003 && !old.ended && ready.rolling && ahead < 0 && ahead > -NEARLY_THERE) return;
    if (!waiting) { held = position(); waiting = true; if (!old.paused) old.pause(); emit('waiting'); }
    // It never got going, for example in a hidden tab: bring it to the first picture instead of playing up to it.
    const stuck = ready.run !== run + 1 || !ready.rolling || ahead > MAX_AHEAD;
    if (stuck && !fresh.seeking && fresh.readyState >= HAVE_METADATA) {
      ready = { run: run + 1, at: start + INSIDE_FRAME, lead: 0, rolling: true, started: 0, sent: now() };
      fresh.currentTime = ready.at;
    } else if (ready.rolling && fresh.paused && !fresh.seeking) void Promise.resolve(fresh.play()).catch(() => {});
  }
  function finish() {
    playing = false; ended = true; waiting = false; held = durationFrames / FPS;
    stop(); for (const element of elements) if (element && !element.paused) element.pause();
    if (behind()) behind().dataset.front = 'false';
    const element = screen(), last = shownSourceFrame(timeline, durationFrames - 1);
    if (!element.ended && Math.floor(element.currentTime * FPS + 0.001) !== last) { settling = true; element.currentTime = last / FPS + INSIDE_FRAME; }
    report(); emit('timeupdate', 'pause', 'ended');
  }

  /** Only edited timelines and pictures over them need looking after between the element's own events. */
  const attended = () => runs.length > 1 || (runs[0]?.segments.length ?? 0) > 1 || Boolean(watcher);
  function stop() {
    if (handle !== null) cancelFrame(handle);
    if (timer !== null) clearTimer(timer);
    handle = null; timer = null;
  }
  function step() {
    if (handle !== null) { cancelFrame(handle); handle = null; }
    if (!playing || seeking || !screen()) return;
    const remaining = waiting ? 0 : left();
    if (!waiting) applySettings();
    if (runs[run + 1]) { approach(remaining); if (remaining <= early() || screen().ended) leave(remaining); }
    else if (screen().ended || remaining <= early() && !reachesFileEnd()) { finish(); return; }
    report();
    if (attended()) schedule(remaining);
  }
  function schedule(remaining = Infinity) {
    if (handle === null) handle = requestFrame(() => { handle = null; step(); });
    // Frame callbacks stop in a hidden tab, where the sound still has to leave a scene on time.
    const next = remaining - (runs[run + 1] && !ready.rolling ? ready.lead + startSeconds + early() : early());
    if (timer === null && next < 1) timer = setTimer(() => { timer = null; step(); }, Math.max(4, next * 1000));
  }

  function go(seconds) {
    held = clamp(seconds, 0, durationFrames / FPS); ended = false; waiting = false; settling = false; peeking = false;
    const element = screen(), frame = frameAt(held);
    run = Math.max(0, runs.findIndex(item => frame >= item.outputIn && frame < item.outputOut));
    if (!element || !runs.length || element.readyState < HAVE_METADATA) return;
    const other = behind();
    if (other) { if (!other.paused) other.pause(); other.dataset.front = 'false'; }
    dismiss(); ready = { ...ready, run: -1, rolling: false };
    const target = sourcePosition(timeline, frame) / FPS + INSIDE_FRAME;
    if (standing.element === element && standing.time === target && Math.abs(element.currentTime - target) < 0.0005) {
      // On its way there already; asking again would only start the same search over.
      if (element.seeking) { seeking = true; return; }
      // There: a new edit around the same picture shows it at once.
      if (element.readyState >= HAVE_CURRENT_DATA) { seeking = false; applySettings(); prepare(); report(); emit('seeking', 'seeked'); return; }
    }
    seeking = true; emit('seeking');
    send(element, target, frame);
  }
  function send(element, time, frame = -1) {
    const under = element.seeking && standing.element === element;
    standing = { element, time }; wanted = under ? { time, frame } : null;
    if (!under) { sought = frame; element.currentTime = time; }
  }
  /** The picture of the last search is on screen; goes on to where the playhead is by now. */
  function follow() {
    const next = wanted, element = screen();
    wanted = null;
    if (!next || Math.abs(element.currentTime - next.time) < 0.0005) return false;
    sought = next.frame; element.currentTime = next.time;
    return true;
  }

  const handlers = {
    loadedmetadata() { if (runs.length) go(held); dispatch('loadedmetadata'); },
    seeked() {
      if (screen().seeking) return;
      // Captions belong to the picture that is seen, also when the playhead has moved on since.
      if (wanted && watcher && sought >= 0 && sought !== shownFrame) { shownFrame = sought; watcher(sought); }
      if (follow()) return;
      if (settling) { settling = false; return; }
      if (peeking) return;
      seeking = false; applySettings(); prepare();
      if (playing && screen().paused) void Promise.resolve(screen().play()).catch(() => {});
      report(); dispatch('seeked');
      if (playing) step();
    },
    timeupdate() { if (seeking || settling || peeking) return; dispatch('timeupdate'); if (playing) step(); },
    ended() { if (!playing) return; if (runs[run + 1]) step(); else finish(); },
    // Media keys and the system can stop or start the element behind the page's back.
    pause() { if (!playing || waiting || seeking || !screen().paused || screen().ended) return; held = position(); playing = false; stop(); dispatch('pause'); },
    play() { if (!playing) screen().pause(); },
  };
  function listen(index, element) {
    if (index === front) wanted = null;
    detach[index]?.(); detach[index] = null; elements[index] = element;
    if (!element) return;
    const removers = FORWARDED.map(name => {
      const listener = () => {
        if (elements[front] === element) { (handlers[name] ?? (() => dispatch(name)))(); return; }
        // The element behind only matters once it is in place.
        if (name === 'loadedmetadata') prepare();
        else if (name === 'seeked' && !element.seeking) {
          if (ready.sent) { seekSeconds = clamp((now() - ready.sent) / 1000, 0, MAX_DELAY); ready.sent = 0; }
          if (playing) step();
        }
      };
      element.addEventListener(name, listener);
      return () => element.removeEventListener(name, listener);
    });
    detach[index] = () => { for (const remove of removers) remove(); };
  }

  return {
    /** Takes the page's elements. The second one is only needed for timelines with cuts. */
    attach(first, second = null) {
      if (elements[0] !== first) listen(0, first);
      if (elements[1] !== second) listen(1, second);
      if (!elements[front]) front = 0;
      elements.forEach((element, index) => { if (element) element.dataset.front = String(index === front); });
    },
    /** Another edit of the same file, or a new file the elements were just given. Playback stops at `frame`, or where it was. */
    load({ timelineMap, durationFrames: frames, frame }) {
      timeline = timelineMap; runs = playbackRuns(timelineMap); durationFrames = Math.max(1, frames);
      playing = false; ended = false; seeking = false; waiting = false; settling = false; peeking = false; shownFrame = -1; stop();
      ready = { ...ready, run: -1, rolling: false };
      for (const element of elements) if (element && !element.paused) element.pause();
      held = Math.min(frame === undefined ? held : frame / FPS + INSIDE_FRAME, (durationFrames - 1) / FPS + INSIDE_FRAME); run = 0;
      if (!screen() || screen().readyState < HAVE_METADATA) return;
      go(held);
      emit('loadedmetadata', ...(screen().readyState >= HAVE_CURRENT_DATA ? ['loadeddata', 'canplay'] : []));
    },
    /** Shows a picture of the file itself, also one that was taken out, while an edge is dragged. Null returns to the playhead. */
    peek(sourceFrame) {
      const element = screen();
      if (playing || !element || element.readyState < HAVE_METADATA) return;
      if (sourceFrame === null) { if (peeking) go(held); return; }
      const time = sourceFrame / FPS + INSIDE_FRAME;
      peeking = true; if (wanted || Math.abs(element.currentTime - time) > 0.0005) send(element, time);
    },
    destroy() { stop(); dismiss(); playing = false; watcher = null; listen(0, null); listen(1, null); },
    /** Called with the version frame on screen whenever it changes. */
    watch(callback) { watcher = callback; shownFrame = -1; if (callback) { report(); if (playing) step(); } },
    addEventListener: (...input) => events.addEventListener(...input),
    removeEventListener: (...input) => events.removeEventListener(...input),
    play() {
      const element = screen(), other = behind();
      if (!element) return Promise.reject(new DOMException('재생할 영상이 없습니다.', 'InvalidStateError'));
      if (ended) go(0); else if (peeking) go(held);
      if (!playing) { playing = true; emit('play'); }
      // Never starts from a place that is only passed on the way.
      follow(); standing = { element: null, time: 0 };
      if (other && runs[run + 1]) other.dataset.front = 'next';
      if (runs.length > 1 && other && !blessed.has(other)) {
        // Safari lets a video start later by itself only if a click has started it before.
        blessed.add(other); setMuted(other, true);
        void Promise.resolve(other.play()).catch(() => {}); other.pause();
      }
      if (timeline.some(segment => segment.volume > 1)) amplify?.prepare(elements.filter(Boolean));
      if (!seeking) applySettings();
      const started = Promise.resolve(element.play());
      if (attended()) schedule();
      return started.catch(error => {
        // A cut right behind the playhead hands over to the other element before this one got going.
        if (error?.name === 'AbortError' && playing) return;
        if (error?.name !== 'AbortError' && playing) { playing = false; stop(); emit('pause'); }
        throw error;
      });
    },
    pause() {
      if (playing) {
        held = current(); playing = false; waiting = false; stop(); report(); emit('timeupdate', 'pause');
        if (behind()) behind().dataset.front = 'false';
        if (ready.rolling) { for (const element of elements) if (element && !element.paused) element.pause(); prepare(); return; }
      }
      for (const element of elements) if (element && !element.paused) element.pause();
    },
    get currentTime() { return current(); },
    set currentTime(seconds) { go(seconds); },
    get duration() { return durationFrames / FPS; },
    get paused() { return !playing; },
    get ended() { return ended; },
    get seeking() { return seeking; },
    get error() { return screen()?.error ?? null; },
    /** While the next scene is not there yet, everything that follows this clock waits too. */
    get readyState() { const state = screen()?.readyState ?? 0; return waiting ? Math.min(state, HAVE_CURRENT_DATA) : state; },
    get videoWidth() { return screen()?.videoWidth ?? 0; },
    get videoHeight() { return screen()?.videoHeight ?? 0; },
    get playbackRate() { return rate; },
    set playbackRate(value) {
      if (value === rate) return;
      rate = value; applySettings(); if (!ready.rolling) prepare();
      emit('ratechange');
    },
    get volume() { return volume; },
    set volume(value) { volume = clamp(value, 0, 1); applySettings(); },
    get muted() { return muted; },
    set muted(value) { muted = Boolean(value); if (screen()) setMuted(screen(), muted); },
  };
}
