import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, Ref, RefObject } from 'react';
import type { Region } from '../../../../packages/core/types';
import type { InsertState, SequenceClock } from '../../../../packages/core/sequence-clock.mjs';
import type { TimelineMedia } from '../../../../packages/core/timeline-player.mjs';
import { activeAt, CLIP_FULL_REGION, clipsNear, originalGain, planClipPlayback, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import { playsDecoded } from '../../../../packages/core/sound-schedule.mjs';
import { createSoundBoard, type SoundBoard } from '../soundBoard';
import './TimelineClips.css';

/** What the workspace asks of the player while an inserted video is the clock. */
export interface ClipStage {
  /** Tells every clip where it should be now, and keeps doing so while something plays. */
  update: () => void;
  insert: (id: string) => InsertState;
  /** Shows a laid picture in another place right away, while it is moved by hand. */
  place: (id: string, region: Region) => void;
}
interface Props {
  videoRef: RefObject<TimelineMedia | null>;
  stageRef: Ref<ClipStage>;
  clock: SequenceClock;
  /** Whether the user has asked for playback; inside an insert the version's own video is paused either way. */
  isRunning: () => boolean;
  /** Joined second playback turns back at, so nothing behind it is handed to the mixer. */
  stopAt: () => number;
  /** An inserted video moved on. Works in a hidden tab, where frame callbacks stop. */
  onInsertTime: () => void;
  /** Every clip of the version on screen, back to front, on the joined timeline. */
  clips: ResolvedClip[];
  position: number;
  muted: boolean;
  /** Box of the version's picture inside the viewer. */
  style: CSSProperties;
}
interface Playback { correcting: boolean; seekStarted: number; seekSeconds: number; failed: boolean; starting: { at: number; from: number } | null }

const HAVE_FUTURE_DATA = 3;
/** A decoder needs time to reach a new position; aiming ahead by the last measured time lands on the beat. */
const MAX_SEEK_LEAD = 0.5;
/** Time from play() to moving sound, measured on every start; the first value is a typical one. */
const TYPICAL_START_SECONDS = 0.08, MAX_START_SECONDS = 0.3;
const MIN_RATE = 0.0625, MAX_RATE = 16;
/** A time computed from frames can fall a hair short of its frame, and the picture before it would show. */
const INSIDE_FRAME = 0.001;
/** An inserted video this close to its place is followed; one further away is still jumping there. */
const FOLLOW_SECONDS = 0.25;
const show = (element: HTMLElement, visible: boolean) => { const visibility = visible ? 'visible' : 'hidden'; if (element.style.visibility !== visibility) element.style.visibility = visibility; };
const FOLLOWED_EVENTS = ['play', 'playing', 'pause', 'seeking', 'seeked', 'waiting', 'ratechange', 'timeupdate', 'ended', 'loadedmetadata', 'canplay'] as const;

interface ElementProps {
  clip: ResolvedClip; muted: boolean;
  register: (id: string, element: HTMLMediaElement) => () => void;
  onReady: () => void; onSettled: (id: string) => void; onFailed: (id: string) => void; onTime: (id: string) => void;
}
function ClipElement({ clip, muted, register, onReady, onSettled, onFailed, onTime }: ElementProps) {
  const ref = useRef<HTMLMediaElement>(null);
  useLayoutEffect(() => ref.current ? register(clip.id, ref.current) : undefined, [clip.id, register]);
  const shared = { src: clip.mediaUrl, muted, preload: 'auto' as const, onLoadedMetadata: onReady, onCanPlay: onReady, onSeeked: () => onSettled(clip.id), onError: () => onFailed(clip.id), onTimeUpdate: () => onTime(clip.id), onEnded: () => onTime(clip.id) };
  if (clip.kind === 'audio') return <audio ref={ref as RefObject<HTMLAudioElement>} {...shared}/>;
  return <video ref={ref as RefObject<HTMLVideoElement>} {...shared} playsInline disablePictureInPicture style={boxOf(clip.region)}/>;
}
const boxOf = ({ x, y, w, h }: Region = CLIP_FULL_REGION) => ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
/** Decoded before its time comes, so it is there with its first frame. */
function ClipPicture({ clip, register, onFailed }: { clip: ResolvedClip; register: (id: string, element: HTMLImageElement) => () => void; onFailed: (id: string) => void }) {
  const ref = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => ref.current ? register(clip.id, ref.current) : undefined, [clip.id, register]);
  return <img ref={ref} src={clip.mediaUrl} alt="" decoding="sync" draggable={false} onError={() => onFailed(clip.id)} style={boxOf(clip.region)}/>;
}

