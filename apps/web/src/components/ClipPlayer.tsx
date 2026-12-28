import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { CLIP_FULL_REGION, clipsNear, originalGain, planClipPlayback, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import './TimelineClips.css';

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Every clip of the version on screen, back to front. */
  clips: ResolvedClip[];
  frame: number;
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
const FOLLOWED_EVENTS = ['play', 'playing', 'pause', 'seeking', 'seeked', 'waiting', 'ratechange', 'timeupdate', 'ended', 'loadedmetadata', 'canplay'] as const;

interface ElementProps {
  clip: ResolvedClip; muted: boolean;
  register: (id: string, element: HTMLMediaElement) => () => void;
  onReady: () => void; onSettled: (id: string) => void; onFailed: (id: string) => void;
}
function ClipElement({ clip, muted, register, onReady, onSettled, onFailed }: ElementProps) {
  const ref = useRef<HTMLMediaElement>(null);
  useLayoutEffect(() => ref.current ? register(clip.id, ref.current) : undefined, [clip.id, register]);
  const shared = { src: clip.mediaUrl, muted, preload: 'auto' as const, onLoadedMetadata: onReady, onCanPlay: onReady, onSeeked: () => onSettled(clip.id), onError: () => onFailed(clip.id) };
  if (clip.kind === 'audio') return <audio ref={ref as RefObject<HTMLAudioElement>} {...shared}/>;
  const { x, y, w, h } = clip.region ?? CLIP_FULL_REGION;
  return <video ref={ref as RefObject<HTMLVideoElement>} {...shared} playsInline disablePictureInPicture
    style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}/>;
}

/**
 * Plays music and video clips together with the version's own video. The main video's clock is the only clock: after
 * every event and on every frame each clip is told where it should be, so play, seek, loop and speed need no extra
 * wiring. Nothing is encoded; the browser mixes the sound and stacks the picture.
 */
export function ClipPlayer({ videoRef, clips, frame, muted, style }: Props) {
  const elements = useRef(new Map<string, HTMLMediaElement>());
  const playback = useRef(new Map<string, Playback>());
  const startSeconds = useRef(TYPICAL_START_SECONDS);
  const animation = useRef<number | null>(null);
  const latest = useRef(clips);
  latest.current = clips;
  const [blocked, setBlocked] = useState(false);
  const [failedId, setFailedId] = useState<string | null>(null);
  const near = clipsNear(clips, frame);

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

  const sync = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const seconds = video.currentTime;
    const playing = !video.paused && !video.ended && !video.seeking && video.readyState >= HAVE_FUTURE_DATA;
    const level = originalGain(latest.current, seconds);
    if (Math.abs(video.volume - level) > 0.001) video.volume = level;
    for (const clip of latest.current) {
      const element = elements.current.get(clip.id), entry = memory(clip.id);
      if (!element || entry.failed) continue;
      if (entry.starting && !element.paused && element.currentTime > entry.starting.from) {
        const waited = (performance.now() - entry.starting.at) / 1000 - (element.currentTime - entry.starting.from) / element.playbackRate;
        startSeconds.current = Math.max(0, Math.min(MAX_START_SECONDS, waited)); entry.starting = null;
      }
      const plan = planClipPlayback(clip, { seconds, playing, mediaTime: element.currentTime, mediaPaused: element.paused, mediaSeeking: element.seeking, correcting: entry.correcting, startLead: startSeconds.current * video.playbackRate });
      entry.correcting = plan.correcting;
      if (Math.abs(element.volume - plan.gain) > 0.001) element.volume = plan.gain;
      const visibility = plan.active ? 'visible' : 'hidden';
      if (clip.kind === 'video' && element.style.visibility !== visibility) element.style.visibility = visibility;
      const rate = Math.max(MIN_RATE, Math.min(MAX_RATE, video.playbackRate * plan.rate));
      if (Math.abs(element.playbackRate - rate) > 0.001) element.playbackRate = rate;
      if (plan.seekTo !== null) {
        entry.seekStarted = performance.now();
        entry.starting = null;
        element.currentTime = plan.seekTo + (plan.play ? Math.min(MAX_SEEK_LEAD, entry.seekSeconds * video.playbackRate) : 0);
      }
      // play() on a finished file would start it over; the clip has simply run out of sound.
      if (plan.play && element.paused && (!element.ended || plan.seekTo !== null)) {
        // Only an undisturbed start from a waiting position says how long this computer needs.
        entry.starting = plan.seekTo === null && element.readyState >= HAVE_FUTURE_DATA ? { at: performance.now(), from: element.currentTime } : null;
        start(element);
      }
      else if (!plan.play && !element.paused) { entry.starting = null; element.pause(); }
    }
  }, [memory, start, videoRef]);

  const follow = useCallback(() => {
    if (animation.current !== null) return;
    const tick = () => {
      animation.current = null;
      sync();
      if (videoRef.current && !videoRef.current.paused) animation.current = requestAnimationFrame(tick);
    };
    animation.current = requestAnimationFrame(tick);
  }, [sync, videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    // Frame callbacks stop in a hidden tab while sound goes on, so events alone must be enough to stay in step.
    const update = () => { sync(); if (!video.paused) follow(); };
    for (const name of FOLLOWED_EVENTS) video.addEventListener(name, update);
    update();
    return () => {
      for (const name of FOLLOWED_EVENTS) video.removeEventListener(name, update);
      if (animation.current !== null) cancelAnimationFrame(animation.current);
      animation.current = null;
      video.volume = 1;
    };
  }, [follow, sync, videoRef]);
  const loaded = near.map(clip => clip.id).join();
  useLayoutEffect(() => { sync(); }, [sync, clips, loaded]);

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
  function allowSound() {
    // Inside the click every waiting element may start; sync pauses the ones whose time has not come.
    setBlocked(false);
    for (const element of elements.current.values()) void element.play().catch(() => {});
    sync();
  }

  const failedClip = clips.find(clip => clip.id === failedId);
  return <>
    <div className="vi-clip-stage" style={style} aria-hidden="true">
      {near.map(clip => <ClipElement key={clip.id} clip={clip} muted={muted} register={register} onReady={sync} onSettled={settled} onFailed={failed}/>)}
    </div>
    {blocked ? <button type="button" className="vi-clip-unblock" onClick={allowSound}>브라우저가 얹은 소리를 막았습니다 · 눌러서 켜기</button>
      : failedClip ? <p className="vi-clip-unblock" role="alert">‘{failedClip.name}’을 재생하지 못했습니다. 클립을 지우고 다시 얹어 주세요.</p> : null}
  </>;
}
