import { statfs } from 'node:fs/promises';
import { movieInputs } from './engine.mjs';
import { makePart, makeSound, missingOf, planMovie, tidyMovie } from './movie.mjs';

/** With less room than this on the disk nothing is made that nobody asked for. */
const ROOM_BYTES = 3_000_000_000;
const hasRoom = async directory => { const { bavail, bsize } = await statfs(directory); return bavail * bsize > ROOM_BYTES; };

/**
 * Encodes what an MP4 of the version on screen still lacks while nobody needs the computer. It only fills the folder
 * that every export takes its parts from; the MP4 itself is written when a person asks for it.
 *
 * `describe` answers what an export would be made from right now, or null when none may be made. `touch` is called as
 * soon as something changes: the encoder at work stands still at once and keeps what it has. After `wait` ms of quiet
 * the plan is made again. A part that is still in it goes on where it was; one that is not is thrown away.
 */
export function createMovieAhead({ describe, directory, graphicDirectory, on = true, wait = 700, log = () => {}, room = hasRoom, inputs = movieInputs, plan: planOf = planMovie, missing = missingOf, part: encode = makePart, sound: mix = makeSound, tidy = tidyMovie }) {
  let state = 'none', timer = null, round = 0, looking = false, busy = null, job = null;
  /** What the movie is made of now, what of it is still to be made, and what the plan before this one had too. */
  let plan = null, left = [], settled = new Set();
  const holds = new Set(), still = () => !on || holds.size > 0 || looking || Boolean(timer);
  const namesOf = made => new Set(made ? [made.mix.key, ...made.parts.map(part => part.name)] : []);

  const send = signal => { for (const child of job?.children ?? []) child.kill(signal); };
  /** Lets the encoder go on or stand still, whichever fits now. Whatever else needs the processor gets it back at once. */
  function settle() {
    const halt = still() && !job?.wanted;
    if (job && job.halted !== halt) { job.halted = halt; send(halt ? 'SIGSTOP' : 'SIGCONT'); }
    if (!still()) void work();
  }
  /** Ends the encoder at work and answers once it is gone. */
  async function drop() { if (!job) return; const { controller, ended } = job; controller.abort(new DOMException('바뀐 부분이라 다시 만듭니다.', 'AbortError')); send('SIGKILL'); await ended; }
  function forget(next) { plan = null; left = []; settled = new Set(); state = next; return drop(); }

  async function look() {
    clearTimeout(timer); timer = null;
    // Whoever holds the encoder has it look again afterwards.
    if (!on || holds.size) return;
    const mine = ++round, late = () => mine !== round; looking = true;
    try {
      const wanted = describe();
      if (!wanted) return await forget('none');
      const next = await planOf({ ...await inputs({ ...wanted, graphicCacheDirectory: graphicDirectory }), copy: wanted.copyPath, directory });
      if (late()) return;
      // An original that can only be read from its start is written in one run, and nothing of that can be kept.
      if (!next) return await forget('none');
      const lacking = await missing(next), free = !lacking.parts.length || await room(directory);
      if (late()) return;
      if (!free) return await forget('full');
      settled = namesOf(plan); plan = next;
      left = [...lacking.parts, ...lacking.sound ? [{ name: next.mix.key, frames: 0, sound: true }] : []];
      // Something changed while this was looked at. It waits for its own quiet, and until then nothing is ready.
      state = timer ? 'waiting' : left.length ? 'working' : 'ready';
      if (job && !left.some(item => item.name === job.name)) await drop();
    } catch (error) {
      if (late()) return;
      log(`MP4를 미리 만들지 못했습니다. 저장할 때 만듭니다: ${error.message}`); await forget('failed');
    } finally { if (!late()) { looking = false; settle(); } }
  }

  /** What the last edit did not touch comes first, because it is the least likely to change again; then the sound. */
  const pick = () => left.find(item => settled.has(item.name)) ?? left.find(item => item.sound) ?? left[0];
  function work() {
    return busy ??= (async () => {
      while (left.length && !still()) {
        const item = pick(), here = plan, controller = new AbortController();
        const mine = job = { name: item.name, frames: item.frames, controller, children: new Set(), halted: false, wanted: false, share: 0, onProgress: null, ended: null };
        const options = {
          signal: controller.signal, quiet: 'idle', onProgress: share => { mine.share = share; mine.onProgress?.(share); },
          onStart: child => { mine.children.add(child); child.once('close', () => mine.children.delete(child)); if (mine.halted) child.kill('SIGSTOP'); },
        };
        mine.ended = (item.sound ? mix(here, { ...options, atOnce: 1 }) : encode(here, item, { ...options, threads: 0 })).then(() => null, error => error);
        const error = await mine.ended; job = null;
        if (!error) left = left.filter(other => other.name !== item.name);
        else if (!controller.signal.aborted) { log(`MP4를 미리 만들지 못했습니다. 저장할 때 만듭니다: ${error.message}`); left = []; state = 'failed'; return; }
      }
      if (plan && !left.length && state === 'working') { state = 'ready'; await tidy(plan).catch(() => {}); }
    })().finally(() => { busy = null; if (left.length && !still()) void work(); });
  }

  return {
    look,
    /** Something changed. The plan waits for quiet: one made after every step of a pull would be old when it is done. */
    touch() { clearTimeout(timer); timer = null; if (!on) return; timer = setTimeout(() => void look(), wait); timer.unref?.(); if (plan) state = 'waiting'; settle(); },
    /** Keeps the encoder still while something else needs the computer, until `release` is called with the same reason. */
    hold(reason) { holds.add(reason); settle(); },
    /** What the other one made in the meantime need not be made again, so the plan is looked at anew. */
    release(reason) { holds.delete(reason); if (job) job.wanted = false; return look(); },
    /** For an export: whether the part of this name is just being made. Then it goes on, and the promise says if it was finished. */
    begun(name, onProgress) {
      if (job?.name !== name || job.controller.signal.aborted) return null;
      job.wanted = true; job.onProgress = onProgress ?? null; settle();
      return job.ended.then(error => !error);
    },
    /** Turned off, the encoder at work ends and everything finished is kept. */
    async enable(value) { if (value === on) return; on = value; clearTimeout(timer); timer = null; if (on) return look(); round++; looking = false; await forget('none'); },
    /** Ends everything for good, when the app is closed. */
    async stop() { on = false; clearTimeout(timer); timer = null; round++; looking = false; await forget('none'); await busy; },
    /** How much of the movie on screen is ready, for the page. */
    status() {
      const all = plan?.parts.reduce((sum, part) => sum + part.frames, 0) ?? 0, open = left.reduce((sum, item) => sum + item.frames * (item.name === job?.name ? 1 - job.share : 1), 0);
      return { on, state, share: state === 'ready' ? 1 : all ? Math.max(0, 1 - open / all) : 0 };
    },
  };
}
