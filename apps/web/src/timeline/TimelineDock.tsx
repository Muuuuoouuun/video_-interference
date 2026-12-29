import type { CSSProperties } from 'react';
import { Plus } from 'lucide-react';
import { endToSequence } from '../../../../packages/core/clip-sequence.mjs';
import { ClipBar } from '../components/ClipBar';
import { ClipLanes, InsertBlocks } from '../components/ClipLanes';
import { EditLanes, JointMarks } from '../components/EditLanes';
import { EditInspector, EditTools, inspects } from '../components/EditTools';
import { TimelineDetails } from '../components/TimelineDetails';
import { TimelineFilmstrip } from '../components/TimelineFilmstrip';
import { TimelineMarkers, TimelineReviewMarkers, TimelineSavedRanges } from '../components/TimelineMarkers';
import { TimelineSeekSurface } from '../components/TimelineSeekSurface';
import { TimelineSelection } from '../components/TimelineSelection';
import { PauseMarks, TimelineSound } from '../components/TimelineSound';
import { Seats } from '../features/Seats';
import { time as timecode } from '../format';
import type { Player } from '../player/usePlayer';
import { releasePress } from '../releasePress';
import { axisLeft, axisPercent, axisSpan } from '../timelineAxis';
import type { WorkspaceInput } from '../workspace/input';
import type { WorkspaceView } from '../workspace/view';
import type { Editing } from './useEditing';
import type { FileDrop } from './useFileDrop';
import type { JoinedTimeline } from './useJoinedTimeline';
import type { RangeHandles } from './useRangeHandles';
import type { ReviewMarks } from './useReviewMarks';

interface Props {
  workspace: WorkspaceInput; player: Player; timeline: JoinedTimeline; marks: ReviewMarks; range: RangeHandles; editing: Editing; drop: FileDrop; view: WorkspaceView;
  /** All rows under the scenes together. */
  lanesHeight: number;
  compact: boolean; simple: boolean; contentId: string; onCompose: () => void;
}

