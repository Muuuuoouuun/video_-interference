import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Asset, Version } from '../../../../packages/core/types';
import type { TimelineMedia } from '../../../../packages/core/timeline-player.mjs';
import { createRangePlaybackController } from '../../../../packages/core/range-playback.mjs';
import type { PlaybackCommand } from '../../../../packages/core/range-playback.mjs';
import type { ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import { fromSequence, gapFrame, toSequence, type Sequence } from '../../../../packages/core/clip-sequence.mjs';
import { createSequenceClock } from '../../../../packages/core/sequence-clock.mjs';
import type { ClipStage } from '../components/ClipPlayer';
import type { TimecodeSeekHandle } from '../components/TimecodeSeek';
import { clamp } from '../workspace/input';
import type { Playhead } from '../workspace/playhead';

export const FPS = 30;
/** Just inside a frame: at exactly `frame / 30` rounding makes a browser show the picture before it. */
export const frameSeconds = (frame: number) => frame / FPS + 0.001;
/**
 * The version's video starts unheard a little before an insert ends, so the scene behind it follows without a pause.
 * How long a start takes depends on the computer, so every handover measures it for the next one.
 */
const TYPICAL_RESUME_SECONDS = 0.05, MAX_RESUME_SECONDS = 0.3, RESUME_DRIFT_SECONDS = 0.15;
export const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export interface PlayerOptions {
  version: Version;
  asset: Asset;
  durationFrames: number;
  /** The frame the app wants on screen. Another value than the last one reported from here seeks to it. */
  frame: number;
  focusFrameToken?: number;
  safeIn: number;
  safeOut: number;
  hasActiveRange: boolean;
  editingLocked: boolean;
  laidClips: ResolvedClip[];
  sequence: Sequence;
  /** Joined frames across the full width of the timeline. */
  shownFrames: number;
  /** Hears every presented frame. */
  playhead: Playhead;
  onFrameChange: (frame: number) => void;
}

/** Plays and seeks the version together with everything inserted into it. Nothing here knows about panels or markup. */
export function usePlayer({ version, asset, durationFrames, frame, focusFrameToken, safeIn, safeOut, hasActiveRange, editingLocked, laidClips, sequence, shownFrames, playhead, onFrameChange }: PlayerOptions) {
  const videoRef = useRef<TimelineMedia>(null);
  const timecodeRef = useRef<TimecodeSeekHandle>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<ClipStage>(null);
  const lastEmittedFrame = useRef<number | null>(null);
  const currentFrameRef = useRef(frame);
  const [playing, setPlaying] = useState(false);
  const [loopRange, setLoopRange] = useState(false);
  const [mediaReady, setMediaReady] = useState(false);
  const [playback] = useState(createRangePlaybackController);
  const [clock] = useState(createSequenceClock);
  /** The playhead inside an inserted video; null while a scene of the version is on screen. */
  const [insertPoint, setInsertPoint] = useState<{ id: string; offset: number } | null>(null);
  const playAttempt = useRef(0);
  const resume = useRef({ lead: TYPICAL_RESUME_SECONDS, started: 0 });
  const playbackCallbacks = useRef({ onFrameChange });
  playbackCallbacks.current = { onFrameChange };
  const [playbackRate, setPlaybackRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [playError, setPlayError] = useState('');
  currentFrameRef.current = frame;

  const mediaState = useCallback(() => {
    const video = videoRef.current;
    return { currentTime: video?.currentTime ?? 0, readyState: video?.readyState ?? 0, paused: video?.paused ?? true, ended: video?.ended ?? false, seeking: video?.seeking ?? false, error: Boolean(video?.error) };
  }, []);

  const publishFrame = useCallback((next: number) => {
    if (lastEmittedFrame.current === next) return;
    lastEmittedFrame.current = next; currentFrameRef.current = next;
    playbackCallbacks.current.onFrameChange(next);
  }, []);

  /** Whole frames into the insert under the playhead. */
  const insertOffset = useCallback(() => clock.gap ? Math.min(clock.gap.length - 1, Math.floor(clock.offset * FPS + 0.001)) : 0, [clock]);
  const readPosition = useCallback(() => clock.gap ? clock.gap.start + insertOffset() : toSequence(clock.sequence, currentFrameRef.current), [clock, insertOffset]);
  const publishInsert = useCallback(() => {
    const gap = clock.gap, offset = insertOffset();
    setInsertPoint(previous => gap ? previous?.id === gap.id && previous.offset === offset ? previous : { id: gap.id, offset } : null);
    if (gap) publishFrame(gapFrame(clock.sequence, gap));
  }, [clock, insertOffset, publishFrame]);
  /** While an insert covers it, the version's video waits on the scene behind the insert. */
  const parkVideo = useCallback(() => {
    const video = videoRef.current, gap = clock.gap;
    if (!video || !gap || video.readyState < 1) return;
    const target = frameSeconds(gapFrame(clock.sequence, gap));
    if (Math.abs(video.currentTime - target) > 0.001) video.currentTime = target;
  }, [clock]);
  const playVideo = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const attempt = ++playAttempt.current;
    setPlayError('');
    void video.play().catch(() => {
      if (attempt !== playAttempt.current || !playback.playingRequested) return;
      playback.requestPause(); video.pause(); setPlaying(false);
      setPlayError('영상을 재생하지 못했습니다. 영상 파일을 확인한 뒤 다시 재생해 주세요.');
    });
  }, [playback]);

  const applyPlayback = useCallback((command: PlaybackCommand | null) => {
    const video = videoRef.current;
    if (!video || !command) return;
    if (command.pause) { playAttempt.current++; video.pause(); setPlaying(false); if (clock.gap) { parkVideo(); publishInsert(); } stageRef.current?.update(); }
    if (command.seekFrame !== undefined && video.readyState >= 1) {
      clock.seek(command.seekFrame); publishInsert();
      video.currentTime = frameSeconds(command.seekFrame);
      publishFrame(command.seekFrame);
    }
    if (command.play) playVideo();
  }, [clock, parkVideo, playVideo, publishFrame, publishInsert]);

  /** The playhead is in an insert now: the version's video steps back and the inserted one takes over. */
  const coverVideo = useCallback(() => {
    playAttempt.current++; videoRef.current?.pause();
    parkVideo(); publishInsert(); stageRef.current?.update();
  }, [parkVideo, publishInsert]);
  /** Moves playback from scene to insert and back. Returns whether an insert is on screen. */
  const stepSequence = useCallback(() => {
    const video = videoRef.current, gap = clock.gap;
    if (!video || !playback.playingRequested || !gap && (video.seeking || video.readyState < 1)) return Boolean(gap);
    const step = clock.advance({ baseSeconds: video.currentTime, baseEnded: video.ended, insert: gap ? stageRef.current?.insert(gap.id) ?? null : null, now: performance.now(), rate: video.playbackRate, lead: resume.current.lead, stopAt: playback.loopEnd });
    if (step === 'enter') coverVideo();
    else if (step === 'prepare' && video.paused) { resume.current.started = performance.now(); playVideo(); }
    else if (step === 'finish') applyPlayback(playback.requestPause());
    else if (step === 'resume' && gap) {
      const ahead = video.currentTime - gap.at / FPS;
      if (video.paused) playVideo();
      else resume.current.lead = clamp((performance.now() - resume.current.started) / 1000 - ahead / video.playbackRate + (ahead > 0 ? 0 : TYPICAL_RESUME_SECONDS), 0.01, MAX_RESUME_SECONDS);
      if (Math.abs(ahead) > RESUME_DRIFT_SECONDS) video.currentTime = frameSeconds(gap.at);
      publishInsert(); stageRef.current?.update();
    }
    return Boolean(clock.gap);
  }, [applyPlayback, clock, coverVideo, playback, playVideo, publishInsert]);

  const samplePlayback = useCallback((publish = false) => {
    if (stepSequence()) { if (publish) publishInsert(); return; }
    const state = mediaState();
    const command = playback.observeFrame(state);
    applyPlayback(command);
    // Frame callbacks watch loop boundaries only. App state follows timeupdate and explicit seeks.
    if (publish && command?.seekFrame === undefined && state.readyState >= 1 && !state.seeking) publishFrame(playback.frameAt(state.currentTime));
  }, [applyPlayback, mediaState, playback, publishFrame, publishInsert, stepSequence]);
  const sampleInsert = useCallback(() => samplePlayback(true), [samplePlayback]);
  const isRunning = useCallback(() => playback.playingRequested, [playback]);
  /** Joined second a loop turns back at. */
  const stopAt = useCallback(() => playback.loopEnd === Infinity ? Infinity : toSequence(clock.sequence, playback.loopEnd) / FPS, [clock, playback]);

  const pauseVideo = useCallback(() => applyPlayback(playback.requestPause()), [applyPlayback, playback]);
  const changePlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, []);
  const stepPlaybackRate = useCallback((direction: number) => {
    const current = videoRef.current?.playbackRate ?? 1;
    const next = direction > 0 ? PLAYBACK_RATES.find(rate => rate > current) ?? 4 : PLAYBACK_RATES.filter(rate => rate < current).at(-1) ?? 0.25;
    changePlaybackRate(next);
  }, [changePlaybackRate]);

  const pauseAndReadFrame = useCallback(() => {
    pauseVideo();
    if (clock.gap) return currentFrameRef.current;
    const video = videoRef.current;
    const next = video && video.readyState >= 1 && Number.isFinite(video.currentTime)
      ? playback.frameAt(video.currentTime) : currentFrameRef.current;
    publishFrame(next);
    return next;
  }, [clock, pauseVideo, playback, publishFrame]);
  const pauseAndReadPosition = useCallback(() => { pauseAndReadFrame(); return readPosition(); }, [pauseAndReadFrame, readPosition]);

  useLayoutEffect(() => {
    applyPlayback(playback.configure({ versionId: asset.id, durationFrames, frameIn: safeIn, frameOut: safeOut, loop: loopRange, rangeAvailable: hasActiveRange, locked: editingLocked }));
    samplePlayback();
  }, [applyPlayback, playback, asset.id, durationFrames, safeIn, safeOut, loopRange, hasActiveRange, editingLocked, samplePlayback]);

  useLayoutEffect(() => {
    // The steps of a draft and its original share one file, which is loaded already.
    setMediaReady((videoRef.current?.readyState ?? 0) >= 2);
    clock.seek(currentFrameRef.current); setInsertPoint(null);
    pauseVideo(); lastEmittedFrame.current = null;
    setMediaError(false); setPlayError('');
  }, [clock, version.id, version.mediaUrl, pauseVideo]);

  useLayoutEffect(() => { if (!hasActiveRange) setLoopRange(false); }, [hasActiveRange]);
  useEffect(() => () => { playAttempt.current++; playback.requestPause(); }, [playback]);

  useLayoutEffect(() => {
    if (lastEmittedFrame.current === frame) return;
    clock.seek(frame); setInsertPoint(null);
    const video = videoRef.current;
    if (video && video.readyState >= 1) { pauseVideo(); video.currentTime = frameSeconds(frame); }
  }, [clock, frame, pauseVideo]);

  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    clock.seek(currentFrameRef.current); setInsertPoint(null);
    pauseVideo();
    lastEmittedFrame.current = null;
    if (video.readyState >= 1) video.currentTime = frameSeconds(currentFrameRef.current);
  }, [clock, focusFrameToken, pauseVideo]);

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playback.playingRequested || !video.paused) { pauseVideo(); return; }
    // A loop is a range of scenes. An insert outside it is left the way any other place outside it is.
    if (clock.gap && playback.loopEnabled && !(safeIn < clock.gap.at && clock.gap.at < safeOut)) { clock.seek(currentFrameRef.current); publishInsert(); }
    const state = mediaState(), gap = clock.gap, restart = clock.finished;
    const command = playback.requestPlay(gap ? { ...state, currentTime: gapFrame(clock.sequence, gap) / FPS, ended: false } : state);
    if (command.pause || gap === null && (playback.loopEnabled || command.seekFrame === undefined)) { applyPlayback(command); return; }
    if (gap === null || restart) {
      // From the beginning, which can be an inserted video too.
      if (clock.sequence.gaps[0]?.at !== 0) { applyPlayback({ seekFrame: 0, play: true }); return; }
      clock.enter(0);
    }
    setPlaying(true); setPlayError('');
    // Safari lets a video start later by itself only if a click has started it before.
    void video.play().catch(() => { /* coverVideo pauses it again. */ });
    coverVideo();
  }, [applyPlayback, clock, coverVideo, mediaState, pauseVideo, playback, publishInsert, safeIn, safeOut]);

  /** Goes to a frame of the version, or `offset` frames into insert number `index`. */
  const moveTo = useCallback((next: number, index = -1, offset = 0) => {
    pauseVideo();
    if (index < 0) clock.seek(next); else clock.enter(index, offset / FPS);
    lastEmittedFrame.current = next;
    currentFrameRef.current = next;
    if (videoRef.current && videoRef.current.readyState >= 1) videoRef.current.currentTime = frameSeconds(next);
    publishInsert(); onFrameChange(next); stageRef.current?.update();
  }, [clock, onFrameChange, pauseVideo, publishInsert]);
  const seekFrame = useCallback((nextFrame: number) => {
    if (!editingLocked) moveTo(clamp(Math.round(nextFrame), 0, durationFrames - 1));
  }, [durationFrames, moveTo, editingLocked]);
  const seekPosition = useCallback((position: number) => {
    if (editingLocked) return;
    const { frame: next, index, offset } = fromSequence(clock.sequence, Math.round(position));
    moveTo(next, index, offset);
  }, [clock, moveTo, editingLocked]);
  const insertHere = insertPoint ? sequence.gaps.find(gap => gap.id === insertPoint.id) ?? null : null;
  const position = insertHere && insertPoint ? insertHere.start + Math.min(insertPoint.offset, insertHere.length - 1) : toSequence(sequence, frame);
  const placed = useRef<{ versionId: string; clips: ResolvedClip[]; sequence: typeof sequence } | null>(null);
  useLayoutEffect(() => {
    const before = placed.current, video = videoRef.current, inside = clock.gap, offset = insertOffset();
    placed.current = { versionId: version.id, clips: laidClips, sequence };
    if (before?.sequence === sequence && before.versionId === version.id) return;
    const live = playback.playingRequested && video && !inside && !video.seeking ? playback.frameAt(video.currentTime) : currentFrameRef.current;
    clock.configure(sequence, live);
    if (before?.versionId !== version.id) {
      // The first frame of a version with an intro is the intro's.
      clock.seek(live);
      if (live === 0 && sequence.gaps[0]?.at === 0) { clock.enter(0); coverVideo(); } else publishInsert();
      return;
    }
    if (clock.gap) { parkVideo(); publishInsert(); return; }
    if (inside) {
      // The insert on screen was removed, or now lies over the scenes with the same picture showing.
      const laid = laidClips.find(clip => clip.id === inside.id), next = laid ? fromSequence(sequence, laid.frameIn + offset) : null;
      if (next) moveTo(next.frame, next.index, next.offset); else moveTo(live);
      return;
    }
    // A video inserted at the playhead starts under it; one that was already on screen keeps its picture.
    const at = toSequence(before.sequence, live), known = new Set(before.sequence.gaps.map(gap => gap.id));
    const index = sequence.gaps.findIndex(gap => !known.has(gap.id) && (gapFrame(sequence, gap) === live || before.clips.some(clip => clip.id === gap.id && clip.frameIn <= at && at < clip.frameOut)));
    if (index < 0) return;
    const covered = before.clips.find(clip => clip.id === sequence.gaps[index].id);
    clock.enter(index, covered && covered.frameIn <= at && at < covered.frameOut ? (at - covered.frameIn) / FPS : 0);
    coverVideo();
  }, [clock, coverVideo, insertOffset, laidClips, moveTo, parkVideo, playback, publishInsert, sequence, version.id]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing) return;
    let disposed = false, handle: number | null = null;
    const stopped = () => disposed || !playback.playingRequested;
    // App state follows timeupdate (~4/s); the playhead and timecode follow every presented frame without a React render.
    const tick = () => {
      handle = null;
      if (stopped()) return;
      samplePlayback();
      const gap = clock.gap, shown = gap ? gapFrame(clock.sequence, gap) : playback.frameAt(video.currentTime);
      const place = gap ? gap.start + insertOffset() : toSequence(clock.sequence, shown);
      if (playheadRef.current) playheadRef.current.style.left = `${place / shownFrames * 100}%`;
      playhead.paint(place, shown);
      timecodeRef.current?.show(shown, gap ? insertOffset() : null);
      schedule();
    };
    const schedule = () => {
      if (stopped()) return;
      handle = requestAnimationFrame(tick);
    };
    schedule();
    return () => {
      disposed = true;
      if (handle !== null) cancelAnimationFrame(handle);
    };
  }, [playing, version.id, version.mediaUrl, clock, insertOffset, playback, samplePlayback, sequence, shownFrames, playhead]);

  /** For the element that shows the version. */
  const videoEvents = {
    onLoadedMetadata: () => { const video = videoRef.current; if (video) { video.currentTime = frameSeconds(currentFrameRef.current); video.playbackRate = playbackRate; } },
    onLoadedData: () => setMediaReady(true), onCanPlay: () => setMediaReady(true),
    onTimeUpdate: () => samplePlayback(true), onSeeked: () => { playback.observeSeeked(); samplePlayback(true); },
    onPlay: () => { if (!playback.playingRequested) pauseVideo(); else setPlaying(true); },
    onPause: () => { const state = mediaState(); if (!state.paused || playback.playingRequested && (state.ended ? stepSequence() : clock.gap)) return; setPlaying(false); applyPlayback(playback.observePause(state)); },
    onEnded: () => { if (!mediaState().ended || clock.gap) return; setPlaying(false); samplePlayback(true); },
    onError: () => { pauseVideo(); setMediaReady(false); setMediaError(true); },
  };
  return {
    /** Attached by the viewer and the dock. */
    videoRef, stageRef, playheadRef, timecodeRef, videoEvents,
    clock, playing, mediaReady, mediaError, playError, playbackRate, muted, loopRange, insertHere, position,
    setMuted, setLoopRange, setPlayError,
    /** The version frame on screen right now, without a render. */
    currentFrameRef, readPosition, pauseAndReadFrame, pauseAndReadPosition,
    pauseVideo, togglePlayback, moveTo, seekFrame, seekPosition, changePlaybackRate, stepPlaybackRate, isRunning, stopAt, sampleInsert,
  };
}
export type Player = ReturnType<typeof usePlayer>;