/**
 * Plays music and video clips together with the version's own video. One clock says what time it is on the joined
 * timeline: after every event and on every frame each clip is told where it should be, so play, seek, loop and speed
 * need no extra wiring. Nothing is encoded; the browser mixes the sound and stacks the picture. Short sounds have no
 * element: the sound board plays them from memory, on their very sample.
 */
export function ClipPlayer({ videoRef, stageRef, clock, isRunning, stopAt, onInsertTime, clips, position, muted, style }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLMediaElement>()), pictures = useRef(new Map<string, HTMLImageElement>());
  const playback = useRef(new Map<string, Playback>());
  const startSeconds = useRef(TYPICAL_START_SECONDS);
  const animation = useRef<number | null>(null);
  /** Short files the mixer could not read. They play from an element like long ones. */
  const [refused, setRefused] = useState<readonly string[]>([]);
  const { sounds, layers } = useMemo(() => { const short = (clip: ResolvedClip) => playsDecoded(clip) && !refused.includes(clip.mediaUrl); return { sounds: clips.filter(short), layers: clips.filter(clip => !short(clip)) }; }, [clips, refused]);
  const board = useRef<SoundBoard | null>(null), latest = useRef({ clips, sounds, layers });
  latest.current = { clips, sounds, layers };
  const [blocked, setBlocked] = useState(false);
  const [failedId, setFailedId] = useState<string | null>(null);
  const near = clipsNear(layers, position);

  const memory = useCallback((id: string) => {
    let entry = playback.current.get(id);
    if (!entry) { entry = { correcting: false, seekStarted: 0, seekSeconds: 0, failed: false, starting: null }; playback.current.set(id, entry); }
    return entry;
  }, []);

  const start = useCallback((element: HTMLMediaElement) => {
    void element.play().catch((error: DOMException) => {
      // A pause or seek right after play is normal. Only a browser that refuses sound needs a click.
      if (error.name === 'NotAllowedError') setBlocked(true);
    });
  }, []);

  const insertState = useCallback((id: string): InsertState => {
    const element = elements.current.get(id), clip = latest.current.clips.find(item => item.id === id);
    if (playback.current.get(id)?.failed || element?.ended) return { seconds: 0, moving: false, broken: true };
    if (!element || !clip) return { seconds: 0, moving: false, broken: false };
    return { seconds: element.currentTime - clip.trimIn / 30, moving: !element.paused && !element.seeking && element.readyState >= HAVE_FUTURE_DATA, broken: false };
  }, []);

  const sync = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const seconds = clock.seconds(video.currentTime), gap = clock.gap, insert = gap ? insertState(gap.id) : null, running = isRunning();
    // Inside an insert everything else waits until the inserted video really moves.
    const playing = insert ? running && (insert.moving || insert.broken) : !video.paused && !video.ended && !video.seeking && video.readyState >= HAVE_FUTURE_DATA;
    const following = insert?.moving && Math.abs(insert.seconds - clock.offset) <= FOLLOW_SECONDS;
    if (stage.current) stage.current.dataset.covering = String(Boolean(gap));
    const level = gap ? 0 : originalGain(latest.current.clips, seconds);
    if (Math.abs(video.volume - level) > 0.001) video.volume = level;
    // Also without any sound left: one that was removed while it is heard has to stop.
    if (board.current) board.current.sync(latest.current.sounds, { seconds: gap && following ? gap.start / 30 + insert!.seconds : seconds, rate: video.playbackRate, playing, asked: running, until: stopAt() });
    for (const clip of latest.current.layers) {
      const picture = pictures.current.get(clip.id);
      if (picture) { show(picture, activeAt(clip, seconds)); continue; }
      const element = elements.current.get(clip.id), entry = memory(clip.id);
      if (!element || entry.failed) continue;
      if (entry.starting && !element.paused && element.currentTime > entry.starting.from) {
        const waited = (performance.now() - entry.starting.at) / 1000 - (element.currentTime - entry.starting.from) / element.playbackRate;
        startSeconds.current = Math.max(0, Math.min(MAX_START_SECONDS, waited)); entry.starting = null;
      }
      const leading = clip.id === gap?.id;
      // The inserted video is the clock itself, so while it moves there is nothing to correct.
      const at = leading && following ? Math.min((clip.frameOut - 0.5) / 30, clip.frameIn / 30 + insert.seconds) : seconds;
      const plan = planClipPlayback(clip, { seconds: at, playing: leading ? running : playing, mediaTime: element.currentTime, mediaPaused: element.paused, mediaSeeking: element.seeking, correcting: entry.correcting, startLead: startSeconds.current * video.playbackRate });
      entry.correcting = plan.correcting;
      if (Math.abs(element.volume - plan.gain) > 0.001) element.volume = plan.gain;
      if (clip.kind === 'video') show(element, plan.active);
      const rate = Math.max(MIN_RATE, Math.min(MAX_RATE, video.playbackRate * plan.rate));
      if (Math.abs(element.playbackRate - rate) > 0.001) element.playbackRate = rate;
      if (plan.seekTo !== null) {
        entry.seekStarted = performance.now();
        entry.starting = null;
        element.currentTime = plan.seekTo + INSIDE_FRAME + (plan.play && !leading ? Math.min(MAX_SEEK_LEAD, entry.seekSeconds * video.playbackRate) : 0);
      }
      // play() on a finished file would start it over; the clip has simply run out of sound.
      if (plan.play && element.paused && (!element.ended || plan.seekTo !== null)) {
        // Only an undisturbed start from a waiting position says how long this computer needs.
        entry.starting = plan.seekTo === null && element.readyState >= HAVE_FUTURE_DATA ? { at: performance.now(), from: element.currentTime } : null;
        start(element);
      }
      else if (!plan.play && !element.paused) { entry.starting = null; element.pause(); }
    }
  }, [clock, insertState, isRunning, memory, start, stopAt, videoRef]);
  useEffect(() => { if (sounds.length) (board.current ??= createSoundBoard()).prepare(sounds, url => setRefused(known => known.includes(url) ? known : [...known, url])); }, [sounds]);
  useEffect(() => { if (board.current) board.current.muted = muted; }, [muted, sounds]);
  useEffect(() => () => { board.current?.destroy(); board.current = null; }, []);

  const follow = useCallback(() => {
    if (animation.current !== null) return;
    const tick = () => {
      animation.current = null;
      sync();
      if (videoRef.current && !videoRef.current.paused || clock.gap && isRunning()) animation.current = requestAnimationFrame(tick);
    };
    animation.current = requestAnimationFrame(tick);
  }, [clock, isRunning, sync, videoRef]);
  const update = useCallback(() => { sync(); if (videoRef.current && !videoRef.current.paused || clock.gap && isRunning()) follow(); }, [clock, follow, isRunning, sync, videoRef]);
  const place = useCallback((id: string, region: Region) => { const element = elements.current.get(id) ?? pictures.current.get(id); if (element) Object.assign(element.style, boxOf(region)); }, []);
  useImperativeHandle(stageRef, () => ({ update, insert: insertState, place }), [update, insertState, place]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // Frame callbacks stop in a hidden tab while sound goes on, so events alone must be enough to stay in step.
    for (const name of FOLLOWED_EVENTS) video.addEventListener(name, update);
    update();
    return () => {
      for (const name of FOLLOWED_EVENTS) video.removeEventListener(name, update);
      if (animation.current !== null) cancelAnimationFrame(animation.current);
      animation.current = null;
      video.volume = 1;
    };
  }, [update, videoRef]);
  const loaded = near.map(clip => clip.id).join();
  useLayoutEffect(() => { sync(); }, [sync, clips, loaded]);

  const register = useCallback((id: string, element: HTMLMediaElement) => {
    elements.current.set(id, element);
    return () => { element.pause(); elements.current.delete(id); playback.current.delete(id); };
  }, []);
  const registerPicture = useCallback((id: string, element: HTMLImageElement) => {
    pictures.current.set(id, element);
    return () => { pictures.current.delete(id); };
  }, []);
  const settled = useCallback((id: string) => {
    const entry = memory(id);
    if (entry.seekStarted) entry.seekSeconds = (performance.now() - entry.seekStarted) / 1000;
    entry.seekStarted = 0;
    sync();
  }, [memory, sync]);
  const failed = useCallback((id: string) => { memory(id).failed = true; setFailedId(id); }, [memory]);
  const timed = useCallback((id: string) => { if (clock.gap?.id === id) { onInsertTime(); sync(); } }, [clock, onInsertTime, sync]);
  function allowSound() {
    // Inside the click every waiting element may start; sync pauses the ones whose time has not come.
    setBlocked(false);
    for (const element of elements.current.values()) void element.play().catch(() => {});
    sync();
  }

  const failedClip = clips.find(clip => clip.id === failedId);
  return <>
    <div className="vi-clip-stage" ref={stage} style={style} aria-hidden="true">
      {near.map(clip => clip.kind === 'image' ? <ClipPicture key={clip.id} clip={clip} register={registerPicture} onFailed={failed}/> : <ClipElement key={clip.id} clip={clip} muted={muted} register={register} onReady={sync} onSettled={settled} onFailed={failed} onTime={timed}/>)}
    </div>
    {blocked ? <button type="button" className="vi-clip-unblock" onClick={allowSound}>브라우저가 얹은 소리를 막았습니다 · 눌러서 켜기</button>
      : failedClip ? <p className="vi-clip-unblock" role="alert">‘{failedClip.name}’을 재생하지 못했습니다. 클립을 지우고 다시 얹어 주세요.</p> : null}
  </>;
}
