import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeftToLine, ArrowRightToLine, Captions, Gauge, Redo2, RotateCcw, ScanLine, Square, Trash2, Type, Undo2, Volume2, X } from 'lucide-react';
import type { DraftEdit } from '../../../../packages/core/types';
import { MOD } from '../platform';
import { CAPTION_COLORS, CAPTION_SIZES, SPEEDS, VOLUMES, editName, editSummary, speedLabel, volumeLabel } from '../editLabels';
import { duration, time } from '../format';
import { EditIcon } from './EditIcon';
import { SubmitTextarea } from './SubmitTextarea';
import type { CaptionEditor, OpenCaption } from './useCaptionEditor';
import type { QuickEdit } from './useQuickEdit';
import './EditTools.css';

function Tool({ label, hint, keys, icon, disabled, pressed, onClick }: { label: string; hint: string; keys?: string; icon: ReactNode; disabled: boolean; pressed?: boolean; onClick: () => void }) {
  return <button type="button" className="vi-edit-tool" disabled={disabled} aria-label={label} aria-pressed={pressed} aria-keyshortcuts={keys} title={`${hint}${keys ? ` (${keys})` : ''}`} onClick={onClick}>{icon}<span>{label}</span>{keys ? <kbd aria-hidden="true">{keys}</kbd> : null}</button>;
}

function Chips({ label, values, value, text, disabled, onPick }: { label: string; values: number[]; value: number | null; text: (value: number) => string; disabled: boolean; onPick: (value: number) => void }) {
  const shown = value === null || values.includes(value) ? values : [...values, value].sort((left, right) => left - right);
  return <span className="vi-edit-chips" role="group" aria-label={label}>{shown.map(item => <button key={item} type="button" disabled={disabled} aria-pressed={item === value} onClick={() => onPick(item)}>{text(item)}</button>)}</span>;
}

/** Text, size, look and colour of the open caption in one row. The video shows every change before it is saved. */
function CaptionFields({ caption, editor, disabled, focusToken }: { caption: OpenCaption; editor: CaptionEditor; disabled: boolean; focusToken: number }) {
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), latest = useRef({ caption, editor }), isNew = caption.id === null;
  latest.current = { caption, editor };
  useEffect(() => { if (isNew || focusToken) { input.current?.focus({ preventScroll: true }); input.current?.setSelectionRange(input.current.value.length, input.current.value.length); } }, [isNew, focusToken]);
  // Leaving in any way keeps what was typed; only Esc drops it.
  useEffect(() => {
    const leave = (event: PointerEvent) => { if (!(event.target instanceof Element && event.target.closest('[data-caption-editor]')) && latest.current.caption.changed) latest.current.editor.onSave(); };
    document.addEventListener('pointerdown', leave, true);
    return () => document.removeEventListener('pointerdown', leave, true);
  }, []);
  const pick = isNew ? editor.onInput : editor.onSave;
  return <div className="vi-edit-inspector vi-caption-fields" ref={root} data-caption-editor role="group" aria-label={isNew ? '새 자막' : '자막 고치기'}>
    <Captions size={15} aria-hidden="true"/>
    <SubmitTextarea ref={input} rows={1} maxHeight={58} maxLength={300} spellCheck={false} disabled={disabled} value={caption.text} aria-label="자막 글자" placeholder={isNew ? '자막 입력 후 Enter' : '비우고 Enter를 누르면 지워집니다'} title="Enter 저장 · Shift + Enter 줄바꿈 · Esc 취소"
      onChange={event => editor.onInput({ text: event.target.value })} onSubmit={() => { editor.onSave(); input.current?.blur(); }} onEscape={() => { editor.onClose(); input.current?.blur(); }}/>
    <select aria-label="글자 크기" title="글자 크기" disabled={disabled} value={caption.size} onChange={event => { pick({ size: Number(event.target.value) }); event.currentTarget.blur(); }}>
      {CAPTION_SIZES.some(item => item.value === caption.size) ? null : <option value={caption.size}>{Math.round(caption.size * 100)}%</option>}
      {CAPTION_SIZES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
    </select>
    <span className="vi-edit-chips" role="group" aria-label="글자 모양">
      <button type="button" disabled={disabled} aria-pressed={caption.look === 'box'} aria-label="상자 위 글자" title="어두운 상자 위에" onClick={() => pick({ look: 'box' })}><Square size={13} fill="currentColor"/></button>
      <button type="button" disabled={disabled} aria-pressed={caption.look === 'outline'} aria-label="외곽선 글자" title="외곽선만" onClick={() => pick({ look: 'outline' })}><Type size={13}/></button>
    </span>
    <span className="vi-caption-colors" role="group" aria-label="글자 색">{CAPTION_COLORS.map(color => <button key={color} type="button" disabled={disabled} aria-pressed={caption.color.toUpperCase() === color} aria-label={`글자 색 ${color}`} title={color} style={{ background: color }} onClick={() => pick({ color })}/>)}</span>
    {isNew ? <button type="button" className="vi-edit-save" disabled={disabled || !caption.text.trim()} onClick={() => editor.onSave()}>넣기<kbd aria-hidden="true">Enter</kbd></button>
      : <button type="button" className="vi-edit-tool" disabled={disabled} aria-label="자막 지우기" title="자막 지우기 (Delete)" onClick={() => editor.onSave({ text: '' })}><Trash2 size={14}/></button>}
    <button type="button" className="vi-edit-tool" aria-label={isNew ? '자막 쓰기 취소' : '자막 선택 해제'} title={isNew ? '취소 (Esc)' : '선택 해제 (Esc)'} onClick={editor.onClose}><X size={14}/></button>
  </div>;
}

