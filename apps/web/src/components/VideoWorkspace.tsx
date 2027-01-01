import { useCallback, useEffect, useImperativeHandle, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, Ref } from 'react';
import { Bookmark, ChevronDown, ChevronUp, Columns2, Hand, Maximize, Minimize, Minus, MessageSquarePlus, Pause, Pencil, Play, Plus, Repeat2, SkipBack, SkipForward, Volume2, VolumeX, X, Repeat1, ZoomIn, ZoomOut } from 'lucide-react';
import type { Asset, Attachment, Comment, DraftEdit, Drawing, ReviewMarker, SourceRange, Version } from '../../../../packages/core/types';
import { adjacentMarkerFrame, markerAt, markerLoopRange, placeMarkers } from '../../../../packages/core/review-markers.mjs';
import { createCommentProjector, mapFrameBetweenVersions } from '../../../../packages/core/comment-projection.mjs';
import type { TimelineMedia } from '../../../../packages/core/timeline-player.mjs';
import { isShownAt, type TimelineJoint } from '../../../../packages/core/live-version.mjs';
import { jointSide } from '../../../../packages/core/edit-timeline.mjs';
import { createRangePlaybackController } from '../../../../packages/core/range-playback.mjs';
import type { PlaybackCommand } from '../../../../packages/core/range-playback.mjs';
import { createTimelineRangeGesture, markTimelineRange } from '../../../../packages/core/timeline-range.mjs';
import { shortcutKey } from '../../../../packages/core/shortcut-key.mjs';
import { clipSequence, isInsert, layoutClipLanes, placeClip, resolveClips, type ClipChange, type ClipPatch, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import { anchorInSequence, boundaryFromSequence, endToSequence, fromSequence, gapFrame, insertPlace, toSequence } from '../../../../packages/core/clip-sequence.mjs';
import { createSequenceClock } from '../../../../packages/core/sequence-clock.mjs';
import { FOCUS_FRAMES, seekFrameAtPointer } from '../../../../packages/core/timeline-seek.mjs';
import { ALT, MOD } from '../platform';
import type { TimelineRangeGesture } from '../../../../packages/core/timeline-range.mjs';
import { OverlayEditor } from './OverlayEditor';
import { ImagePlacementOverlay } from './ImagePlacementOverlay';
import type { ImageOverlayPreview } from './ImagePlacementOverlay';
import { TimelineFilmstrip } from './TimelineFilmstrip';
import { PauseMarks, TimelineSound } from './TimelineSound';
import { VersionVideo } from './VersionVideo';
import { TimelineMarkers, TimelineReviewMarkers, TimelineSavedRanges, type FeedbackMarker } from './TimelineMarkers';
import { TimelineSelection } from './TimelineSelection';
import { TimelineDetails } from './TimelineDetails';
import { TimelineSeekSurface } from './TimelineSeekSurface';
import { ClipPlayer, type ClipStage } from './ClipPlayer';
import { ClipLanes, InsertBlocks } from './ClipLanes';
import { QuickMedia } from './QuickMedia';
import { useEffectCues } from './useEffectCues';
import { useQuickShortcut } from './useQuickShortcut';
import { ClipBar } from './ClipBar';
import { useClipShortcuts } from './useClipShortcuts';
import { EditLanes, JointMarks, type JointDraft } from './EditLanes';
import { EditInspector, EditTools, inspects } from './EditTools';
import { CaptionLayer } from './CaptionLayer';
import { useQuickEdit, type EditUndo } from './useQuickEdit';
import type { ClipWorkspace } from '../useTimelineClips';
import type { DraftWorkspace } from '../useDrafts';
import { versionName } from '../editLabels';
import { VerticalWorkspaceLayout } from './VerticalWorkspaceLayout';
import { usePreviewViewport } from './usePreviewViewport';
import { TimecodeSeek, type TimecodeSeekHandle } from './TimecodeSeek';
import { feedbackCategory } from '../../../../packages/core/feedback-category.mjs';
import { added, time as timecode } from '../format';
import { axisLabels, axisLeft, axisPercent, axisSpan, type TimelineAxis } from '../timelineAxis';
import { releasePress } from '../releasePress';
import './VideoWorkspace.css';
import './DirectingLayout.css';

const FPS = 30;
/** Just inside a frame: at exactly `frame / 30` rounding makes a browser show the picture before it. */
const frameSeconds = (frame: number) => frame / FPS + 0.001;
const EMPTY_ATTACHMENTS: Attachment[] = [];
const EMPTY_MARKERS: ReviewMarker[] = [];
const EMPTY_CLIPS: ResolvedClip[] = [];
/** Matches TimelineClips.css: one lane, its gap, and the settings row. More lanes than this scroll. */
const CLIP_LANE_HEIGHT = 26, CLIP_BAR_HEIGHT = 36, CLIP_VISIBLE_LANES = 4;
/** Matches EditLanes.css. */
const EDIT_LANE_HEIGHT = 22, EDIT_VISIBLE_LANES = 4;
/** Rows this high fit under the scenes without making the dock taller. */
const DOCK_ROOM = 26;
/**
 * The version's video starts unheard a little before an insert ends, so the scene behind it follows without a pause.
 * How long a start takes depends on the computer, so every handover measures it for the next one.
 */
const TYPICAL_RESUME_SECONDS = 0.05, MAX_RESUME_SECONDS = 0.3, RESUME_DRIFT_SECONDS = 0.15;
const SIMPLE_TIMELINE_KEY = 'interference.timeline-simple.v1';
const COMPACT_TIMELINE_KEY = 'interference.timeline-compact.v1';
const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
function readCompactTimeline() {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(COMPACT_TIMELINE_KEY) === 'true'; }
  catch { return false; }
}
function readSimpleTimeline() {
  try { return typeof window !== 'undefined' && window.localStorage.getItem(SIMPLE_TIMELINE_KEY) === 'true'; }
  catch { return false; }
}
type Range = { in: number; out: number };
type Drag = 'in' | 'out';
type TimelineDrag = { pointerId: number; target: HTMLElement; gesture: TimelineRangeGesture; toRange: (joined: Range) => Range };
type VideoRect = { left: number; top: number; width: number; height: number };

export interface VideoWorkspaceHandle {
  /** The version frame on screen; over an inserted video, the scene right behind it. */
  readFrame: () => number;
  isPlaying: () => boolean;
  pauseAndReadFrame: () => number;
  /** The same moment on the joined timeline, where clips are placed. */
  pauseAndReadPosition: () => number;
  /** Chooses an edit of the draft and brings its scene on screen. */
  openEdit: (key: string) => void;
}

