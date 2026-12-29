import { useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useActions } from '../actions/registry';
import { playerActions } from '../actions/playerActions';
import { time as timecode } from '../format';
import { PlayerToolbar } from '../player/PlayerToolbar';
import { usePicture } from '../player/usePicture';
import { usePlayer } from '../player/usePlayer';
import { Viewer } from '../player/Viewer';
import { TimelineDock } from '../timeline/TimelineDock';
import { useEditing } from '../timeline/useEditing';
import { useFileDrop } from '../timeline/useFileDrop';
import { CLIP_BAR_HEIGHT, useJoinedTimeline } from '../timeline/useJoinedTimeline';
import { useRangeHandles } from '../timeline/useRangeHandles';
import { useReviewMarks } from '../timeline/useReviewMarks';
import { useTimelineMode, type TimelineMode } from '../timeline/useTimelineMode';
import { withDefaults, type VideoWorkspaceProps } from '../workspace/input';
import { createPlayhead } from '../workspace/playhead';
import type { WorkspaceView } from '../workspace/view';
import { useClipShortcuts } from './useClipShortcuts';
import { useShallowStable, useStableHandlers } from './useStable';
import { VerticalWorkspaceLayout } from './VerticalWorkspaceLayout';
import './VideoWorkspace.css';
import './DirectingLayout.css';

export type { VideoWorkspaceHandle, VideoWorkspaceProps } from '../workspace/input';
/** Rows this high fit under the scenes without making the dock taller. */
const DOCK_ROOM = 26;

/** The frame on screen lives here: what the app asked for last, or wherever playback and seeking went since. */
function useFrame({ currentFrame, askedId = 0, onFrameChange }: VideoWorkspaceProps) {
  const [at, setAt] = useState({ frame: currentFrame, asked: currentFrame, id: askedId });
  let shown = at;
  if (at.asked !== currentFrame || at.id !== askedId) { shown = { frame: currentFrame, asked: currentFrame, id: askedId }; setAt(shown); }
  const report = useRef(onFrameChange);
  report.current = onFrameChange;
  const follow = useCallback((frame: number) => { setAt(last => last.frame === frame ? last : { ...last, frame }); report.current(frame); }, []);
  return { currentFrame: shown.frame, onFrameChange: follow };
}