/** The chosen edit: what it does, where, and the one value it has. */
function EditFields({ edit, quick }: { edit: DraftEdit; quick: QuickEdit }) {
  const removes = edit.type === 'cut' || edit.type === 'trim', first = edit.sourceRanges[0], last = edit.sourceRanges.at(-1)!;
  const where = removes ? `원본 ${time(first.frameIn)}–${time(last.frameOut)}` : edit.ranges.length ? `${time(edit.ranges[0].frameIn)}–${time(edit.ranges.at(-1)!.frameOut)}` : '지금은 보이지 않는 구간';
  return <div className="vi-edit-inspector" role="group" aria-label={`선택한 편집: ${editSummary(edit)}`}>
    <EditIcon edit={edit} size={15}/><strong>{removes ? editSummary(edit) : editName(edit.type)}</strong><span className="vi-edit-where">{where}</span>
    {edit.type === 'speed' ? <Chips label="속도" values={SPEEDS} value={edit.params.factor ?? 1} text={speedLabel} disabled={quick.disabled} onPick={factor => quick.onChange(edit, { factor })}/> : null}
    {edit.type === 'audio' ? <Chips label="소리 크기" values={VOLUMES} value={edit.params.volume ?? 1} text={volumeLabel} disabled={quick.disabled} onPick={volume => quick.onChange(edit, { volume })}/> : null}
    {edit.why ? <span className="vi-edit-why" title={edit.why}>{edit.why}</span> : null}
    <button type="button" className="vi-edit-tool" data-labelled="true" disabled={quick.disabled} title={`${removes ? '삭제한 장면을 다시 넣습니다' : '이 편집을 지웁니다'} (Delete)`} onClick={() => quick.onRemove(edit)}>{removes ? <RotateCcw size={14}/> : <Trash2 size={14}/>}<span>{removes ? '되살리기' : '지우기'}</span></button>
    <button type="button" className="vi-edit-tool" aria-label="편집 선택 해제" title="선택 해제 (Esc)" onClick={() => quick.onSelect(null)}><X size={14}/></button>
  </div>;
}

/** Whether the row belongs to one caption or edit, so the time fields make room for its settings. */
export const inspects = (quick: QuickEdit) => Boolean(quick.caption.open || quick.selected);

export function EditInspector({ quick }: { quick: QuickEdit }) {
  const { caption, selected } = quick;
  if (caption.open) return <CaptionFields key={caption.open.id === null ? 'new' : selected?.key} caption={caption.open} editor={caption} disabled={quick.disabled} focusToken={quick.captionFocus}/>;
  return selected ? <EditFields edit={selected} quick={quick}/> : null;
}

