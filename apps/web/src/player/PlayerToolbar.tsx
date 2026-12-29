import type { Ref } from 'react';
import { Bookmark, ChevronDown, ChevronUp, Hand, MessageSquarePlus, Music, Pause, Pencil, Play, Repeat1, Repeat2, SkipBack, SkipForward, X } from 'lucide-react';
import { TimecodeSeek } from '../components/TimecodeSeek';
import { Seats } from '../features/Seats';
import { time as timecode } from '../format';
import { releasePress } from '../releasePress';
import type { FileDrop } from '../timeline/useFileDrop';
import type { JoinedTimeline } from '../timeline/useJoinedTimeline';
import type { ReviewMarks } from '../timeline/useReviewMarks';
import type { WorkspaceInput } from '../workspace/input';
import type { WorkspaceView } from '../workspace/view';
import type { Picture } from './usePicture';
import { PLAYBACK_RATES, type Player } from './usePlayer';

interface Props {
  workspace: WorkspaceInput; player: Player; picture: Picture; timeline: JoinedTimeline; marks: ReviewMarks; drop: FileDrop; view: WorkspaceView;
  compact: boolean; simple: boolean; onModeChange: (mode: string) => void; onToggleCompact: () => void;
  onRangeClear: () => void; onCompose: () => void;
  /** The folded drawing tools of the one-line timeline. */
  tools: { id: string; open: boolean; toggleRef: Ref<HTMLButtonElement>; onToggle: () => void; host: Ref<HTMLDivElement> };
  timelineContentId: string;
}

/** The row under the picture: transport, viewing tools, drawing tools and the layout of the timeline. */
export function PlayerToolbar({ workspace, player, picture, timeline, marks, drop, view, compact: compactTimeline, simple: simpleTimeline, onModeChange, onToggleCompact, onRangeClear: clearRange, onCompose, tools, timelineContentId }: Props) {
  const { viewKey, frame, durationFrames, hasActiveRange, editingLocked, annotationsReadOnly, canCompose, composeLabel, onToggleMarker, onRangeClear, clips } = workspace;
  const { playing, mediaReady, mediaError, loopRange, setLoopRange, insertHere, position, playbackRate, timecodeRef, togglePlayback, seekPosition, seekFrame, pauseAndReadFrame, changePlaybackRate } = player;
  const { sequence } = timeline, { markerHere, versionMarkers, markerLoop, markerLoopActive, toggleMarker, loopMarkers } = marks, { preview } = picture;
  return <div className="vi-review-toolbar" role="group" aria-label="영상 재생과 피드백 도구">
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
      {clips ? <><button type="button" className="vi-loop-button vi-clip-add" disabled={mediaError || Boolean(clips.uploading)} onClick={drop.chooseClipFiles} title="음악·영상·이미지를 재생 위치에 얹습니다. 렌더 없이 바로 재생되며, 파일을 화면이나 타임라인에 끌어다 놓아도 됩니다. 영상을 장면 줄에 놓으면 그 사이에 끼워집니다."><Music size={15} aria-hidden="true"/><span>파일 얹기</span></button>
        <input {...drop.chooseEvents} type="file" accept="audio/*,video/*,image/*" multiple hidden/></> : null}
        <Seats at="toolbar" view={view}/>
      <label className="vi-playback-speed"><span>보기</span><select aria-label="보기 배속 — 출력 영상에는 적용되지 않음" title="미리보기 재생 배속 ([ / ]). 출력 영상에는 적용되지 않습니다." value={playbackRate} onChange={event => changePlaybackRate(Number(event.target.value))}>{PLAYBACK_RATES.map(rate => <option key={rate} value={rate}>{rate}×</option>)}</select></label>
      {!compactTimeline ? <button className="vi-dock-icon vi-pan-tool" disabled={preview.rect.zoom <= 1} aria-pressed={preview.hand && preview.rect.zoom > 1} onClick={preview.toggleHand} aria-label="확대한 영상 이동" title="이동 도구 (H) · 마우스 가운데 버튼으로도 이동"><Hand size={16}/></button> : null}
    </div>
  </div>
  <div className="vi-drawing-tools" ref={tools.host} hidden={compactTimeline || annotationsReadOnly}/>
  <div className="vi-directing-actions">
    <select className="vi-rail-mode" aria-label="타임 레일 표시" title="타임 레일 표시 방식" value={compactTimeline ? 'compact' : simpleTimeline ? 'simple' : 'detail'} onChange={event => onModeChange(event.target.value)}>
      <option value="detail">상세</option><option value="simple">간단</option><option value="compact">한 줄</option>
    </select>
    {compactTimeline ? <>
      <button className="vi-dock-icon vi-pan-tool" disabled={preview.rect.zoom <= 1} aria-pressed={preview.hand && preview.rect.zoom > 1} onClick={preview.toggleHand} aria-label="확대한 영상 이동" title="이동 도구 (H)"><Hand size={16}/></button>
      {(hasActiveRange || annotationsReadOnly) && onRangeClear ? <button type="button" className="vi-dock-icon" disabled={editingLocked} aria-label={annotationsReadOnly ? '댓글 선택 해제' : '구간 해제'} title={annotationsReadOnly ? '댓글 선택 해제' : '구간 해제'} onClick={clearRange}><X size={15}/></button> : null}
      <button ref={tools.toggleRef} type="button" className="vi-dock-icon" aria-label="그림 도구" aria-expanded={tools.open} aria-controls={tools.id} title="그림·도형 도구 열기" onClick={tools.onToggle}><Pencil size={15}/></button>
      <button type="button" className="vi-dock-icon" disabled={editingLocked || !canCompose} aria-label={composeLabel} title={`${composeLabel} (C)`} onClick={onCompose}><MessageSquarePlus size={16}/></button>
    </> : null}
    <button type="button" className="vi-timeline-toggle" aria-label={compactTimeline ? '타임라인 펼치기' : '타임라인 최소화 · 영상 집중'} aria-expanded={!compactTimeline} aria-controls={timelineContentId} title={compactTimeline ? '타임라인 펼치기 · 이전 높이로 복원' : '타임라인을 한 줄로 접고 영상 크게 보기'} onClick={onToggleCompact}>
      {compactTimeline ? <ChevronUp size={16}/> : <ChevronDown size={16}/>}{!compactTimeline ? <span>최소화</span> : null}
    </button>
  </div>
  </div>;
}