/** Puts the player, the picture and the timeline together. What each of them does lives in player/ and timeline/. */
export function VideoWorkspace(props: VideoWorkspaceProps) {
  const workspace = withDefaults({ ...props, ...useFrame(props) }), { version, versions, asset, durationFrames, frame, safeIn, safeOut, hasActiveRange, editingLocked, annotationsReadOnly, clips, drafts, playbackRef, onCompose } = workspace;
  const mode = useTimelineMode(), [compactToolsOpen, setCompactToolsOpen] = useState(false);
  const timelineContentId = useId(), drawingToolsId = useId();
  const workspaceRef = useRef<HTMLElement>(null), toolsToggleRef = useRef<HTMLButtonElement>(null);
  const [overlayToolbarHost, setOverlayToolbarHost] = useState<HTMLDivElement | null>(null), [overlayToolsHost, setOverlayToolsHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!mode.compact || !compactToolsOpen) return;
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
  }, [mode.compact, compactToolsOpen, overlayToolbarHost]);
  const [ownPlayhead] = useState(() => createPlayhead({ frame, position: frame, insertId: null, playing: false })), playhead = props.playhead ?? ownPlayhead;
  const timeline = useJoinedTimeline({ clips, versions, version, durationFrames }), { sequence, laidClips, axis, shownFrames } = timeline;
  const player = usePlayer({ ...workspace, laidClips, sequence, shownFrames, playhead });
  const { playing, loopRange, playError, clock, readPosition, seekPosition, seekFrame, pauseVideo, pauseAndReadFrame, pauseAndReadPosition, togglePlayback, currentFrameRef } = player;
  const picture = usePicture(workspace, player, workspaceRef), { preview, toggleFullscreen } = picture;
  const range = useRangeHandles(workspace, timeline, player);
  const marks = useReviewMarks(workspace, player);
  const editing = useEditing(workspace, timeline, marks.snapFrames, mode.compact, player), { selectClip, selectEdit, openEdit } = editing;
  const drop = useFileDrop(clips, version.id, timeline, player);
  useImperativeHandle(playbackRef, () => ({ pauseAndReadFrame, pauseAndReadPosition, openEdit }), [pauseAndReadFrame, pauseAndReadPosition, openEdit]);
  const composeFromViewer = useCallback(async () => {
    if (document.fullscreenElement === workspaceRef.current) {
      try { await document.exitFullscreen(); } catch { return; }
    }
    onCompose();
  }, [onCompose]);
  const { leaveHand } = preview;
  /** Drawings belong to scenes, so picking a tool over an inserted video goes to the scene it would be saved with. */
  const beginDrawing = useCallback(() => { leaveHand(); if (clock.gap) seekFrame(currentFrameRef.current); }, [clock, leaveHand, seekFrame, currentFrameRef]);
  const changeMode = (next: string) => { range.cancelDrag(); setCompactToolsOpen(false); mode.change(next as TimelineMode); };
  const toggleCompact = () => { range.cancelDrag(); setCompactToolsOpen(false); mode.toggleCompact(); };

  useClipShortcuts(clips, { disabled: editingLocked, readPosition, onNudge: timeline.nudgeClip });
  useActions('player', playerActions({ locked: editingLocked, readOnly: annotationsReadOnly, lastPosition: sequence.frames - 1, readPosition, seekPosition, togglePlayback, stepPlaybackRate: player.stepPlaybackRate, toggleMuted: () => player.setMuted(value => !value),
    openTimecode: () => player.timecodeRef.current?.open(), isFullscreen: () => document.fullscreenElement !== null && document.fullscreenElement === workspaceRef.current, toggleFullscreen: () => void toggleFullscreen(),
    zoomPicture: preview.zoom, fitPicture: preview.reset, toggleHand: preview.toggleHand, toggleMarker: marks.toggleMarker, seekMarker: marks.seekMarker, markRange: range.markRange, onCompose: () => void composeFromViewer() }));

  // What features see: the same object until something other than the playhead changes.
  const [rows, setRows] = useState<Record<string, number>>({});
  const reserveHeight = useCallback((id: string, height: number) => setRows(previous => (previous[id] ?? 0) === height ? previous : { ...previous, [id]: height }), []);
  const command = useStableHandlers({ togglePlayback, pause: pauseVideo, seekFrame, seekPosition, readPosition, pauseAndReadFrame, pauseAndReadPosition, selectClip, changeClip: timeline.changeClip, showClipAt: (id, region) => player.stageRef.current?.place(id, region), selectEdit, reserveHeight });
  const editRange = editing.range;
  const view = useShallowStable<WorkspaceView>({ version, versions, asset, clips, laidClips, drafts, sequence, axis, snapFrames: marks.snapFrames, range: editRange, picture: picture.overlayStyle, locked: editingLocked, readOnly: annotationsReadOnly, compact: mode.compact, simple: mode.simple, playhead, command });
  const insertId = player.insertHere?.id ?? null, position = player.position;
  useLayoutEffect(() => { playhead.set({ frame, position, insertId, playing }); }, [playhead, frame, position, insertId, playing]);

  const featureRows = Object.values(rows).reduce((sum, height) => sum + height, 0), lanesHeight = editing.editLanesHeight + timeline.clipLanesHeight + featureRows, barHeight = timeline.clipRows ? CLIP_BAR_HEIGHT : 0;
  return (
    <section ref={workspaceRef} className="vi-workspace" data-timeline-compact={mode.compact} data-timeline-simple={mode.simple && !mode.compact} aria-label="영상과 시간별 피드백 작업 공간" {...drop.clipDropEvents}>
      <VerticalWorkspaceLayout compact={mode.compact} simple={mode.simple} extraHeight={Math.max(barHeight && timeline.clipLanesHeight + barHeight, lanesHeight + barHeight - DOCK_ROOM)}
        viewer={<Viewer workspace={workspace} player={player} picture={picture} timeline={timeline} editing={editing} drop={drop} view={view} onDraw={beginDrawing} toolsHost={mode.compact ? null : overlayToolsHost} toolbarHost={overlayToolbarHost}/>}>
      <div className="vi-directing-dock" data-compact={mode.compact}>
      <PlayerToolbar workspace={workspace} player={player} picture={picture} timeline={timeline} marks={marks} drop={drop} view={view} compact={mode.compact} simple={mode.simple} onModeChange={changeMode} onToggleCompact={toggleCompact} onRangeClear={range.clearRange} onCompose={() => void composeFromViewer()}
        tools={{ id: drawingToolsId, open: compactToolsOpen, toggleRef: toolsToggleRef, onToggle: () => setCompactToolsOpen(value => !value), host: setOverlayToolsHost }} timelineContentId={timelineContentId}/>
      {!mode.compact && loopRange && hasActiveRange ? <p className="vi-loop-hint">보기용 반복 · {timecode(safeIn)}–{timecode(safeOut)} · 구간 밖에서 재생하면 IN부터 시작</p> : null}
      <div id={drawingToolsId} className="vi-overlay-controls" ref={setOverlayToolbarHost} hidden={mode.compact && !compactToolsOpen}/>
      {playError ? <p className="vi-inline-error" role="alert">{playError}</p> : null}
      <TimelineDock workspace={workspace} player={player} timeline={timeline} marks={marks} range={range} editing={editing} drop={drop} view={view} compact={mode.compact} simple={mode.simple} contentId={timelineContentId} lanesHeight={lanesHeight} onCompose={() => void composeFromViewer()}/>
      </div>
      </VerticalWorkspaceLayout>
    </section>
  );
}
