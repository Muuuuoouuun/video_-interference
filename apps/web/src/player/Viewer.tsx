import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { Columns2, Maximize, Minimize, Minus, Plus, Volume2, VolumeX } from 'lucide-react';
import { mapFrameBetweenVersions } from '../../../../packages/core/comment-projection.mjs';
import type { TimelineMedia } from '../../../../packages/core/timeline-player.mjs';
import { CaptionLayer } from '../components/CaptionLayer';
import { ClipPlayer } from '../components/ClipPlayer';
import { ImagePlacementOverlay } from '../components/ImagePlacementOverlay';
import { OverlayEditor } from '../components/OverlayEditor';
import { VersionVideo } from '../components/VersionVideo';
import { versionName } from '../editLabels';
import { Seats } from '../features/Seats';
import { time as timecode } from '../format';
import { MOD } from '../platform';
import { releasePress } from '../releasePress';
import type { Editing } from '../timeline/useEditing';
import type { FileDrop } from '../timeline/useFileDrop';
import type { JoinedTimeline } from '../timeline/useJoinedTimeline';
import type { WorkspaceInput } from '../workspace/input';
import type { WorkspaceView } from '../workspace/view';
import type { Picture } from './usePicture';
import { frameSeconds, type Player } from './usePlayer';

interface Props {
  workspace: WorkspaceInput; player: Player; picture: Picture; timeline: JoinedTimeline; editing: Editing; drop: FileDrop; view: WorkspaceView;
  /** Before a drawing starts. */
  onDraw: () => void;
  /** Where the drawing tools go: the row under the picture and the line below it. */
  toolsHost: HTMLElement | null; toolbarHost: HTMLElement | null;
}

/** The picture and everything that lies on it, back to front. */
export function Viewer({ workspace, player, picture: stage, timeline, editing, drop, view, onDraw: beginDrawing, toolsHost, toolbarHost: overlayToolbarHost }: Props) {
  const { version, asset, frame, compareVersion, onToggleCompare, drawings, annotationFrame, onDrawingsChange, imageOverlay, editingLocked, editingLockLabel, annotationsReadOnly, drawingHistoryKey, onDrawingHistoryChange, onInsertDrawings, onDrawingCreate } = workspace;
  const { videoRef, stageRef, videoEvents, clock, playing, muted, setMuted, mediaError, insertHere, position, pauseVideo, seekFrame, isRunning, stopAt, sampleInsert } = player;
  const { surfaceRef, preview, overlayStyle, measureVideo, fullscreen, toggleFullscreen } = stage, { laidClips, positionLabel } = timeline, { quick, caption, captionShown, picture, pressPicture } = editing, { clipDrop, dropCut } = drop;
  const compareRef = useRef<TimelineMedia>(null);
  const comparisonFrame = compareVersion ? mapFrameBetweenVersions(version, compareVersion, frame) : null;
  useEffect(() => {
    const video = compareRef.current;
    if (video && video.readyState >= 1 && comparisonFrame !== null) video.currentTime = frameSeconds(comparisonFrame);
  }, [comparisonFrame, compareVersion?.id]);
  return <div className={`vi-viewer${compareVersion ? ' vi-viewer-comparing' : ''}`}>
    <div className={`vi-video-surface${preview.hand && preview.rect.zoom > 1 ? ' vi-hand-mode' : ''}${preview.panning ? ' vi-panning' : ''}`} ref={surfaceRef} {...preview.events}>
      <VersionVideo playerRef={videoRef} version={version} asset={asset} frame={frame} style={overlayStyle} muted={muted} label={`${versionName(version)} 영상`} hiddenEditId={captionShown ? caption?.id ?? undefined : undefined}
        {...videoEvents} onLoadedMetadata={() => { videoEvents.onLoadedMetadata(); measureVideo(); }} onClick={pressPicture}/>
      {laidClips.length ? <ClipPlayer videoRef={videoRef} stageRef={stageRef} clock={clock} isRunning={isRunning} stopAt={stopAt} onInsertTime={sampleInsert} clips={laidClips} position={position} muted={muted} style={overlayStyle}/> : null}
      <OverlayEditor drawings={drawings} currentFrame={frame} fallbackFrame={annotationFrame} onFrameSelect={seekFrame} onChange={onDrawingsChange} viewport={preview.rect} enabled={!playing && !imageOverlay && !insertHere} disabledLabel={playing ? undefined : ''} blocked={Boolean(imageOverlay) || editingLocked} blockedLabel={imageOverlay ? '이미지 배치 중' : editingLockLabel ?? '피드백 저장·녹음·첨부 중'} readOnly={annotationsReadOnly} onToolSelect={beginDrawing} onPause={pauseVideo} onBackgroundClick={pressPicture} toolbarHost={overlayToolbarHost} toolsHost={toolsHost} resetKey={drawingHistoryKey ?? `${version.id}:draft`} onHistoryChange={onDrawingHistoryChange} onInsertDrawings={onInsertDrawings} onCreate={onDrawingCreate} />
      {caption && captionShown ? <CaptionLayer caption={caption} editor={quick.caption} picture={picture} style={overlayStyle} disabled={quick.disabled} onPress={quick.onEditCaption}/> : null}
      <Seats at="viewer" view={view}/>
      {imageOverlay && !insertHere ? <div className="vi-image-placement-layer" style={overlayStyle}><ImagePlacementOverlay key={imageOverlay.id} preview={imageOverlay} onEditStart={pauseVideo} /></div> : null}
      {compareVersion ? <span className="vi-viewer-label">{versionName(version)} · 지금 보는 버전</span> : null}
      {clipDrop !== null ? <div className="vi-clip-drop" role="status"><strong>{dropCut ? `${timecode(dropCut.startFrame)}에 끼워 넣기` : `${positionLabel(clipDrop.position)}에 얹기`}</strong><span>{dropCut ? '뒤 장면이 그만큼 밀려납니다. 아래 줄에 놓으면 덮어 얹습니다.' : '음악·영상·이미지 파일을 놓으면 렌더 없이 바로 재생됩니다. 영상을 장면 줄에 놓으면 사이에 끼워집니다.'}</span></div> : null}
      {mediaError ? <div className="vi-media-error">영상을 불러오지 못했습니다.<span>영상 파일과 로컬 서버 연결을 확인하세요.</span></div> : null}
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
  </div>;
}
