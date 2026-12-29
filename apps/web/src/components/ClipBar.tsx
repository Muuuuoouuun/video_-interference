import { useEffect, useRef } from 'react';
import { Copy, LoaderCircle, Play, Scissors, Square, Trash2 } from 'lucide-react';
import { CLIP_POSITIONS, isInsert, placeRegion, regionPlacement, type ClipChange, type ClipPatch, type ClipPosition, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import type { ClipWorkspace } from '../useTimelineClips';
import { ClipCompare } from './ClipCompare';
import { ALT, MOD } from '../platform';
import './TimelineClips.css';

const FADES = [0, 15, 30, 60, 90, 150, 300];
const POSITIONS: Record<ClipPosition, string> = { full: '전체 화면', 'top-left': '왼쪽 위', 'top-right': '오른쪽 위', center: '가운데', 'bottom-left': '왼쪽 아래', 'bottom-right': '오른쪽 아래' };
const DEFAULT_SIZE = 0.35;
const percent = (value: number) => `${Math.round(value * 100)}%`;

/** `onInput` follows the thumb; `onCommit` runs once when it is let go or a key moved it. */
function Slider({ label, value, min = 0, max = 100, disabled, onInput, onCommit }: { label: string; value: number; min?: number; max?: number; disabled: boolean; onInput: (value: number) => void; onCommit: () => void }) {
  const input = useRef<HTMLInputElement>(null), commit = useRef(onCommit);
  commit.current = onCommit;
  useEffect(() => {
    const element = input.current, listener = () => commit.current();
    element?.addEventListener('change', listener);
    return () => element?.removeEventListener('change', listener);
  }, []);
  return <label className="vi-clip-field"><span>{label}</span><input ref={input} type="range" min={min} max={max} step={1} disabled={disabled} value={Math.round(value * 100)} aria-valuetext={percent(value)}
    onChange={event => onInput(Number(event.target.value) / 100)} onPointerUp={event => event.currentTarget.blur()}/><output>{percent(value)}</output></label>;
}

function Fade({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (value: number) => void }) {
  const options = FADES.includes(value) ? FADES : [...FADES, value].sort((a, b) => a - b);
  return <label className="vi-clip-field"><span>{label}</span><select value={value} disabled={disabled} onChange={event => { onChange(Number(event.target.value)); event.currentTarget.blur(); }}>{options.map(frames => <option key={frames} value={frames}>{frames ? `${Number((frames / 30).toFixed(1))}초` : '없음'}</option>)}</select></label>;
}

interface Props {
  clips: ClipWorkspace;
  resolved: ResolvedClip[];
  reviewing: boolean;
  onCompare: (id: string | null) => void;
  onReview: (clip: ResolvedClip) => void;
  /** The playhead on the joined timeline. */
  position: number;
  /** Width divided by height of the version's picture. */
  frameAspect: number;
  disabled: boolean;
  onDraft: (id: string, change: ClipChange | null) => void;
  /** Saves the value the last slider movement previewed. */
  onCommitDraft: () => void;
}

/** One row under the lanes: the selected clip's settings, or what is laid over the version. */
export function ClipBar({ clips, resolved, reviewing, onReview, onCompare, position, frameAspect, disabled, onDraft, onCommitDraft }: Props) {
  const selected = resolved.find(clip => clip.id === clips.selectedId), { uploading } = clips;
  const change = (patch: ClipPatch) => { if (selected) clips.onChange(selected.id, patch); }, preview = (patch: ClipPatch) => { if (selected) onDraft(selected.id, { patch, beside: null }); };
  const inserted = Boolean(selected && isInsert(selected)), inserts = resolved.filter(isInsert).length, laid = resolved.length - inserts;
  const file = clips.media.find(item => item.id === selected?.mediaId), aspect = file?.width && file.height ? file.width / file.height / frameAspect : 1;
  const region = selected?.region && !inserted ? regionPlacement(selected.region, aspect) : null;
  const canSplit = Boolean(selected && position > selected.frameIn && position < selected.frameOut);
  return <div className="vi-clip-bar" role="group" aria-label="얹은 음악과 영상 설정">
    {uploading ? <div className="vi-clip-status" role="status"><LoaderCircle size={14} className="spinning" aria-hidden="true"/><strong title={uploading.name}>{uploading.name}</strong>
      <span>{uploading.count > 1 ? `${uploading.index + 1}/${uploading.count} · ` : ''}{uploading.stage === 'sending' ? `가져오는 중 ${percent(uploading.progress)}` : '바로 재생할 수 있게 준비 중'}</span>
      <button type="button" onClick={clips.onCancelUpload}>취소</button></div>
    : selected ? <div className="vi-clip-settings" key={selected.id}>
      <strong className="vi-clip-title" title={selected.name}>{selected.name}</strong>
      <span className="vi-clip-actions">
        <button type="button" className="vi-clip-review" disabled={disabled} aria-keyshortcuts="Alt+P" aria-pressed={reviewing}
          onClick={event => { event.currentTarget.blur(); onReview(selected); }}
          title={`클립 앞뒤 0.5초까지 듣고 원래 위치로 돌아옵니다. 긴 클립은 첫 5초만 재생합니다. (${ALT}+P)`}>
          {reviewing ? <><Square size={12} fill="currentColor"/>돌아가기</> : <><Play size={12} fill="currentColor"/>앞뒤 재생</>}
        </button>
        {!inserted && <ClipCompare id={selected.id} audio={selected.kind === 'audio'} disabled={disabled} onCompare={onCompare}/>}
        <button type="button" disabled={disabled || !canSplit} onClick={() => clips.onSplit(selected.id, position)} aria-label="재생 위치에서 클립 나누기" title={canSplit ? '재생 위치에서 나누기 (S)' : '재생 위치를 클립 안쪽으로 옮기면 나눌 수 있습니다 (S)'}><Scissors size={14}/></button>
        <button type="button" disabled={disabled} onClick={() => clips.onDuplicate(selected.id, position)} aria-label={inserted ? '바로 뒤에 클립 복제' : '재생 위치에 클립 복제'} title={inserted ? '바로 뒤에 복제' : '재생 위치에 복제'}><Copy size={14}/></button>
        <button type="button" disabled={disabled} onClick={() => clips.onRemove(selected.id)} aria-label="클립 지우기" title={`지우기 (Delete) · ${MOD} + Z로 되돌리기`}><Trash2 size={14}/></button>
      </span>
      {selected.kind === 'video' ? <span className="vi-clip-mode" role="group" aria-label="영상을 놓는 방식">
        <button type="button" disabled={disabled} aria-pressed={!inserted} onClick={() => { if (inserted) clips.onToggleInsert(selected.id); }} title="원래 장면 위에 덮습니다. 영상 길이는 그대로입니다.">덮기</button>
        <button type="button" disabled={disabled} aria-pressed={inserted} onClick={() => { if (!inserted) clips.onToggleInsert(selected.id); }} title="장면 사이에 넣고 뒤 장면을 그만큼 밀어냅니다.">끼워 넣기</button>
      </span> : null}
      {selected.kind === 'video' && <label className="vi-clip-field"><span>맞춤</span>
        <select aria-label="영상 맞춤" value={selected.fit ?? 'contain'} disabled={disabled}
          onChange={event => { change({ fit: event.target.value === 'cover' ? 'cover' : 'contain' }); event.currentTarget.blur(); }}>
          <option value="cover">화면 채우기</option><option value="contain">전체 보이기</option>
        </select>
      </label>}
      {selected.hasAudio ? <Slider label="음량" value={selected.volume} disabled={disabled} onInput={volume => preview({ volume })} onCommit={onCommitDraft}/> : <span className="vi-clip-silent">소리 없는 영상</span>}
      {inserted ? null : <Slider label="원본 소리" value={selected.originalVolume} disabled={disabled} onInput={originalVolume => preview({ originalVolume })} onCommit={onCommitDraft}/>}
      {selected.hasAudio ? <><Fade label="서서히 켜기" value={selected.fadeIn} disabled={disabled} onChange={fadeIn => change({ fadeIn })}/><Fade label="서서히 끄기" value={selected.fadeOut} disabled={disabled} onChange={fadeOut => change({ fadeOut })}/></> : null}
      {region ? <label className="vi-clip-field"><span>화면</span><select value={region.position} disabled={disabled} onChange={event => { change({ region: placeRegion(event.target.value as ClipPosition, region.position === 'full' ? DEFAULT_SIZE : region.size, aspect) }); event.currentTarget.blur(); }}>{CLIP_POSITIONS.map(name => <option key={name} value={name}>{POSITIONS[name]}</option>)}</select></label> : null}
      {region && region.position !== 'full' ? <Slider label="크기" min={10} max={94} value={region.size} disabled={disabled} onInput={size => preview({ region: placeRegion(region.position, size, aspect) })} onCommit={onCommitDraft}/> : null}
    </div>
    : <div className="vi-clip-status">{resolved.length ? <><strong>{[inserts ? `${inserts}개 끼움` : '', laid ? `${laid}개 얹음` : ''].filter(Boolean).join(' · ')}</strong><span>렌더 없이 바로 재생됩니다. 클립을 누르면 음량·위치를 바꿀 수 있습니다.</span></> : <span>이 버전에는 얹은 음악이나 영상이 없습니다.</span>}</div>}
  </div>;
}
