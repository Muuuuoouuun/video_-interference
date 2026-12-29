import { useState, type RefObject } from 'react';
import { useLocalMedia } from '../useLocalMedia';
import { LoaderCircle, X } from 'lucide-react';
import { importProgressLabel, type ImportStage } from '../../../../packages/core/import-progress.mjs';
import './ImportProgress.css';

export interface ImportProgressState { name: string; stage: ImportStage; progress: number; sentBytes: number; totalBytes: number; stageStartedAt: number; preview?: SourcePreview }

interface Props { state: ImportProgressState; onCancel?: () => void; now?: number; className?: string }

interface SourcePreview { file: File; player: RefObject<HTMLVideoElement | null> }

/** A browser-compatible original can be scrubbed while the worker makes the
 * canonical timeline. Unsupported codecs simply keep the progress display. */
function SourcePlayer({ file, player }: SourcePreview) {
  const [ready, setReady] = useState(false);
  useLocalMedia(player, file);
  return <div className="import-preview" hidden={!ready}>
    <video ref={player} controls playsInline preload="auto" disablePictureInPicture
      controlsList="nodownload nofullscreen noremoteplayback" aria-label="준비 중 원본 미리보기"
      onLoadedData={event => setReady(event.currentTarget.videoWidth > 0)}
      onError={() => setReady(false)}/>
    <span>원본을 미리 볼 수 있어요. 준비가 끝나면 보던 위치에서 편집을 시작합니다.</span>
  </div>;
}

/** One line of import state: which step, how far, and a cancel that keeps the current project. */
export function ImportProgress({ state, onCancel, now = Date.now(), className = '' }: Props) {
  const { preview, ...step } = state;
  const label = importProgressLabel({ ...step, stageElapsedMs: now - step.stageStartedAt });
  return <div className={`import-progress ${className}`}>
    <LoaderCircle size={16} className="spinning" aria-hidden="true"/>
    <div className="import-progress-copy" role="status" aria-live="polite">
      <strong><span className="import-progress-step">{label.step}/3</span>{label.title}{label.indeterminate ? null : <span className="import-progress-percent">{label.percent}%</span>}</strong>
      <span className="import-progress-detail" title={state.name}>{state.name}{label.detail ? ` · ${label.detail}` : ''}</span>
      <div className={`import-progress-track${label.indeterminate ? ' import-progress-indeterminate' : ''}`} role="progressbar" aria-label={label.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={label.indeterminate ? undefined : label.percent}><span style={label.indeterminate ? undefined : { width: `${label.percent}%` }}/></div>
    </div>
    {onCancel ? <button type="button" className="quiet import-progress-cancel" onClick={onCancel} title="가져오기를 취소합니다. 지금 작업 중인 프로젝트는 바뀌지 않습니다."><X size={14}/>취소</button> : null}
    {preview && <SourcePlayer {...preview}/>}
  </div>;
}
