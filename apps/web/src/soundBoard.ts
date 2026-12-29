import { createTransport, dueSounds, planSound, soundIsOff, soundKey } from '../../../packages/core/sound-schedule.mjs';
import type { ResolvedClip } from '../../../packages/core/timeline-clips.mjs';
import { mixer, mixerHeard } from './mixer';

interface Voice { source: AudioBufferSourceNode; level: GainNode; key: string; when: number; due: number }
interface Slice { source: AudioBufferSourceNode; level: GainNode }
export interface SoundMoment {
  /** Second of the joined timeline. */
  seconds: number; rate: number;
  /** The picture moves right now. */
  playing: boolean;
  /** Someone pressed play, even if the picture has not caught up. */
  asked: boolean;
  /** Joined second a loop turns back at. */
  until: number;
}

/** A moment of falling sound at the edge of one that is taken away, instead of a click. */
const RELEASE = 0.006;
/** What is heard of a sound while the playhead is moved by hand. */
const SLICE = 0.09, SLICE_END = 0.02;
/** The playhead settles on its last frame after a pause; that is not a move by hand. */
const AFTER_PAUSE = 200;
/** Sounds are handed to the mixer at least this far ahead of its clock. */
const SOON = 0.002;

interface Decoded { buffer: AudioBuffer | null; ready: Promise<boolean> }
const decoded = new Map<string, Decoded>();
/** Decodes a file once: the same effect in twenty places is one sound in memory. */
function decodeSound(url: string): Decoded {
  const known = decoded.get(url);
  if (known) return known;
  const entry: Decoded = { buffer: null, ready: Promise.resolve(false) };
  decoded.set(url, entry);
  entry.ready = fetch(url).then(answer => { if (!answer.ok) throw new Error(String(answer.status)); return answer.arrayBuffer(); })
    .then(bytes => mixer().decodeAudioData(bytes)).then(buffer => { entry.buffer = buffer; return true; }).catch(() => false);
  return entry;
}

let auditioned: (() => void) | null = null;
/** Lets one sound be heard right away, for choosing among many. The one before it stops. Answers how to stop it. */
export function auditionSound(url: string, volume = 1) {
  auditioned?.();
  const context = mixer(), source = context.createBufferSource(), level = context.createGain(), entry = decodeSound(url);
  let started = false, stopped = false;
  const stop = () => { if (stopped) return; stopped = true; if (started) { level.gain.setTargetAtTime(0, context.currentTime, RELEASE / 4); source.stop(context.currentTime + RELEASE * 2); } };
  auditioned = stop;
  void Promise.all([entry.ready, context.state === 'running' ? null : context.resume()]).then(() => {
    if (stopped || !entry.buffer) return;
    source.buffer = entry.buffer; level.gain.value = volume; source.connect(level).connect(context.destination);
    source.onended = () => { stopped = true; level.disconnect(); }; source.start(); started = true;
  });
  return stop;
}
/** Decodes sounds before anyone asks to hear them. */
export function decodeSounds(urls: Iterable<string>) { for (const url of urls) decodeSound(url); }

/**
 * Plays short sounds next to a running video, each on its sample. They are decoded beforehand and handed to the
 * browser's mixer ahead of their time, so neither the start of a media element nor a busy page delays them.
 */
