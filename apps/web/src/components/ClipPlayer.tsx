import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ClipMedia } from '../../../../packages/core/types';
import type { ClipPreview } from '../clipPreview';
import { useLocalMedia } from '../useLocalMedia';
import type { CSSProperties, Ref, RefObject } from 'react';
import type { InsertState, SequenceClock } from '../../../../packages/core/sequence-clock.mjs';
import type { TimelineMedia } from '../../../../packages/core/timeline-player.mjs';
import { CLIP_FULL_REGION, clipsNear, originalGain, planClipPlayback, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import type { EffectCues } from './useEffectCues';
import './TimelineClips.css';

/** What the workspace asks of the player while an inserted video is the clock. */
export interface ClipStage {
  /** Tells every clip where it should be now, and keeps doing so while something plays. */
  update: () => void;
  insert: (id: string) => InsertState;
}
interface Props {
  cues: EffectCues;
  bypassId: string | null;
  videoRef: RefObject<TimelineMedia | null>;
  stageRef: Ref<ClipStage>;
  clock: SequenceClock;
  /** Whether the user has asked for playback; inside an insert the version's own video is paused either way. */
  isRunning: () => boolean;
  /** An inserted video moved on. Works in a hidden tab, where frame callbacks stop. */
  onInsertTime: () => void;
  /** Every clip of the version on screen, back to front, on the joined timeline. */
  clips: ResolvedClip[];
  preview?: ClipPreview | null;
  media: ClipMedia[];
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
const FOLLOWED_EVENTS = ['play', 'playing', 'pause', 'seeking', 'seeked', 'waiting', 'ratechange', 'timeupdate', 'ended', 'loadedmetadata', 'canplay'] as const;

interface ElementProps {
  clip: ResolvedClip; muted: boolean;
  local?: File; converted: boolean;
  register: (id: string, element: HTMLMediaElement) => () => void;
  onReady: () => void; onSettled: (id: string) => void; onFailed: (id: string) => void; onTime: (id: string) => void;
}

function ClipElement({ clip, muted, local, converted, register, onReady, onSettled, onFailed, onTime }: ElementProps) {
  const ref = useRef<HTMLMediaElement>(null);
  useLayoutEffect(() => ref.current ? register(clip.id, ref.current) : undefined, [clip.id, register]);
  // Replacing src while a dropped MP3 is playing flushes the decoder and
  // audibly restarts the clip. Use the worker's seekable copy at the next
  // pause. A local decode failure still falls back immediately.
  const [file, setFile] = useState(local);
  useLocalMedia(ref, file);
  useLayoutEffect(() => {
    const media = ref.current;
    if (!media || !file || !converted) return;
    const switchWhenIdle = () => { if (media.paused || media.ended) setFile(undefined); };
    switchWhenIdle();
    media.addEventListener('pause', switchWhenIdle);
    return () => media.removeEventListener('pause', switchWhenIdle);
  }, [file, converted]);
  const error = () => {
    if (file) setFile(undefined);
    else if (clip.mediaUrl) onFailed(clip.id);
  };
  const shared = { src: file ? undefined : clip.mediaUrl || undefined, muted, preload: 'auto' as const, onLoadedMetadata: onReady, onCanPlay: onReady, onSeeked: () => onSettled(clip.id), onError: error, onTimeUpdate: () => onTime(clip.id), onEnded: () => onTime(clip.id) };
  if (clip.kind === 'audio') return <audio ref={ref as RefObject<HTMLAudioElement>} {...shared}/>;
  const { x, y, w, h } = clip.region ?? CLIP_FULL_REGION;
  return <video ref={ref as RefObject<HTMLVideoElement>} {...shared} playsInline disablePictureInPicture
    style={{ objectFit: clip.fit ?? 'contain', left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}/>;
}

/**
 * Plays music and video clips together with the version's own video. One clock says what time it is on the joined
 * timeline: after every event and on every frame each clip is told where it should be, so play, seek, loop and speed
 * need no extra wiring. Nothing is encoded; the browser mixes the sound and stacks the picture.
 */
export function ClipPlayer({ videoRef, cues, bypassId, stageRef, clock, isRunning, onInsertTime, clips, preview, media, position, muted, style }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLMediaElement>());
  const playback = useRef(new Map<string, Playback>());
  const startSeconds = useRef(TYPICAL_START_SECONDS);
  const animation = useRef<number | null>(null);
  const latest = useRef(clips);
  latest.current = clips;
  const [blocked, setBlocked] = useState(false);
  const [failedId, setFailedId] = useState<string | null>(null);
  const near = useMemo(() => clipsNear(clips, position), [clips, position]);
  const converted = useMemo(() => new Set(media.filter(item => item.prepared === 'converted').map(item => item.id)), [media]);
  // Keep bypassed decoders moving so releasing the key needs no seek or reload.
  const audible = useMemo(() => bypassId ? clips.filter(clip => clip.id !== bypassId) : clips, [clips, bypassId]);
  const mix = useRef({ audible, bypassId });
  mix.current = { audible, bypassId };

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
    const element = elements.current.get(id), clip = latest.current.find(item => item.id === id);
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
    const level = gap ? 0 : originalGain(mix.current.audible, seconds);
    if (Math.abs(video.volume - level) > 0.001) video.volume = level;
    for (const clip of latest.current) {
      const element = elements.current.get(clip.id);
      if (!element || !element.hasAttribute('src')) continue;
      const entry = memory(clip.id);
      if (entry.failed) continue;
      if (cues.heard.has(clip.id)) {
        if (seconds >= clip.frameIn / 30 && seconds < clip.frameOut / 30 && running) continue;
        cues.heard.delete(clip.id);
      }
      if (entry.starting && !element.paused && element.currentTime > entry.starting.from) {
        const waited = (performance.now() - entry.starting.at) / 1000 - (element.currentTime - entry.starting.from) / element.playbackRate;
        startSeconds.current = Math.max(0, Math.min(MAX_START_SECONDS, waited)); entry.starting = null;
      }
      const leading = clip.id === gap?.id;
      // The inserted video is the clock itself, so while it moves there is nothing to correct.
      const at = leading && following ? Math.min((clip.frameOut - 0.5) / 30, clip.frameIn / 30 + insert.seconds) : seconds;
      const plan = planClipPlayback(clip, { seconds: at, playing: leading ? running : playing, mediaTime: element.currentTime, mediaPaused: element.paused, mediaSeeking: element.seeking, correcting: entry.correcting, startLead: startSeconds.current * video.playbackRate });
      entry.correcting = plan.correcting;
      const bypassed = clip.id === mix.current.bypassId, gain = bypassed ? 0 : plan.gain;
      if (Math.abs(element.volume - gain) > 0.001) element.volume = gain;
      const visibility = plan.active && !bypassed ? 'visible' : 'hidden';
      if (clip.kind === 'video' && element.style.visibility !== visibility) element.style.visibility = visibility;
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
  }, [clock, cues, insertState, isRunning, memory, start, videoRef]);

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
  useImperativeHandle(stageRef, () => ({ update, insert: insertState }), [update, insertState]);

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
  useLayoutEffect(() => { sync(); }, [sync, clips, loaded, bypassId]);

  const register = useCallback((id: string, element: HTMLMediaElement) => {
    elements.current.set(id, element);
    return () => { element.pause(); elements.current.delete(id); playback.current.delete(id); };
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
  function reloadClip(id: string) {
    const element = elements.current.get(id);
    if (!element) return;
    playback.current.delete(id);
    setFailedId(null);
    element.load();
  }
  return <>
    <div className="vi-clip-stage" ref={stage} style={style} aria-hidden="true">
      {near.map(clip => <ClipElement key={clip.id} clip={clip} muted={muted}
        local={preview?.clip.id === clip.id ? preview.file : undefined} converted={converted.has(clip.mediaId)}
        register={register} onReady={sync} onSettled={settled} onFailed={failed} onTime={timed}/>)}
    </div>
    {blocked ? <button type="button" className="vi-clip-unblock" onClick={allowSound}>브라우저가 얹은 소리를 막았습니다 · 눌러서 켜기</button>
      : failedClip && near.includes(failedClip) ? <button type="button" className="vi-clip-unblock" onClick={() => reloadClip(failedClip.id)}>‘{failedClip.name}’ 연결 실패 · 다시 불러오기</button> : null}
  </>;
}