export interface VideoWorkspaceProps {
  shorts?: boolean;
  version: Version;
  versions: Version[];
  asset: Asset;
  comments: Comment[];
  attachments?: Attachment[];
  selectedCommentId: string | null;
  selectedRangeIndex?: number;
  currentFrame: number;
  focusFrameToken?: number;
  playbackRef?: Ref<VideoWorkspaceHandle>;
  onFrameChange: (frame: number) => void;
  range: Range;
  rangeAvailable?: boolean;
  rangeActive?: boolean;
  onRangeClear?: () => void;
  onRangeStart?: () => void;
  canCompose?: boolean;
  composeLabel?: string;
  onRangeChange: (range: Range) => void;
  drawings: Drawing[];
  onDrawingsChange: (drawings: Drawing[]) => void;
  onCompose: () => void;
  compareVersion?: Version | null;
  /** Shows or hides the version to compare with; missing when there is none. */
  onToggleCompare?: () => void;
  onInsertDrawings?: () => void;
  onDrawingCreate?: (frame: number) => void;
  imageOverlay?: ImageOverlayPreview | null;
  annotationsReadOnly?: boolean;
  editingLocked?: boolean;
  editingLockLabel?: string;
  annotationFrame?: number;
  drawingHistoryKey?: string;
  onDrawingHistoryChange?: (available: boolean) => void;
  onSelectComment?: (comment: Comment, rangeIndex?: number, focusFrame?: number) => void;
  reviewMarkers?: ReviewMarker[];
  onToggleMarker?: (frame: number) => void;
  /** Returns false when the app cannot take the range, so the loop stays off. */
  onLoopMarkers?: (range: Range) => boolean;
  /** Music and video laid over the timeline, played live without rendering. */
  clips?: ClipWorkspace;
  /** Quick edits of the version on screen, played live without rendering. */
  drafts?: DraftWorkspace;
  /** Undo and redo of everything on the timeline: edits and clips. */
  history?: EditUndo;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function VideoWorkspace({ shorts = false, version, versions, asset, comments, attachments = EMPTY_ATTACHMENTS, reviewMarkers = EMPTY_MARKERS, onToggleMarker, onLoopMarkers, selectedCommentId, selectedRangeIndex = 0, currentFrame, focusFrameToken, playbackRef, onFrameChange, range, rangeAvailable = true, rangeActive = true, onRangeClear, onRangeStart, canCompose = true, composeLabel = '선택 구간에 피드백', onRangeChange, drawings, onDrawingsChange, onCompose, compareVersion, onToggleCompare, onInsertDrawings, onDrawingCreate, imageOverlay, annotationsReadOnly = false, editingLocked = false, editingLockLabel, annotationFrame, drawingHistoryKey, onDrawingHistoryChange, onSelectComment, clips, drafts, history }: VideoWorkspaceProps) {
  // Every edit makes a new version. What belongs to the draft as a whole stays mounted through it.
  const viewKey = version.draftId ?? version.id;
  const [compactTimeline, setCompactTimeline] = useState(readCompactTimeline);
  const [simpleTimeline, setSimpleTimeline] = useState(readSimpleTimeline);
  const [compactToolsOpen, setCompactToolsOpen] = useState(false);
  const timelineContentId = useId();
  const drawingToolsId = useId();
  const toolsToggleRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<TimelineMedia>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const timecodeRef = useRef<TimecodeSeekHandle>(null);
  const shortTimeRef = useRef<TimecodeSeekHandle>(null);
  const shortProgressRef = useRef<HTMLDivElement>(null);
  const compareRef = useRef<TimelineMedia>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<ClipStage>(null);
  const lastEmittedFrame = useRef<number | null>(null);
  const currentFrameRef = useRef(currentFrame);
  const pointerDragRef = useRef<TimelineDrag | null>(null);
  const rangeAnimationRef = useRef<number | null>(null);
  const rangeChangeRef = useRef(onRangeChange);
  rangeChangeRef.current = onRangeChange;
  const [playing, setPlaying] = useState(false);
  const [loopRange, setLoopRange] = useState(false);
  const [bypassId, setBypassId] = useState<string | null>(null);
  const [clipReview, setClipReview] = useState<{ id: string; returnTo: number; until: number } | null>(null);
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
  const cues = useEffectCues(playing, muted, version.id);
  const [fullscreen, setFullscreen] = useState(false);
  const split = shorts && !fullscreen;
  const [overlayToolbarHost, setOverlayToolbarHost] = useState<HTMLDivElement | null>(null);
  const [overlayToolsHost, setOverlayToolsHost] = useState<HTMLDivElement | null>(null);
  const [videoRect, setVideoRect] = useState<VideoRect>({ left: 0, top: 0, width: 0, height: 0 });
  const [mediaError, setMediaError] = useState(false);
  const [mediaAttempt, setMediaAttempt] = useState(0);
  const mediaRetries = useRef(0);
  const retryMedia = useCallback(() => {
    mediaRetries.current++;
    setMediaReady(false); setMediaError(false);
    setMediaAttempt(attempt => attempt + 1);
  }, []);
  useEffect(() => {
    // A short-lived "canplay" followed by another error is still the same
    // outage. Reset the retry budget only after the new element settles.
    const retries = mediaRetries.current;
    if (!mediaError) {
      if (!mediaReady || !retries) return;
      const stable = window.setTimeout(() => { mediaRetries.current = 0; }, 5000);
      return () => window.clearTimeout(stable);
    }
    const timer = retries < 3 ? window.setTimeout(retryMedia, 1500 * (retries + 1)) : undefined;
    window.addEventListener('online', retryMedia);
    return () => { window.clearTimeout(timer); window.removeEventListener('online', retryMedia); };
  }, [mediaError, mediaReady, retryMedia]);
  const [playError, setPlayError] = useState('');
  const durationFrames = Math.max(1, version.durationFrames);
  const frame = clamp(currentFrame, 0, durationFrames - 1);
  const safeIn = clamp(range.in, 0, durationFrames - 1);
  const safeOut = clamp(range.out, safeIn + 1, durationFrames);
  const hasActiveRange = rangeAvailable && rangeActive;
  useEffect(() => {
    if (!compactTimeline || !compactToolsOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.oe-style-popover')) return;
      if (event.target instanceof Node && !overlayToolbarHost?.contains(event.target) && !toolsToggleRef.current?.contains(event.target)) setCompactToolsOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (!(event.target instanceof Node) || (!overlayToolbarHost?.contains(event.target) && !toolsToggleRef.current?.contains(event.target))) return;
      event.preventDefault(); event.stopPropagation();
      setCompactToolsOpen(false); toolsToggleRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', dismiss);
    window.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', dismiss); window.removeEventListener('keydown', escape, true); };
  }, [compactTimeline, compactToolsOpen, overlayToolbarHost]);
  const project = useMemo(() => createCommentProjector(versions, version), [versions, version]);
  const visibleComments = useMemo(() => comments
    .map((comment, index) => ({ comment, index, projection: project(comment) }))
    .filter(item => item.projection.ranges.length > 0), [comments, project]);
  const markers = useMemo(() => visibleComments.flatMap(({ comment, index, projection }) => projection.ranges.map((mapped, rangeIndex) => ({
    key: `${comment.id}-${rangeIndex}`, comment, number: index + 1, frame: mapped.frameIn, frameOut: mapped.frameOut, rangeIndex, rangeCount: projection.ranges.length,
  }))), [visibleComments]);
  const selectedCategory = useMemo(() => feedbackCategory(markers.find(marker => marker.comment.id === selectedCommentId)?.comment), [markers, selectedCommentId]);
  const comparisonFrame = compareVersion ? mapFrameBetweenVersions(version, compareVersion, frame) : null;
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

  const pauseVideo = useCallback(() => {
    setClipReview(null);
    applyPlayback(playback.requestPause());
  }, [applyPlayback, playback]);
  const preview = usePreviewViewport(surfaceRef, videoRect, asset.id, pauseVideo);
  const toggleFullscreen = useCallback(async () => {
    if (fullscreen && !document.fullscreenElement) { setFullscreen(false); return; }
    try {
      if (document.fullscreenElement === workspaceRef.current) await document.exitFullscreen();
      else await workspaceRef.current?.requestFullscreen();
    } catch {
      // Embedded browsers can decline native fullscreen. Keep the same player
      // and use the space inside this window until Esc or the exit button.
      if (!document.fullscreenElement) setFullscreen(true);
    }
  }, [fullscreen]);
  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement === workspaceRef.current);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const composeFromViewer = useCallback(async () => {
    if (document.fullscreenElement === workspaceRef.current) {
      try { await document.exitFullscreen(); } catch { return; }
    } else setFullscreen(false);
    onCompose();
  }, [onCompose]);
  const changePlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, []);
  const stepPlaybackRate = useCallback((direction: number) => {
    const current = videoRef.current?.playbackRate ?? 1;
    const next = direction > 0 ? PLAYBACK_RATES.find(rate => rate > current) ?? 4 : PLAYBACK_RATES.filter(rate => rate < current).at(-1) ?? 0.25;
    changePlaybackRate(next);
  }, [changePlaybackRate]);

  const readFrame = useCallback(() => {
    const video = videoRef.current;
    if (clock.gap || !video || video.readyState < 1 || !Number.isFinite(video.currentTime)) return currentFrameRef.current;
    return playback.frameAt(video.currentTime);
  }, [clock, playback]);
  // React receives coarse timeupdate events. Hotkeys must use the same clock
  // as the moving playhead, especially for very short effects.
  const readPosition = useCallback(() => clock.gap
    ? clock.gap.start + insertOffset()
    : toSequence(clock.sequence, readFrame()), [clock, insertOffset, readFrame]);
  const pauseAndReadFrame = useCallback(() => {
    pauseVideo();
    const next = readFrame();
    publishFrame(next);
    return next;
  }, [pauseVideo, readFrame, publishFrame]);
  const pauseAndReadPosition = useCallback(() => { pauseAndReadFrame(); return readPosition(); }, [pauseAndReadFrame, readPosition]);

  useLayoutEffect(() => {
    applyPlayback(playback.configure({ versionId: asset.id, durationFrames, frameIn: safeIn, frameOut: safeOut, loop: loopRange && !clipReview, rangeAvailable: hasActiveRange, locked: editingLocked }));
    samplePlayback();
  }, [applyPlayback, playback, asset.id, durationFrames, safeIn, safeOut, loopRange, clipReview, hasActiveRange, editingLocked, samplePlayback]);

  useLayoutEffect(() => {
    // The steps of a draft and its original share one file, which is loaded already.
    mediaRetries.current = 0;
    setMediaReady((videoRef.current?.readyState ?? 0) >= 2);
    clock.seek(currentFrameRef.current); setInsertPoint(null);
    pauseVideo(); lastEmittedFrame.current = null;
    setMediaError(false); setPlayError('');
  }, [clock, version.id, version.mediaUrl, pauseVideo]);