/** Everyday edits, applied at once and playable at once. Without a range they work from the playhead or on the whole video. */
export function EditTools({ quick }: { quick: QuickEdit }) {
  const [panel, setPanel] = useState<'speed' | 'volume' | null>(null), { range, disabled } = quick, scope = range ? '선택 구간' : '영상 전체';
  const why = quick.blocked ? `\n${quick.blocked}` : '', root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (disabled) setPanel(null); }, [disabled]);
  if (panel) return <div className="vi-edit-tools" ref={root} role="group" aria-label={panel === 'speed' ? '속도 바꾸기' : '소리 바꾸기'} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setPanel(null); } }}>
    <span className="vi-edit-scope">{panel === 'speed' ? <Gauge size={14} aria-hidden="true"/> : <Volume2 size={14} aria-hidden="true"/>}{scope} {panel === 'speed' ? '속도' : '소리'}</span>
    {panel === 'speed' ? <Chips label="속도" values={SPEEDS} value={quick.speed} text={speedLabel} disabled={disabled} onPick={factor => { quick.onSpeed(factor); setPanel(null); }}/>
      : <Chips label="소리 크기" values={VOLUMES} value={quick.volume} text={volumeLabel} disabled={disabled} onPick={volume => { quick.onVolume(volume); setPanel(null); }}/>}
    <button type="button" className="vi-edit-tool" autoFocus aria-label="닫기" title="닫기 (Esc)" onClick={() => setPanel(null)}><X size={14}/></button>
  </div>;
  return <div className="vi-edit-tools" ref={root} role="group" aria-label="빠른 편집" data-ranged={Boolean(range)}>
    {range ? <>
      <Tool label="삭제" keys="Delete" hint={`선택 구간 ${duration(range.frameOut - range.frameIn)}를 빼고 뒤 장면을 당깁니다${why}`} icon={<Trash2 size={14}/>} disabled={disabled} onClick={quick.onCut}/>
      <Tool label="이 구간만" hint={`선택 구간만 남기고 앞뒤를 뺍니다${why}`} icon={<ScanLine size={14}/>} disabled={disabled} onClick={quick.onKeep}/>
    </> : <>
      <Tool label="앞 자르기" keys="Q" hint={quick.before ? `재생 위치 앞 ${duration(quick.before.frameOut - quick.before.frameIn)}를 뺍니다${why}` : '재생 위치 앞에 자를 장면이 없습니다'} icon={<ArrowLeftToLine size={14}/>} disabled={disabled || !quick.before} onClick={quick.onCutBefore}/>
      <Tool label="뒤 자르기" keys="W" hint={quick.after ? `재생 위치부터 ${duration(quick.after.frameOut - quick.after.frameIn)}를 뺍니다${why}` : '재생 위치 뒤에 자를 장면이 없습니다'} icon={<ArrowRightToLine size={14}/>} disabled={disabled || !quick.after} onClick={quick.onCutAfter}/>
    </>}
    <i aria-hidden="true"/>
    <Tool label="자막" keys="T" hint={range ? `선택 구간에 자막 넣기${why}` : `재생 위치에 자막 넣기${why}`} icon={<Captions size={14}/>} disabled={disabled} onClick={quick.onCaption}/>
    <Tool label="속도" hint={`${scope}의 재생 속도를 바꿉니다${why}`} icon={<Gauge size={14}/>} disabled={disabled} onClick={() => setPanel('speed')}/>
    <Tool label="소리" hint={`${scope}의 소리 크기를 바꾸거나 끕니다${why}`} icon={<Volume2 size={14}/>} disabled={disabled} onClick={() => setPanel('volume')}/>
    <i aria-hidden="true"/>
    <span className="vi-edit-history">
      <button type="button" className="vi-edit-tool" disabled={!quick.onUndo} aria-label="편집 되돌리기" title={`되돌리기 (${MOD} + Z)`} onClick={quick.onUndo}><Undo2 size={15}/></button>
      <button type="button" className="vi-edit-tool" disabled={!quick.onRedo} aria-label="편집 다시 실행" title={`다시 실행 (${MOD} + Shift + Z)`} onClick={quick.onRedo}><Redo2 size={15}/></button>
    </span>
  </div>;
}