/** Everything that shares the time axis, and the rows under it. One layer or lane per line, back to front. */
export function TimelineDock({ workspace, player, timeline, marks, range, editing, drop, view, lanesHeight, compact, simple, contentId: timelineContentId, onCompose }: Props) {
  const { version, versions, asset, comments, attachments, viewKey, frame, durationFrames, safeIn, safeOut, hasActiveRange, rangeAvailable, annotationsReadOnly, editingLocked, selectedCommentId, selectedRangeIndex, canCompose, composeLabel, onRangeChange, onRangeClear, clips, drafts } = workspace;
  const { playheadRef, position, insertHere, mediaError, seekPosition } = player;
  const { sequence, axis, labels, shownFrames, laidClips, laneClips, positionLabel, boundaryLabel, draggedClipId, draftClip, commitDraft, changeClip, clipRows, clipLanesHeight } = timeline;
  const { markers, selectedCategory, versionMarkers, markerHere, snapFrames, selectMarker, seekMarkerFrame, seekTimeline, removeMarker, selectDetail } = marks;
  const { timelineRef, handleEvents, markRange, startRange, clearRange } = range;
  const { quick, editDraft, setEditDraft, jointDraft, setJointDraft, editLanesHeight, selectClip, selectEdit, openEdit, openJoint, trimJoint, editPoints } = editing, { dropCut, dropLine } = drop;
  return <div className="vi-timeline-area" style={lanesHeight && !compact ? { '--vi-lanes': `${lanesHeight}px`, '--vi-clip-lanes': `${clipLanesHeight}px`, '--vi-edit-lanes': `${editLanesHeight}px` } as CSSProperties : undefined}>
    <TimelineSeekSurface compact={compact} durationFrames={shownFrames} frame={position} disabled={editingLocked} labels={labels} label={positionLabel} onSeek={seekTimeline}>
    <TimelineMarkers key={viewKey} markers={markers} axis={axis} selectedId={selectedCommentId} disabled={editingLocked} onSelect={selectMarker}/>
    <div className="vi-timeline" ref={timelineRef} data-feedback-category={selectedCategory}>
      <TimelineFilmstrip version={version} asset={asset} axis={axis} enabled={!compact && !simple} />
      {quick.levels && !compact ? <TimelineSound version={version} levels={quick.levels} axis={axis} quiet={quick.pauses.open ? quick.pauses.quiet : null}/> : null}
      <TimelineSavedRanges markers={markers} axis={axis} activeKey={hasActiveRange && annotationsReadOnly && selectedCommentId ? `${selectedCommentId}-${selectedRangeIndex}` : null}/>
      {hasActiveRange ? <div className="vi-range-selection" data-readonly={annotationsReadOnly} style={axisSpan(axis, safeIn, safeOut)} /> : null}
      {clips && sequence.gaps.length ? <InsertBlocks clips={laidClips} media={clips.media} selectedId={clips.selectedId} draggingId={draggedClipId} axis={axis} position={position} snapFrames={snapFrames} disabled={editingLocked} onSelect={selectClip} onDraft={draftClip} onChange={changeClip} onSeek={seekPosition}/> : null}
      {quick.joints.length ? <JointMarks joints={quick.joints} parts={quick.parts} version={version} axis={axis} selectedKey={quick.selected?.key ?? null} place={quick.place} draft={jointDraft} disabled={quick.disabled} onSelect={openJoint} onDraft={setJointDraft} onTrim={trimJoint}/> : null}
      {quick.pauses.open && quick.pauses.found.length && !compact ? <PauseMarks pauses={quick.pauses} axis={axis} disabled={quick.disabled}/> : null}
      <Seats at="timeline" view={view}/>
      {dropLine !== null ? <span className="vi-clip-drop-line" data-insert={Boolean(dropCut)} aria-hidden="true" style={{ left: axisPercent(axis, dropLine) }}/> : null}
      <TimelineReviewMarkers markers={versionMarkers} axis={axis} activeFrame={markerHere ? frame : null} disabled={editingLocked} onSeek={seekMarkerFrame} onRemove={removeMarker}/>
      <div ref={playheadRef} className="vi-playhead" style={{ left: axisPercent(axis, position) }}><span /></div>
      {hasActiveRange && annotationsReadOnly ? <><span className="vi-range-boundary vi-range-in" aria-hidden="true" style={{ left: axisLeft(axis, safeIn) }}/><span className="vi-range-boundary vi-range-out" aria-hidden="true" style={{ left: axisPercent(axis, endToSequence(sequence, safeOut)) }}/></> : hasActiveRange ? <><button disabled={editingLocked} className="vi-range-handle vi-range-in" style={{ left: axisLeft(axis, safeIn) }} role="slider" aria-label="구간 시작 IN" aria-valuemin={0} aria-valuemax={safeOut - 1} aria-valuenow={safeIn} aria-valuetext={`${timecode(safeIn)}, ${safeIn} 프레임`} title="IN · 드래그 또는 방향키로 조절"
        {...handleEvents('in')} />
      <button disabled={editingLocked} className="vi-range-handle vi-range-out" style={{ left: axisPercent(axis, endToSequence(sequence, safeOut)) }} role="slider" aria-label="구간 끝 OUT" aria-valuemin={safeIn + 1} aria-valuemax={durationFrames} aria-valuenow={safeOut} aria-valuetext={`${timecode(safeOut)}, ${safeOut} 프레임`} title="OUT · 드래그 또는 방향키로 조절"
        {...handleEvents('out')} /> </> : null}
    </div>
    {quick.lanes.length && !compact ? <EditLanes lanes={quick.lanes} axis={axis} selectedKey={quick.selected?.key ?? null} draft={editDraft} points={editPoints} durationFrames={durationFrames} disabled={quick.disabled} onSelect={selectEdit} onOpen={openEdit} onDraft={setEditDraft} onMove={quick.onMove}/> : null}
    {clips && laneClips.length && !compact ? <ClipLanes label={boundaryLabel} clips={laidClips} media={clips.media} selectedId={clips.selectedId} draggingId={draggedClipId} axis={axis} position={position} snapFrames={snapFrames} disabled={editingLocked} onSelect={selectClip} onDraft={draftClip} onChange={changeClip}/> : null}
    {!compact ? <Seats at="lane" view={view}/> : null}
    </TimelineSeekSurface>
    <div id={timelineContentId} hidden={compact}>
    {clips && clipRows ? <ClipBar clips={clips} resolved={laidClips} position={position} frameAspect={asset.width / asset.height} disabled={editingLocked} onDraft={draftClip} onCommitDraft={commitDraft}/> : null}
    <Seats at="dock" view={view}/>
    <div className="vi-selection-row" onClick={releasePress}><TimelineSelection key={selectedCommentId ?? 'draft'} frame={frame} frameIn={safeIn} frameOut={safeOut} durationFrames={durationFrames} active={hasActiveRange} available={rangeAvailable} readOnly={annotationsReadOnly} locked={editingLocked} mediaError={mediaError} onChange={onRangeChange} onMark={markRange} onStart={startRange} onClear={onRangeClear ? clearRange : undefined} note={insertHere ? `끼워 넣은 영상 위 · 피드백은 ${timecode(frame)} 장면에 남습니다.` : undefined}
      tools={drafts ? <EditTools quick={quick}/> : null} inspector={drafts && inspects(quick) ? <EditInspector quick={quick}/> : null}
      trailing={<button type="button" className="vi-compose-button" disabled={editingLocked || !canCompose} onClick={onCompose} title={`${composeLabel} (C)`} aria-keyshortcuts="C"><Plus size={15} aria-hidden="true"/><span>{composeLabel}</span><kbd aria-hidden="true">C</kbd></button>}/></div>
    {!compact && !simple ? <TimelineDetails comments={comments} versions={versions} version={version} axis={axis} attachments={attachments} selectedId={selectedCommentId} selectedRangeIndex={selectedRangeIndex} disabled={editingLocked} onSelect={selectDetail}/> : null}
    </div>
  </div>;
}