export function createSoundBoard() {
  const transport = createTransport(), voices = new Map<string, Voice>(), out = mixer().createGain();
  out.connect(mixer().destination);
  let began = 0, running = false, stopped = 0, scrubbed = -1, slices: Slice[] = [];

  const release = ({ source, level }: Slice) => {
    const { currentTime } = mixer();
    level.gain.cancelScheduledValues(currentTime); level.gain.setTargetAtTime(0, currentTime, RELEASE / 4);
    source.stop(currentTime + RELEASE * 2);
  };
  function drop(id: string) {
    const voice = voices.get(id);
    if (!voice) return;
    voices.delete(id);
    if (voice.when > mixer().currentTime) { voice.source.stop(); voice.level.disconnect(); } else release(voice);
  }
  function play(clip: ResolvedClip, buffer: AudioBuffer) {
    const context = mixer(), plan = planSound(clip, { transport, mixer: context.currentTime + SOON, from: began });
    if (!plan) return;
    // Between two samples the browser would blend them, which takes the edge off a click.
    const whole = (seconds: number) => Math.round(seconds * context.sampleRate) / context.sampleRate;
    const when = whole(plan.when), source = context.createBufferSource(), level = context.createGain();
    source.buffer = buffer; source.playbackRate.value = plan.rate; level.gain.value = clip.volume;
    if (plan.levels) {
      const fade = context.createGain();
      fade.gain.setValueAtTime(plan.levels[0].level, when);
      for (const point of plan.levels.slice(1)) fade.gain.linearRampToValueAtTime(point.level, point.at);
      source.connect(fade).connect(level);
    } else source.connect(level);
    level.connect(out);
    source.start(when, whole(plan.offset), plan.length);
    source.onended = () => level.disconnect();
    voices.set(clip.id, { source, level, key: soundKey(clip), when, due: plan.due });
  }
  /** While the playhead is moved by hand, the sounds under it are heard for a moment. */
  function scrub(clips: ResolvedClip[], seconds: number) {
    const context = mixer(), frame = Math.floor(seconds * 30 + 0.001), first = scrubbed < 0;
    if (frame === scrubbed) return;
    scrubbed = frame; slices.forEach(release); slices = [];
    // Neither opening a video nor the end of playback is a move by hand.
    if (first || performance.now() - stopped < AFTER_PAUSE) return;
    if (context.state !== 'running') { void context.resume(); return; }
    for (const clip of clips) {
      if (frame < clip.frameIn || frame >= clip.frameOut) continue;
      const { buffer } = decodeSound(clip.mediaUrl);
      if (!buffer) continue;
      const source = context.createBufferSource(), level = context.createGain(), at = context.currentTime + SOON;
      source.buffer = buffer;
      level.gain.setValueAtTime(clip.volume, at); level.gain.setValueAtTime(clip.volume, at + SLICE - SLICE_END); level.gain.linearRampToValueAtTime(0, at + SLICE);
      source.connect(level).connect(out); source.onended = () => level.disconnect();
      source.start(at, (clip.trimIn + frame - clip.frameIn) / 30, SLICE); slices.push({ source, level });
    }
  }

  return {
    /** Decodes what will be needed, so the first playback has it. Files the mixer cannot read are reported. */
    prepare(clips: ResolvedClip[], onRefused: (url: string) => void) { for (const url of new Set(clips.map(clip => clip.mediaUrl))) void decodeSound(url).ready.then(done => { if (!done) onRefused(url); }); },
    /** Hands over what is due and takes back what no longer fits. Called on every frame and every event of the video. */
    sync(clips: ResolvedClip[], { seconds, rate, playing, asked, until }: SoundMoment) {
      if (!playing) {
        if (running) { running = false; stopped = performance.now(); for (const id of [...voices.keys()]) drop(id); transport.reset(); }
        if (!asked) scrub(clips, seconds);
        return;
      }
      const context = mixer();
      if (!running) { running = true; began = seconds; scrubbed = 0; slices.forEach(release); slices = []; if (context.state !== 'running') void context.resume(); }
      transport.read(seconds, mixerHeard(), rate);
      if (!transport.known || context.state !== 'running') return;
      const due = dueSounds(clips, { seconds, rate, until }), wanted = new Set(due.map(clip => clip.id)), now = context.currentTime;
      for (const [id, voice] of voices) if (!wanted.has(id) && (voice.when > now || !clips.some(clip => clip.id === id))) drop(id);
      for (const clip of due) {
        const { buffer } = decodeSound(clip.mediaUrl), voice = voices.get(clip.id);
        if (!buffer) continue;
        if (voice && voice.key === soundKey(clip) && !soundIsOff(clip, voice, transport, now)) {
          if (Math.abs(voice.level.gain.value - clip.volume) > 0.002) voice.level.gain.setTargetAtTime(clip.volume, now, 0.01);
          continue;
        }
        // A sound that should be heard already starts with the first reading; the others wait until several agree.
        if (!voice && !transport.steady && transport.mixerAt(clip.frameIn / 30) > now + 0.03) continue;
        if (voice) drop(clip.id);
        play(clip, buffer);
      }
    },
    set muted(value: boolean) { out.gain.value = value ? 0 : 1; },
    destroy() { for (const id of [...voices.keys()]) drop(id); slices.forEach(release); slices = []; setTimeout(() => out.disconnect(), 50); },
  };
}
export type SoundBoard = ReturnType<typeof createSoundBoard>;