  useLayoutEffect(() => {
    if (!hasActiveRange) setLoopRange(false);
    if (!hasActiveRange || annotationsReadOnly || editingLocked) cancelTimelineDrag();
  }, [hasActiveRange, annotationsReadOnly, editingLocked]);
  useLayoutEffect(() => { cancelTimelineDrag(); }, [version.id, durationFrames]);

  useLayoutEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline) return;
    let width = timeline.clientWidth;
    const observer = new ResizeObserver(entries => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      if (next !== width) { width = next; cancelTimelineDrag(); }
    });
    observer.observe(timeline);
    const cancel = () => cancelTimelineDrag();
    const scroll = (event: Event) => {
      if (event.target === window || event.target instanceof Node && event.target.contains(timeline)) cancel();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !pointerDragRef.current) return;
      event.preventDefault(); event.stopPropagation(); cancel();
    };
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      observer.disconnect(); cancel();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [version.id]);

  useEffect(() => () => { playAttempt.current++; playback.requestPause(); }, [playback]);

  const measureVideo = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const video = videoRef.current;
    const ratio = (video?.videoWidth || asset.width) / (video?.videoHeight || asset.height);
    const surfaceWidth = surface.clientWidth;
    const surfaceHeight = surface.clientHeight;
    const width = Math.min(surfaceWidth, surfaceHeight * ratio);
    const height = width / ratio;
    const left = (surfaceWidth - width) / 2;
    const top = (surfaceHeight - height) / 2;
    setVideoRect(previous => previous.left === left && previous.top === top && previous.width === width && previous.height === height
      ? previous : { left, top, width, height });
  }, [asset.width, asset.height]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const observer = new ResizeObserver(measureVideo);
    observer.observe(surface);
    measureVideo();
    return () => observer.disconnect();
  }, [measureVideo, compareVersion?.id]);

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

  useEffect(() => {
    const video = compareRef.current;
    if (video && video.readyState >= 1 && comparisonFrame !== null) video.currentTime = frameSeconds(comparisonFrame);
  }, [comparisonFrame, compareVersion?.id]);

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
  // Replay a transition in context without changing the IN/OUT selection or
  // creating a render job. A manual seek/pause takes control immediately.
  const listenToClip = useCallback((clip: ResolvedClip) => {
    if (!mediaReady || editingLocked) return;
    if (clipReview) { seekPosition(clipReview.returnTo); return; }
    const returnTo = readPosition(), lead = FPS / 2;
    const until = Math.min(clock.sequence.frames, clip.frameOut + lead, clip.frameIn + 5 * FPS);
    seekPosition(Math.max(0, clip.frameIn - lead));
    setClipReview({ id: clip.id, returnTo, until });
  }, [clipReview, clock, editingLocked, mediaReady, readPosition, seekPosition]);

  useLayoutEffect(() => {
    if (clipReview) togglePlayback();
    // Start once, after the controller has suspended any active range loop.
  }, [clipReview]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!clipReview) return;
    if (clips?.selectedId !== clipReview.id || editingLocked) { pauseVideo(); return; }
    if (!playing && !playback.playingRequested) seekPosition(clipReview.returnTo);
  }, [clipReview, clips?.selectedId, editingLocked, playing, playback, pauseVideo, seekPosition]);

  const markerActionsRef = useRef({ editingLocked, onSelectComment, seekFrame, seekPosition, onToggleMarker });
  markerActionsRef.current = { editingLocked, onSelectComment, seekFrame, seekPosition, onToggleMarker };
  const selectMarker = useCallback((marker: FeedbackMarker) => {
    const actions = markerActionsRef.current;
    if (actions.editingLocked) return;
    if (actions.onSelectComment) actions.onSelectComment(marker.comment, marker.rangeIndex);
    else actions.seekFrame(marker.frame);
  }, []);
  const seekMarkerFrame = useCallback((next: number) => markerActionsRef.current.seekFrame(next), []);
  const seekTimeline = useCallback((next: number) => markerActionsRef.current.seekPosition(next), []);
  const removeMarker = useCallback((markerFrame: number) => { if (!markerActionsRef.current.editingLocked) markerActionsRef.current.onToggleMarker?.(markerFrame); }, []);
  const { leaveHand } = preview;
  /** Drawings belong to scenes, so picking a tool over an inserted video goes to the scene it would be saved with. */
  const beginDrawing = useCallback(() => { leaveHand(); if (clock.gap) markerActionsRef.current.seekFrame(currentFrameRef.current); }, [clock, leaveHand]);
  const commentsById = useMemo(() => new Map(comments.map(comment => [comment.id, comment])), [comments]);
  const selectDetail = useCallback((commentId: string, rangeIndex?: number, focusFrame?: number) => {
    const actions = markerActionsRef.current;
    const comment = commentsById.get(commentId);
    if (actions.editingLocked || !comment || comment.deletedAt) return;
    if (actions.onSelectComment) actions.onSelectComment(comment, rangeIndex, focusFrame);
    else if (focusFrame !== undefined) actions.seekFrame(focusFrame);
  }, [commentsById]);

  const versionMarkers = useMemo(() => placeMarkers(reviewMarkers, versions, version), [reviewMarkers, versions, version]);
  const markerHere = Boolean(markerAt(versionMarkers, frame));
  const markerLoop = onLoopMarkers ? markerLoopRange(versionMarkers, frame, durationFrames) : null;
  const markerLoopActive = Boolean(markerLoop && loopRange && hasActiveRange && safeIn === markerLoop.in && safeOut === markerLoop.out);
  function toggleMarker() {
    if (editingLocked || !onToggleMarker) return;
    onToggleMarker(pauseAndReadFrame());
  }
  function seekMarker(direction: -1 | 1) {
    const next = adjacentMarkerFrame(versionMarkers, currentFrameRef.current, direction);
    if (next !== null) seekFrame(next);
  }
  function loopMarkers() {
    if (editingLocked || !onLoopMarkers) return;
    const next = markerLoopRange(versionMarkers, pauseAndReadFrame(), durationFrames);
    if (next && onLoopMarkers(next)) setLoopRange(true);
  }

  const clipSnapFrames = useMemo(() => versionMarkers.map(marker => marker.frame), [versionMarkers]);
  const [clipDraft, setClipDraft] = useState<({ id: string } & ClipChange) | null>(null);
  const [clipDrop, setClipDrop] = useState<{ position: number; insert: boolean } | null>(null);
  // A start frame only means something together with the version it was chosen on.
  const onThisVersion = useCallback((patch: ClipPatch): ClipPatch => patch.startFrame === undefined ? patch : { ...patch, versionId: version.id }, [version.id]);
  const laidClips = useMemo(() => clips?.items.length ? resolveClips(clipDraft && clips.items.some(clip => clip.id === clipDraft.id) ? placeClip(clips.items, clipDraft.id, onThisVersion(clipDraft.patch), clipDraft.beside) : clips.items, clips.media, versions, version) : EMPTY_CLIPS, [clips?.items, clips?.media, clipDraft, versions, version, onThisVersion]);
  const pendingClip = clips?.preview?.versionId === version.id ? clips.preview : null;
  const playingClips = useMemo(() => pendingClip ? [...laidClips, pendingClip.clip] : laidClips, [laidClips, pendingClip]);
  const draggedClipId = clipDraft && (clipDraft.patch.startFrame !== undefined || clipDraft.patch.durationFrames !== undefined) ? clipDraft.id : null;
  const gapKey = laidClips.filter(isInsert).map(clip => `${clip.id}:${clip.insertAt}:${clip.frameOut - clip.frameIn}`).join();
  const sequence = useMemo(() => clipSequence(durationFrames, laidClips), [durationFrames, gapKey]);
  // The scale waits while an insert is trimmed; otherwise its edge would run away from the pointer.
  const axisFrames = useRef(sequence.frames);
  if (!draggedClipId || !sequence.gaps.some(gap => gap.id === draggedClipId)) axisFrames.current = sequence.frames;
  const shownFrames = axisFrames.current;
  const [focusTime, setFocusTime] = useState(false);
  const canFocus = !compactTimeline && shownFrames > FOCUS_FRAMES;
  const focused = canFocus && focusTime;
  const axis = useMemo<TimelineAxis>(() => ({ sequence, frames: shownFrames }), [sequence, shownFrames]);
  const labels = useMemo(() => axisLabels(axis), [axis]);
  const insertHere = insertPoint ? sequence.gaps.find(gap => gap.id === insertPoint.id) ?? null : null;
  const position = insertHere && insertPoint ? insertHere.start + Math.min(insertPoint.offset, insertHere.length - 1) : toSequence(sequence, frame);
  /** Scene time, plus how far into an insert that is: inserted seconds never renumber the scenes feedback points at. */
  const positionLabel = useCallback((at: number) => { const { frame: scene, index, offset } = fromSequence(sequence, at); return index < 0 ? timecode(scene) : `${timecode(scene)} ${added(offset)}`; }, [sequence]);
  const boundaryLabel = useCallback((at: number) => at >= sequence.frames && sequence.gaps.at(-1)?.at !== durationFrames ? timecode(durationFrames) : positionLabel(at), [durationFrames, positionLabel, sequence]);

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
      const offset = gap ? insertOffset() : null;
      const joined = gap ? gap.start + (offset ?? 0) : toSequence(clock.sequence, shown);
      if (clipReview && joined >= clipReview.until) { seekPosition(clipReview.returnTo); return; }
      const progress = `${joined / shownFrames * 100}%`;
      if (playheadRef.current) playheadRef.current.style.left = progress;
      if (shortProgressRef.current) shortProgressRef.current.style.width = progress;
      timecodeRef.current?.show(shown, offset);
      shortTimeRef.current?.show(shown, offset);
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
  }, [playing, version.id, version.mediaUrl, clock, insertOffset, playback, samplePlayback, sequence, shownFrames, clipReview, seekPosition]);

  const laneClips = useMemo(() => laidClips.filter(clip => !isInsert(clip)), [laidClips]);
  const clipLayout = useMemo(() => draggedClipId ? null : layoutClipLanes(laneClips), [laneClips, draggedClipId]);
  // Keep the same row under the pointer throughout a drag.
  const frozenLanes = useRef<ReturnType<typeof layoutClipLanes>>([]);
  if (clipLayout) frozenLanes.current = clipLayout;
  const clipLanes = Math.min(CLIP_VISIBLE_LANES, frozenLanes.current.length);
  const clipRows = Boolean(clips && (clips.items.length || clips.uploading));
  const clipLanesHeight = clipLanes ? clipLanes * CLIP_LANE_HEIGHT + 2 : 0;
  useQuickShortcut(editingLocked || !mediaReady, key => {
    if (key === '9' && canFocus) { setFocusTime(value => !value); return true; }
    if (key !== 'p' || !clips?.selectedId) return false;
    const selected = laidClips.find(item => item.id === clips?.selectedId);
    if (!selected) return false;
    listenToClip(selected);
    return true;
  });
  const draftClip = useCallback((id: string, change: ClipChange | null) => setClipDraft(change ? { id, ...change } : null), []);
  const changeClip = (id: string, { patch, beside }: ClipChange) => { setClipDraft(null); clips?.onChange(id, onThisVersion(patch), beside); };
  const nudgeClip = (id: string, frames: number) => {
    const clip = laidClips.find(item => item.id === id);
    if (!clip) return;
    if (clip.insertAt !== undefined) { const startFrame = clamp(clip.insertAt + frames, 0, durationFrames); if (startFrame !== clip.insertAt) changeClip(id, { patch: { startFrame }, beside: null }); return; }
    const start = clamp(clip.frameIn + frames, 0, sequence.frames - 1);
    if (start !== clip.frameIn) changeClip(id, { patch: anchorInSequence(sequence, start), beside: null });
  };
  useClipShortcuts(clips, { disabled: editingLocked, readPosition, onNudge: nudgeClip });

  const editRange = useMemo<SourceRange | null>(() => hasActiveRange ? { frameIn: safeIn, frameOut: safeOut } : null, [hasActiveRange, safeIn, safeOut]);
  const inserts = useMemo(() => sequence.gaps.map(gap => gap.at), [sequence]);
  const quick = useQuickEdit({ drafts, history, version, asset, frame, range: editRange, commentId: annotationsReadOnly ? selectedCommentId : null, inserts, locked: editingLocked || mediaError, showsSound: Boolean(drafts) && !compactTimeline, readFrame: pauseAndReadFrame });
  const [editDraft, setEditDraft] = useState<{ id: string; span: SourceRange } | null>(null);
  const [jointDraft, setJointDraft] = useState<JointDraft | null>(null);
  /** A trimmed joint keeps its last picture on screen until the edit is in. */
  const trimming = useRef(false);
  const editLanesHeight = quick.lanes.length ? Math.min(EDIT_VISIBLE_LANES, quick.lanes.length) * EDIT_LANE_HEIGHT + 2 : 0;
  const lanesHeight = editLanesHeight + clipLanesHeight;
  // One thing is chosen at a time, so Delete never means two of them.
  const selectClip = useCallback((id: string | null) => { if (id) drafts?.onSelect(null); clips?.onSelect(id); }, [clips?.onSelect, drafts?.onSelect]);
  const editActions = { selectClip, quick, frame, durationFrames, seekFrame };
  const editActionsRef = useRef(editActions);
  editActionsRef.current = editActions;
  const selectEdit = useCallback((key: string) => { editActionsRef.current.selectClip(null); editActionsRef.current.quick.onSelect(key); }, []);
  /** An edit that is out of sight comes on screen, so its values can be seen changing. */
  const openEdit = useCallback((key: string) => {
    const { quick, seekFrame } = editActionsRef.current, edit = drafts?.edits.find(item => item.key === key), here = pauseAndReadFrame();
    selectEdit(key);
    if (!edit) return;
    if (edit.type === 'cut' || edit.type === 'trim') seekFrame(quick.joints.find(item => item.edit?.key === key)?.joint.at ?? edit.at);
    else if (edit.ranges.length && !isShownAt(edit.ranges, here)) seekFrame(edit.ranges[0].frameIn);
  }, [drafts?.edits, pauseAndReadFrame, selectEdit]);
  useImperativeHandle(playbackRef, () => ({ readFrame, isPlaying: isRunning, pauseAndReadFrame, pauseAndReadPosition, openEdit }), [readFrame, isRunning, pauseAndReadFrame, pauseAndReadPosition, openEdit]);
  const openJoint = useCallback((edit: DraftEdit, joint: TimelineJoint) => { editActionsRef.current.selectClip(null); editActionsRef.current.quick.onSelect(edit.key, joint); editActionsRef.current.seekFrame(joint.at); }, []);
  const trimJoint = useCallback<typeof quick.onTrim>(async (...change) => {
    trimming.current = true;
    const done = await editActionsRef.current.quick.onTrim(...change);
    trimming.current = false;
    if (!done) videoRef.current?.peek?.(null);
    return done;
  }, []);
  // While the side of a cut is pulled, the video shows the last or first picture that would stay.
  useEffect(() => {
    const moving = jointDraft && quick.joints.find(item => item.edit?.key === jointDraft.key && item.joint.at === jointDraft.at)?.joint;
    if (moving && jointDraft) videoRef.current?.peek?.(Math.max(0, jointSide(moving, jointDraft.edge, jointDraft.frames, version) - (jointDraft.edge === 'start' ? 1 : 0)));
    else if (!trimming.current) videoRef.current?.peek?.(null);
  }, [jointDraft]);
  useEffect(() => { setEditDraft(null); setJointDraft(null); }, [version.id]);
  const editPoints = useMemo(() => [frame, ...quick.parts, ...clipSnapFrames], [frame, quick.parts, clipSnapFrames]);
  const caption = quick.caption.open, captionShown = Boolean(caption && !playing && !insertHere && !compareVersion && (caption.id === null || isShownAt(caption.ranges, frame)));
  const picture = useMemo(() => ({ width: asset.width, height: asset.height }), [asset.width, asset.height]);
  /** A press on the video chooses the caption under it, or leaves the chosen edit; otherwise it plays and pauses. */
  const pressPicture = (point: { x: number; y: number }) => {
    const x = point.x * asset.width, y = point.y * asset.height;
    const under = playing || insertHere || !drafts || editingLocked ? undefined : version.graphics?.filter(item => isShownAt(item.ranges, frame) && x >= item.x && x < item.x + item.w && y >= item.y && y < item.y + item.h).at(-1);
    const edit = under && drafts?.edits.find(item => item.id === under.opId && item.type === 'subtitle');
    if (edit) selectEdit(edit.key);
    else if (inspects(quick)) quick.caption.onClose();
    else togglePlayback();
  };
  useEffect(() => { setClipDraft(null); setClipDrop(null); }, [version.id]);
  /**
   * Over the timeline a file lands where it is dropped; anywhere else in the workspace it lands at the playhead. A
   * video dropped on the filmstrip goes between the scenes, everything else is laid over them.
   */
  function dropPlace(event: ReactDragEvent<HTMLElement>) {
    const over = (selector: string) => event.target instanceof Element ? event.target.closest(selector) : null, bounds = over('.vi-timeline-seek-surface')?.getBoundingClientRect();
    const items = [...event.dataTransfer.items].filter(item => item.kind === 'file');
    // Some browsers name the file type only once it is dropped; the server decides in the end.
    const video = items.some(item => !item.type || item.type.startsWith('video/')), insert = video && Boolean(over('.vi-timeline'));
    return { position: Math.min(sequence.frames - 1, (bounds ? seekFrameAtPointer(event.clientX, bounds.left, bounds.width, shownFrames) : null) ?? readPosition()), insert };
  }
  const clipDropEvents = clips ? {
    onDragOver: (event: ReactDragEvent<HTMLElement>) => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; if (editingLocked || mediaError || clips.uploading) { event.dataTransfer.dropEffect = 'none'; return; } const next = dropPlace(event); setClipDrop(previous => previous?.position === next.position && previous.insert === next.insert ? previous : next); },
    onDragLeave: (event: ReactDragEvent<HTMLElement>) => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setClipDrop(null); },
    onDrop: (event: ReactDragEvent<HTMLElement>) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); setClipDrop(null);
      if (editingLocked || mediaError || clips.uploading) return;
      const { position: at, insert } = dropPlace(event);
      if (!playing && !insert) seekPosition(at);
      clips.onAddFiles([...event.dataTransfer.files], at, insert ? 'insert' : 'mix'); },
  } : {};
  const dropCut = clipDrop?.insert ? insertPlace(sequence, clipDrop.position) : null;
  const dropGap = dropCut?.beside ? sequence.gaps.find(gap => gap.id === dropCut.beside?.id) : undefined;
  const dropLine = !clipDrop ? null : !dropCut ? clipDrop.position : dropGap ? dropGap.start + (dropCut.beside?.side === 'after' ? dropGap.length : 0) : endToSequence(sequence, dropCut.startFrame);

  const markRange = useCallback((edge: 'in' | 'out') => {
    if (editingLocked || annotationsReadOnly) return;
    const here = pauseAndReadFrame();
    // Over an insert the scene in front of it is the last one before OUT.
    const next = markTimelineRange({ edge, frame: edge === 'out' && clock.gap ? Math.max(0, clock.gap.at - 1) : here, durationFrames, range: { in: safeIn, out: safeOut }, active: hasActiveRange });
    if (next) { drafts?.onSelect(null); onRangeChange(next); }
  }, [clock, drafts?.onSelect, editingLocked, annotationsReadOnly, pauseAndReadFrame, durationFrames, safeIn, safeOut, hasActiveRange, onRangeChange]);
  const keyboardActions = { readPosition, seekPosition, togglePlayback, markRange, onCompose: composeFromViewer, editingLocked, annotationsReadOnly: annotationsReadOnly || editingLocked, lastPosition: sequence.frames - 1, stepPlaybackRate, toggleFullscreen, fullscreen, previewZoom: preview.zoom, previewReset: preview.reset, toggleHand: preview.toggleHand, timecodeRef, toggleMarker, seekMarker };
  const keyboardActionsRef = useRef(keyboardActions);
  keyboardActionsRef.current = keyboardActions;

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const element = event.target as HTMLElement | null;
      // Text fields are excluded by target, so a Hangul input source (key 'ㅊ', or 'Process' with keyCode 229) still reaches the shortcuts.
      if (event.defaultPrevented || element?.closest('input, textarea, select, audio, video, [contenteditable], dialog, [role="dialog"]') || event.metaKey || event.ctrlKey || event.altKey) return;
      if (element?.closest('button, summary') && (event.code === 'Space' || event.key === 'Enter')) return;
      const key = shortcutKey(event);
      if (event.repeat && !['arrowleft', 'arrowright', '+', '=', '-', 'j', 'l'].includes(key)) return;
      const actions = keyboardActionsRef.current;
      if (actions.editingLocked) return;
      if (event.code === 'Space' || key === 'k') { event.preventDefault(); actions.togglePlayback(); }
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault(); actions.seekPosition(actions.readPosition() + (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? FPS : 1));
      } else if (key === 'j' || key === 'l') { event.preventDefault(); actions.seekPosition(actions.readPosition() + (key === 'j' ? -5 : 5) * FPS); }
      else if (key === 'home' || key === 'end') { event.preventDefault(); actions.seekPosition(key === 'home' ? 0 : actions.lastPosition); }
      else if (key === '[' || key === ']') { event.preventDefault(); actions.stepPlaybackRate(key === ']' ? 1 : -1); }
      else if (key === 'm') { event.preventDefault(); setMuted(value => !value); }
      else if (key === 'f') { event.preventDefault(); void actions.toggleFullscreen(); }
      else if (key === 'escape' && actions.fullscreen) { event.preventDefault(); void actions.toggleFullscreen(); }
      else if (key === 'g') { event.preventDefault(); actions.timecodeRef.current?.open(); }
      else if (key === '+' || key === '=' || key === '-') { event.preventDefault(); actions.previewZoom(key === '-' ? -1 : 1); }
      else if (key === '0') { event.preventDefault(); actions.previewReset(); }
      else if (key === 'h') { event.preventDefault(); actions.toggleHand(); }
      else if (key === 'b') { event.preventDefault(); actions.toggleMarker(); }
      else if (key === ',' || key === '.') { event.preventDefault(); actions.seekMarker(key === '.' ? 1 : -1); }
      else if (key === 'i' && !actions.annotationsReadOnly) {
        event.preventDefault(); actions.markRange('in');
      } else if (key === 'o' && !actions.annotationsReadOnly) {
        event.preventDefault(); actions.markRange('out');
      } else if (key === 'c') { event.preventDefault(); actions.onCompose(); }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  function dragTimeline(event: ReactPointerEvent<HTMLElement>, kind: Drag) {
    if (editingLocked || annotationsReadOnly || !hasActiveRange) { event.stopPropagation(); return; }
    if (event.button !== 0 || pointerDragRef.current) return;
    const width = timelineRef.current?.getBoundingClientRect().width;
    if (!width) return;
    event.preventDefault();
    event.stopPropagation();
    pauseVideo();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    // The handle moves over the joined timeline; the range it sets stays in version frames.
    const toRange = (joined: Range) => kind === 'in' ? { in: Math.min(boundaryFromSequence(sequence, joined.in), safeOut - 1), out: safeOut } : { in: safeIn, out: Math.max(boundaryFromSequence(sequence, joined.out), safeIn + 1) };
    pointerDragRef.current = { pointerId: event.pointerId, target: event.currentTarget, toRange,
      gesture: createTimelineRangeGesture({ edge: kind, range: { in: toSequence(sequence, safeIn), out: endToSequence(sequence, safeOut) }, startX: event.clientX, width, durationFrames: shownFrames }) };
  }

  function updateTimeline(event: ReactPointerEvent<HTMLElement>) {
    const active = pointerDragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (editingLocked || !hasActiveRange || annotationsReadOnly) { cancelTimelineDrag(); return; }
    // IN/OUT gestures belong to the handles, never the surrounding seek surface.
    event.stopPropagation();
    event.preventDefault();
    if (!(event.buttons & 1)) { cancelTimelineDrag(); return; }
    active.gesture.update(event.clientX);
    if (rangeAnimationRef.current !== null) return;
    rangeAnimationRef.current = requestAnimationFrame(() => {
      rangeAnimationRef.current = null;
      const drag = pointerDragRef.current, next = drag?.gesture.flush();
      if (drag && next) rangeChangeRef.current(drag.toRange(next));
    });
  }

  function endTimelineDrag(event: ReactPointerEvent<HTMLElement>) {
    if (pointerDragRef.current?.pointerId !== event.pointerId) return;
    cancelTimelineDrag();
  }

  function cancelTimelineDrag() {
    if (rangeAnimationRef.current !== null) cancelAnimationFrame(rangeAnimationRef.current);
    rangeAnimationRef.current = null;
    const active = pointerDragRef.current;
    pointerDragRef.current = null;
    if (active?.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId);
  }

  function finishTimelineDrag(event: ReactPointerEvent<HTMLElement>) {
    const active = pointerDragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (!editingLocked && hasActiveRange && !annotationsReadOnly) {
      active.gesture.update(event.clientX);
      const next = active.gesture.flush();
      if (next) rangeChangeRef.current(active.toRange(next));
    }
    cancelTimelineDrag();
  }

  function rangeKey(event: ReactKeyboardEvent<HTMLButtonElement>, kind: 'in' | 'out') {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || editingLocked || annotationsReadOnly || !hasActiveRange) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault(); event.stopPropagation();
    const delta = (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? FPS : 1);
    if (kind === 'in') onRangeChange({ in: clamp(safeIn + delta, 0, safeOut - 1), out: safeOut });
    else onRangeChange({ in: safeIn, out: clamp(safeOut + delta, safeIn + 1, durationFrames) });
  }

  function startRange() {
    if (editingLocked || annotationsReadOnly) return;
    const current = pauseAndReadFrame();
    drafts?.onSelect(null);
    if (onRangeStart) onRangeStart();
    else {
      const next = markTimelineRange({ edge: 'in', frame: current, durationFrames, range, active: false });
      if (next) onRangeChange(next);
    }
  }

  function clearRange() {
    if (editingLocked) return;
    cancelTimelineDrag(); setLoopRange(false); pauseVideo(); onRangeClear?.();
  }

  function toggleCompactTimeline() {
    cancelTimelineDrag();
    const next = !compactTimeline;
    setCompactTimeline(next); setCompactToolsOpen(false);
    try { window.localStorage.setItem(COMPACT_TIMELINE_KEY, String(next)); } catch { /* Layout still works without storage. */ }
  }

  function changeTimelineMode(mode: string) {
    cancelTimelineDrag(); setCompactToolsOpen(false);
    setCompactTimeline(mode === 'compact'); setSimpleTimeline(mode === 'simple');
    try {
      window.localStorage.setItem(COMPACT_TIMELINE_KEY, String(mode === 'compact'));
      window.localStorage.setItem(SIMPLE_TIMELINE_KEY, String(mode === 'simple'));
    } catch { /* Display mode remains available without storage. */ }
  }

  const overlayStyle: CSSProperties = { left: preview.rect.left, top: preview.rect.top, width: preview.rect.width, height: preview.rect.height };

  return (
    <section ref={workspaceRef} className="vi-workspace" data-expanded={fullscreen || undefined} data-split={split || undefined}
      data-timeline-compact={compactTimeline} data-timeline-simple={simpleTimeline && !compactTimeline} aria-label="영상과 시간별 피드백 작업 공간" {...clipDropEvents}>
      <VerticalWorkspaceLayout shorts={split} compact={compactTimeline} simple={simpleTimeline} extraHeight={Math.max(clipRows ? clipLanesHeight + CLIP_BAR_HEIGHT : 0, lanesHeight + (clipRows ? CLIP_BAR_HEIGHT : 0) - DOCK_ROOM)} viewer={<><div className={`vi-viewer${compareVersion ? ' vi-viewer-comparing' : ''}`}>
        <div className={`vi-video-surface${preview.hand && preview.rect.zoom > 1 ? ' vi-hand-mode' : ''}${preview.panning ? ' vi-panning' : ''}`} ref={surfaceRef} {...preview.events}>
          <VersionVideo key={mediaAttempt} playerRef={videoRef} version={version} asset={asset} frame={frame} style={overlayStyle} muted={muted} label={`${versionName(version)} 영상`} hiddenEditId={captionShown ? caption?.id ?? undefined : undefined}
            onLoadedMetadata={() => { const video = videoRef.current; if (video) { video.currentTime = frameSeconds(currentFrameRef.current); video.playbackRate = playbackRate; } measureVideo(); }}
            onLoadedData={() => setMediaReady(true)} onCanPlay={() => setMediaReady(true)}
            onTimeUpdate={() => samplePlayback(true)} onSeeked={() => { playback.observeSeeked(); samplePlayback(true); }}
            onPlay={() => { if (!playback.playingRequested) pauseVideo(); else setPlaying(true); }}
            onPause={() => { const state = mediaState(); if (!state.paused || playback.playingRequested && (state.ended ? stepSequence() : clock.gap)) return; setPlaying(false); applyPlayback(playback.observePause(state)); }}
            onEnded={() => { if (!mediaState().ended || clock.gap) return; setPlaying(false); samplePlayback(true); }}
            onError={() => { pauseVideo(); setMediaReady(false); setMediaError(true); }} onClick={pressPicture}/>
          {clips && playingClips.length ? <ClipPlayer key={`clips-${mediaAttempt}`} videoRef={videoRef} cues={cues} bypassId={bypassId} stageRef={stageRef} clock={clock} isRunning={isRunning} onInsertTime={sampleInsert} clips={playingClips} preview={pendingClip} media={clips.media} position={position} muted={muted} style={overlayStyle}/> : null}
          <OverlayEditor drawings={drawings} currentFrame={frame} fallbackFrame={annotationFrame} onFrameSelect={seekFrame} onChange={onDrawingsChange} viewport={preview.rect} enabled={!playing && !imageOverlay && !insertHere} disabledLabel={playing ? undefined : ''} blocked={Boolean(imageOverlay) || editingLocked} blockedLabel={imageOverlay ? '이미지 배치 중' : editingLockLabel ?? '피드백 저장·녹음·첨부 중'} readOnly={annotationsReadOnly} onToolSelect={beginDrawing} onPause={pauseVideo} onBackgroundClick={pressPicture} toolbarHost={overlayToolbarHost} toolsHost={compactTimeline ? null : overlayToolsHost} resetKey={drawingHistoryKey ?? `${version.id}:draft`} onHistoryChange={onDrawingHistoryChange} onInsertDrawings={onInsertDrawings} onCreate={onDrawingCreate} />
          {caption && captionShown ? <CaptionLayer caption={caption} editor={quick.caption} picture={picture} style={overlayStyle} disabled={quick.disabled} onPress={quick.onEditCaption}/> : null}
          {imageOverlay && !insertHere ? <div className="vi-image-placement-layer" style={overlayStyle}><ImagePlacementOverlay key={imageOverlay.id} preview={imageOverlay} onEditStart={pauseVideo} /></div> : null}
          {compareVersion ? <span className="vi-viewer-label">{versionName(version)} · 지금 보는 버전</span> : null}
          {clipDrop !== null ? <div className="vi-clip-drop" role="status"><strong>{dropCut ? `${timecode(dropCut.startFrame)}에 끼워 넣기` : `${positionLabel(clipDrop.position)}에 얹기`}</strong><span>{dropCut ? '뒤 장면이 그만큼 밀려납니다. 아래 줄에 놓으면 덮어 얹습니다.' : '음악·영상 파일을 놓으면 렌더 없이 바로 재생됩니다. 영상을 장면 줄에 놓으면 사이에 끼워집니다.'}</span></div> : null}
          {mediaError ? <div className="vi-media-error" role="alert">영상을 불러오지 못했습니다.<span>영상 파일과 로컬 서버 연결을 확인하세요.</span>
            <button type="button" className="secondary" onClick={retryMedia}>이 위치에서 다시 연결</button></div> : null}
        </div>
        {compareVersion ? <div className="vi-compare-surface">
          <VersionVideo playerRef={compareRef} version={compareVersion} asset={asset} frame={comparisonFrame ?? undefined} muted label={`비교 버전 ${versionName(compareVersion)}`} style={{ '--vi-aspect': `${asset.width} / ${asset.height}`, '--vi-ratio': asset.width / asset.height } as CSSProperties}
            onLoadedMetadata={() => { if (compareRef.current && comparisonFrame !== null) compareRef.current.currentTime = frameSeconds(comparisonFrame); }} />
          <span className="vi-viewer-label">{versionName(compareVersion)} · 비교</span>
          {comparisonFrame === null ? <div className="vi-compare-gap">이 원본 구간은 비교 버전에 없습니다.</div> : null}
          <span className="vi-compare-note">원본 위치에 대응하는 프레임 참조</span>
        </div> : null}
        <div className="vi-view-tools" role="group" aria-label="영상 보기 도구" onPointerDown={event => event.stopPropagation()} onClick={releasePress}>
          <button className="vi-view-button" disabled={preview.rect.zoom <= 1} onClick={() => preview.zoom(-1)} aria-label="영상 축소" title="축소 (-)"><Minus size={16}/></button>
          <button className="vi-view-fit" onClick={preview.reset} aria-label="영상 화면에 맞추기" title="화면 맞춤 (0) · 보기 확대는 출력에 적용되지 않습니다">{preview.rect.zoom === 1 ? '맞춤' : `${Math.round(preview.rect.zoom * 100)}%`}</button>
          <button className="vi-view-button" disabled={preview.rect.zoom >= 4} onClick={() => preview.zoom(1)} aria-label="영상 확대" title={`확대 (+) · ${MOD} + 휠`}><Plus size={16}/></button>
          <button className="vi-view-button" onClick={() => setMuted(value => !value)} aria-pressed={muted} aria-label={muted ? '영상 소리 켜기' : '영상 음소거'} title="보기용 음소거 (M)">{muted ? <VolumeX size={16}/> : <Volume2 size={16}/>}</button>
          {onToggleCompare ? <button className="vi-view-button" onClick={onToggleCompare} aria-pressed={Boolean(compareVersion)} aria-label="편집 전후 비교" title="편집 전과 나란히 보기"><Columns2 size={16}/></button> : null}
          <button className="vi-view-button" onClick={() => void toggleFullscreen()} aria-label={fullscreen ? '전체 화면 종료' : '영상 전체 화면'} title="전체 화면 (F) · Esc 종료">{fullscreen ? <Minimize size={16}/> : <Maximize size={16}/>}</button>
        </div>
      </div>
      {split ? <div className="vi-short-transport" role="group" aria-label="영상 아래 재생 도구" onClick={releasePress}>
        <button type="button" className="vi-play-button" disabled={editingLocked || mediaError || !mediaReady}
          onClick={togglePlayback} aria-label={playing ? '영상 아래에서 일시 정지' : '영상 아래에서 재생'} title="재생 / 일시 정지 (Space)">
          {playing ? <Pause size={17} fill="currentColor"/> : <Play size={17} fill="currentColor"/>}
        </button>
        <TimelineSeekSurface compact durationFrames={shownFrames} frame={position} disabled={editingLocked || mediaError}
          labels={[]} label={positionLabel} onSeek={seekTimeline} seekLabel="영상 아래 재생 위치">
          <div className="vi-short-track" aria-hidden="true"><div ref={shortProgressRef} style={{ width: axisPercent(axis, position) }}/></div>
        </TimelineSeekSurface>
        <TimecodeSeek key={viewKey} frame={frame} offset={insertHere ? position - insertHere.start : null} durationFrames={durationFrames}
          addedFrames={sequence.frames - durationFrames} locked={editingLocked || mediaError} onReadFrame={pauseAndReadFrame} onSeek={seekFrame} controlRef={shortTimeRef}/>
      </div> : null}</>}>
      <div className="vi-directing-dock" data-compact={compactTimeline}>
      <div className="vi-review-toolbar" role="group" aria-label="영상 재생과 피드백 도구">
      <div className="vi-player-controls" onClick={releasePress}>
        <div className="vi-transport">
          <button className="vi-play-button" disabled={editingLocked || mediaError || !mediaReady} onClick={togglePlayback} aria-label={playing ? '일시 정지' : '영상 재생'} title={mediaReady ? '재생 / 일시 정지 (Space)' : '영상을 불러오는 중'}>{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</button>
          <button className="vi-icon-button" disabled={editingLocked || mediaError} onClick={() => seekPosition(position - 1)} aria-label="이전 프레임" title="이전 프레임 (←)"><SkipBack size={18} fill="currentColor" /></button>
          <button className="vi-icon-button" disabled={editingLocked || mediaError} onClick={() => seekPosition(position + 1)} aria-label="다음 프레임" title="다음 프레임 (→)"><SkipForward size={18} fill="currentColor" /></button>
          <TimecodeSeek key={viewKey} frame={frame} offset={insertHere ? position - insertHere.start : null} durationFrames={durationFrames} addedFrames={sequence.frames - durationFrames} locked={editingLocked || mediaError} onReadFrame={pauseAndReadFrame} onSeek={seekFrame} controlRef={timecodeRef}/>
        </div>
        <div className="vi-player-tools">
          {hasActiveRange ? <button className={`vi-loop-button${loopRange && hasActiveRange ? ' active' : ''}`} disabled={!hasActiveRange || editingLocked || mediaError} aria-pressed={loopRange && hasActiveRange} onClick={() => setLoopRange(enabled => !enabled)} title={hasActiveRange ? '보기용 IN–OUT 반복. 재생 버튼을 누르면 구간 밖에서는 IN부터 시작하며, 멈춘 상태에서는 자동 재생하지 않습니다.' : '구간을 지정하면 반복 재생할 수 있습니다.'}><Repeat2 size={15} /><span className="vi-tool-label">구간 반복</span></button> : null}
          {onToggleMarker ? <button className={`vi-loop-button vi-marker-button${markerHere ? ' active' : ''}`} disabled={editingLocked || mediaError} aria-pressed={markerHere} onClick={toggleMarker} title={`검수 마커 ${versionMarkers.length}개 · 찍기 / 지우기 (B) · 이전 / 다음 마커 ( , / . )`}><Bookmark size={15} fill={markerHere ? 'currentColor' : 'none'} /><span className="vi-tool-label">{markerHere ? '마커 지우기' : '마커'}</span>{versionMarkers.length ? <small className="vi-marker-count">{versionMarkers.length}</small> : null}</button> : null}
          {markerLoop ? <button className={`vi-loop-button${markerLoopActive ? ' active' : ''}`} disabled={editingLocked || mediaError} aria-pressed={markerLoopActive} onClick={loopMarkers} title={`${timecode(markerLoop.in)}–${timecode(markerLoop.out)} 보기용 반복 · 다음 마커가 없으면 영상 끝까지. 선택 구간도 이 범위로 바뀝니다.`}><Repeat1 size={15} /><span className="vi-tool-label">다음 마커까지 반복</span></button> : null}
          {clips && <QuickMedia key={version.id} clips={clips} cues={cues} playbackRate={playbackRate} disabled={editingLocked || mediaError || !mediaReady} playing={playing} muted={muted}
            readPosition={readPosition} pauseAndReadPosition={pauseAndReadPosition} seek={seekPosition} label={positionLabel(position)}
            range={hasActiveRange && !annotationsReadOnly ? {
              start: toSequence(sequence, safeIn), frames: endToSequence(sequence, safeOut) - toSequence(sequence, safeIn),
              label: `${timecode(safeIn)}–${timecode(safeOut)}`,
            } : null}
            onChoose={() => drafts?.onSelect(null)}/>}
          {canFocus && <button type="button" className="vi-dock-icon vi-focus-time" disabled={editingLocked || !mediaReady}
            aria-label="시간축 5초 확대" aria-pressed={focused} aria-keyshortcuts="Alt+9" onClick={() => setFocusTime(value => !value)}
            title={`${focused ? '시간축 전체 보기' : '재생 위치 주변 5초 확대'} · ${ALT}+9`}>
            {focused ? <ZoomOut size={15}/> : <ZoomIn size={15}/>}<span>{focused ? '전체' : '5초'}</span>
          </button>}
          <label className="vi-playback-speed"><span>보기</span><select aria-label="보기 배속 — 출력 영상에는 적용되지 않음" title="미리보기 재생 배속 ([ / ]). 출력 영상에는 적용되지 않습니다." value={playbackRate} onChange={event => changePlaybackRate(Number(event.target.value))}>{PLAYBACK_RATES.map(rate => <option key={rate} value={rate}>{rate}×</option>)}</select></label>
          {!compactTimeline ? <button className="vi-dock-icon vi-pan-tool" disabled={preview.rect.zoom <= 1} aria-pressed={preview.hand && preview.rect.zoom > 1} onClick={preview.toggleHand} aria-label="확대한 영상 이동" title="이동 도구 (H) · 마우스 가운데 버튼으로도 이동"><Hand size={16}/></button> : null}
        </div>
      </div>
      <div className="vi-drawing-tools" ref={setOverlayToolsHost} hidden={compactTimeline || annotationsReadOnly}/>
      <div className="vi-directing-actions">
        <select className="vi-rail-mode" aria-label="타임 레일 표시" title="타임 레일 표시 방식" value={compactTimeline ? 'compact' : simpleTimeline ? 'simple' : 'detail'} onChange={event => changeTimelineMode(event.target.value)}>
          <option value="detail">상세</option><option value="simple">간단</option><option value="compact">한 줄</option>
        </select>
        {compactTimeline ? <>
          <button className="vi-dock-icon vi-pan-tool" disabled={preview.rect.zoom <= 1} aria-pressed={preview.hand && preview.rect.zoom > 1} onClick={preview.toggleHand} aria-label="확대한 영상 이동" title="이동 도구 (H)"><Hand size={16}/></button>
          {(hasActiveRange || annotationsReadOnly) && onRangeClear ? <button type="button" className="vi-dock-icon" disabled={editingLocked} aria-label={annotationsReadOnly ? '댓글 선택 해제' : '구간 해제'} title={annotationsReadOnly ? '댓글 선택 해제' : '구간 해제'} onClick={clearRange}><X size={15}/></button> : null}
          <button ref={toolsToggleRef} type="button" className="vi-dock-icon" aria-label="그림 도구" aria-expanded={compactToolsOpen} aria-controls={drawingToolsId} title="그림·도형 도구 열기" onClick={() => setCompactToolsOpen(value => !value)}><Pencil size={15}/></button>
          <button type="button" className="vi-dock-icon" disabled={editingLocked || !canCompose} aria-label={composeLabel} title={`${composeLabel} (C)`} onClick={() => void composeFromViewer()}><MessageSquarePlus size={16}/></button>
        </> : null}
        <button type="button" className="vi-timeline-toggle" aria-label={compactTimeline ? '타임라인 펼치기' : '타임라인 최소화 · 영상 집중'} aria-expanded={!compactTimeline} aria-controls={timelineContentId} title={compactTimeline ? '타임라인 펼치기 · 이전 높이로 복원' : '타임라인을 한 줄로 접고 영상 크게 보기'} onClick={toggleCompactTimeline}>
          {compactTimeline ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}{!compactTimeline ? <span>최소화</span> : null}
        </button>
      </div>
      </div>
      {!compactTimeline && loopRange && hasActiveRange ? <p className="vi-loop-hint">보기용 반복 · {timecode(safeIn)}–{timecode(safeOut)} · 구간 밖에서 재생하면 IN부터 시작</p> : null}
      <div id={drawingToolsId} className="vi-overlay-controls" ref={setOverlayToolbarHost} hidden={compactTimeline && !compactToolsOpen}/>
      {playError ? <p className="vi-inline-error" role="alert">{playError}</p> : null}

      <div className="vi-timeline-area" style={lanesHeight && !compactTimeline ? { '--vi-lanes': `${lanesHeight}px`, '--vi-clip-lanes': `${clipLanesHeight}px`, '--vi-edit-lanes': `${editLanesHeight}px` } as CSSProperties : undefined}>
        <TimelineSeekSurface compact={compactTimeline} focused={focused} durationFrames={shownFrames} frame={position} disabled={editingLocked} labels={labels} label={positionLabel} onSeek={seekTimeline}>
        <TimelineMarkers key={viewKey} markers={markers} axis={axis} selectedId={selectedCommentId} disabled={editingLocked} onSelect={selectMarker}/>
        <div className="vi-timeline" ref={timelineRef} data-feedback-category={selectedCategory}>
          <TimelineFilmstrip version={version} asset={asset} axis={axis} enabled={!compactTimeline && !simpleTimeline && !focused} />
          {quick.levels && !compactTimeline ? <TimelineSound version={version} levels={quick.levels} axis={axis} quiet={quick.pauses.open ? quick.pauses.quiet : null}/> : null}
          <TimelineSavedRanges markers={markers} axis={axis} activeKey={hasActiveRange && annotationsReadOnly && selectedCommentId ? `${selectedCommentId}-${selectedRangeIndex}` : null}/>
          {hasActiveRange ? <div className="vi-range-selection" data-readonly={annotationsReadOnly} style={axisSpan(axis, safeIn, safeOut)} /> : null}
          {clips && sequence.gaps.length ? <InsertBlocks clips={laidClips} media={clips.media} selectedId={clips.selectedId} draggingId={draggedClipId} axis={axis} position={position} snapFrames={clipSnapFrames} disabled={editingLocked} onSelect={selectClip} onDraft={draftClip} onChange={changeClip} onSeek={seekPosition}/> : null}
          {quick.joints.length ? <JointMarks joints={quick.joints} parts={quick.parts} version={version} axis={axis} selectedKey={quick.selected?.key ?? null} place={quick.place} draft={jointDraft} disabled={quick.disabled} onSelect={openJoint} onDraft={setJointDraft} onTrim={trimJoint}/> : null}
          {quick.pauses.open && quick.pauses.found.length && !compactTimeline ? <PauseMarks pauses={quick.pauses} axis={axis} disabled={quick.disabled}/> : null}
          {dropLine !== null ? <span className="vi-clip-drop-line" data-insert={Boolean(dropCut)} aria-hidden="true" style={{ left: axisPercent(axis, dropLine) }}/> : null}
          <TimelineReviewMarkers markers={versionMarkers} axis={axis} activeFrame={markerHere ? frame : null} disabled={editingLocked} onSeek={seekMarkerFrame} onRemove={removeMarker}/>
          <div ref={playheadRef} className="vi-playhead" style={{ left: axisPercent(axis, position) }}><span /></div>
          {hasActiveRange && annotationsReadOnly ? <><span className="vi-range-boundary vi-range-in" aria-hidden="true" style={{ left: axisLeft(axis, safeIn) }}/><span className="vi-range-boundary vi-range-out" aria-hidden="true" style={{ left: axisPercent(axis, endToSequence(sequence, safeOut)) }}/></> : hasActiveRange ? <><button disabled={editingLocked} className="vi-range-handle vi-range-in" style={{ left: axisLeft(axis, safeIn) }} role="slider" aria-label="구간 시작 IN" aria-valuemin={0} aria-valuemax={safeOut - 1} aria-valuenow={safeIn} aria-valuetext={`${timecode(safeIn)}, ${safeIn} 프레임`} title="IN · 드래그 또는 방향키로 조절"
            onPointerDown={(event) => dragTimeline(event, 'in')} onPointerMove={updateTimeline} onPointerUp={finishTimelineDrag} onPointerCancel={endTimelineDrag} onLostPointerCapture={endTimelineDrag} onKeyDown={(event) => rangeKey(event, 'in')} />
          <button disabled={editingLocked} className="vi-range-handle vi-range-out" style={{ left: axisPercent(axis, endToSequence(sequence, safeOut)) }} role="slider" aria-label="구간 끝 OUT" aria-valuemin={safeIn + 1} aria-valuemax={durationFrames} aria-valuenow={safeOut} aria-valuetext={`${timecode(safeOut)}, ${safeOut} 프레임`} title="OUT · 드래그 또는 방향키로 조절"
            onPointerDown={(event) => dragTimeline(event, 'out')} onPointerMove={updateTimeline} onPointerUp={finishTimelineDrag} onPointerCancel={endTimelineDrag} onLostPointerCapture={endTimelineDrag} onKeyDown={(event) => rangeKey(event, 'out')} /> </> : null}
        </div>
        {quick.lanes.length && !compactTimeline ? <EditLanes lanes={quick.lanes} axis={axis} selectedKey={quick.selected?.key ?? null} draft={editDraft} points={editPoints} durationFrames={durationFrames} disabled={quick.disabled} onSelect={selectEdit} onOpen={openEdit} onDraft={setEditDraft} onMove={quick.onMove}/> : null}
        {clips && laneClips.length && !compactTimeline ? <ClipLanes label={boundaryLabel} lanes={frozenLanes.current} onReview={listenToClip} clips={laidClips} media={clips.media} selectedId={clips.selectedId} draggingId={draggedClipId} axis={axis} position={position} snapFrames={clipSnapFrames} disabled={editingLocked} onSelect={selectClip} onDraft={draftClip} onChange={changeClip}/> : null}
        </TimelineSeekSurface>
        <div id={timelineContentId} hidden={compactTimeline}>
        {clips && clipRows ? <ClipBar clips={clips} onCompare={setBypassId} reviewing={Boolean(clipReview)} onReview={listenToClip} resolved={laidClips} position={position} frameAspect={asset.width / asset.height} disabled={editingLocked} onDraft={draftClip} onCommitDraft={() => { if (clipDraft) changeClip(clipDraft.id, clipDraft); }}/> : null}
        <div className="vi-selection-row" onClick={releasePress}><TimelineSelection key={selectedCommentId ?? 'draft'} frame={frame} frameIn={safeIn} frameOut={safeOut} durationFrames={durationFrames} active={hasActiveRange} available={rangeAvailable} readOnly={annotationsReadOnly} locked={editingLocked} mediaError={mediaError} onChange={onRangeChange} onMark={markRange} onStart={startRange} onClear={onRangeClear ? clearRange : undefined} note={insertHere ? `끼워 넣은 영상 위 · 피드백은 ${timecode(frame)} 장면에 남습니다.` : undefined}
          tools={drafts ? <EditTools quick={quick}/> : null} inspector={drafts && inspects(quick) ? <EditInspector quick={quick}/> : null}
          trailing={<button type="button" className="vi-compose-button" disabled={editingLocked || !canCompose} onClick={() => void composeFromViewer()} title={`${composeLabel} (C)`} aria-keyshortcuts="C"><Plus size={15} aria-hidden="true"/><span>{composeLabel}</span><kbd aria-hidden="true">C</kbd></button>}/></div>
        {!compactTimeline && !simpleTimeline ? <TimelineDetails comments={comments} versions={versions} version={version} axis={axis} attachments={attachments} selectedId={selectedCommentId} selectedRangeIndex={selectedRangeIndex} disabled={editingLocked} onSelect={selectDetail}/> : null}
        </div>
      </div>

      <div className="vi-shortcut-note"><span><kbd>Space</kbd> 재생</span><span><kbd>←</kbd><kbd>→</kbd> 프레임</span><span><kbd>I</kbd><kbd>O</kbd> 구간</span><span><kbd>C</kbd> 피드백</span><span><kbd>B</kbd> 마커</span><span className="vi-frame-precision">30 fps 기준 · OUT 제외</span></div>
      </div>
      </VerticalWorkspaceLayout>
    </section>
  );
}
