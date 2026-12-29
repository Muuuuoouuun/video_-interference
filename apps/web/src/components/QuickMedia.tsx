import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, ChevronDown, Clapperboard, FileAudio, FileVideo, Play, Plus, X } from 'lucide-react';
import { CLIP_MIN_FRAMES, type ClipMode } from '../../../../packages/core/timeline-clips.mjs';
import { EFFECTS, type Effect } from '../../../../packages/core/sound-effects.mjs';
import type { ClipMedia } from '../../../../packages/core/types';
import { duration } from '../format';
import { ALT } from '../platform';
import type { ClipWorkspace } from '../useTimelineClips';
import type { EffectCues } from './useEffectCues';
import { useQuickShortcut } from './useQuickShortcut';
import './QuickMedia.css';

type Kind = ClipMedia['kind'];
type Placement = { position: number; mode: ClipMode; limit?: number };
interface Props {
  clips: ClipWorkspace;
  cues: EffectCues;
  playbackRate: number;
  disabled: boolean;
  playing: boolean;
  muted: boolean;
  readPosition: () => number;
  pauseAndReadPosition: () => number;
  seek: (position: number) => void;
  range: { start: number; frames: number; label: string } | null;
  label: string;
  onChoose: () => void;
}

const MODES = [
  ['cover', '화면만', '원본 소리를 유지하고 화면을 채웁니다. 넘치는 가장자리는 잘립니다.'],
  ['replace', '소리까지', '화면을 채우고 소리도 바꿉니다. 무음 영상은 원본 소리를 유지합니다.'],
  ['mix', '소리 섞기', '원본과 새 영상의 소리를 함께 재생합니다.'],
  ['insert', '끼워 넣기', '뒤 장면을 밀고 영상을 사이에 넣습니다.'],
] as const;

function recentFiles(media: ClipMedia[], kind: Kind) {
  // Only reuse a file when the user picks its actual ID. Files with equal names
  // can be different takes and must never be silently substituted on upload.
  return media.filter(item => item.kind === kind).slice(-5).reverse();
}

export function QuickMedia({ clips, cues, playbackRate, disabled, playing, muted, readPosition, pauseAndReadPosition, seek, range, label, onChoose }: Props) {
  const id = useId(), panel = useRef<HTMLDivElement>(null), anchor = useRef<HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement>(null), placement = useRef<Placement | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const [mode, setMode] = useState<ClipMode>('cover');
  const [fit, setFit] = useState(true);
  const recent = useMemo(() => ({ audio: recentFiles(clips.media, 'audio'), video: recentFiles(clips.media, 'video') }), [clips.media]);
  const blocked = disabled || Boolean(clips.uploading);
  const canFit = range && range.frames >= CLIP_MIN_FRAMES && mode !== 'insert';
  const close = () => panel.current?.hidePopover();

  // A top-layer panel escapes the timeline's horizontal scrolling and works in fullscreen.
  useLayoutEffect(() => {
    const box = panel.current, button = anchor.current;
    if (!box || !button || !kind || blocked) { close(); return; }
    if (!box.matches(':popover-open')) {
      box.showPopover();
      // Route Escape and Delete to the menu while a timeline clip is selected.
      // Focus the first audition or the active placement choice for keyboard use.
      box.querySelector<HTMLButtonElement>('.vi-effect-grid button, .vi-media-modes [aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    const position = () => {
      const rect = button.getBoundingClientRect(), inset = 10;
      const above = rect.top - inset, below = innerHeight - rect.bottom - inset;
      box.style.maxHeight = `${Math.max(100, Math.max(above, below) - 7)}px`;
      box.style.left = `${Math.max(inset, Math.min(rect.left, innerWidth - box.offsetWidth - inset))}px`;
      box.style.top = `${above > below ? rect.top - box.offsetHeight - 7 : rect.bottom + 7}px`;
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [kind, blocked, canFit, recent]);

  function where(next: ClipMode, pause: boolean): Placement {
    const at = pause ? pauseAndReadPosition() : readPosition();
    if (next !== 'insert' && fit && range && range.frames >= CLIP_MIN_FRAMES) {
      seek(range.start);
      return { position: range.start, mode: next, limit: range.frames };
    }
    return { position: at, mode: next };
  }
  function choose() {
    placement.current = kind === 'video' ? where(mode, true) : { position: pauseAndReadPosition(), mode: 'mix' };
    close();
    input.current?.click();
  }
  function reuse(item: ClipMedia, next = mode) {
    const target = item.kind === 'audio' ? { position: readPosition(), mode: 'mix' as const, limit: undefined } : where(next, false);
    close(); onChoose();
    clips.onPlaceMedia(item.id, target.position, target.mode, target.limit);
  }
  function effect(item: Effect) {
    const at = readPosition(), file = cues.file(item);
    close(); onChoose();
    clips.onAddEffect(file, at, id => {
      if (!muted) cues.play(item, playing ? id : undefined, playing ? playbackRate : 1);
    });
  }
  useQuickShortcut(blocked, key => {
    if (kind === 'video' && (key !== 'v' || mode !== 'cover')) return false;
    if (kind === 'audio' && key === 'v') return false;
    const item = EFFECTS[Number(key) - 5];
    if (item) effect(item);
    else if (key === 'v' && recent.video[0]) reuse(recent.video[0], 'cover');
    else if (key === 'a' && recent.audio[0]) reuse(recent.audio[0]);
    else return false;
    return true;
  }, panel);

  return <>
    {(['audio', 'video'] as const).map(type => {
      const sound = type === 'audio', Icon = sound ? AudioLines : Clapperboard;
      const name = sound ? '효과음' : '영상 덮기';
      return <button key={type} type="button" className="vi-loop-button vi-clip-add" disabled={blocked}
        aria-label={name} aria-haspopup="dialog" aria-expanded={kind === type} aria-controls={id}
        title={sound ? `효과음·음악 추가 · ${ALT}+5~8로 효과음 바로 넣기` : `화면 덮기·끼워 넣기 · ${ALT}+V로 최근 영상 덮기`}
        onClick={event => { anchor.current = event.currentTarget; setKind(type); }}>
        <Icon size={15} aria-hidden="true"/><span>{name}</span><ChevronDown className="vi-clip-chevron" size={12} aria-hidden="true"/>
      </button>;
    })}
    <input ref={input} type="file" accept={kind === 'video' ? 'video/*' : 'audio/*,video/*'} multiple={!canFit || !fit || kind !== 'video'} hidden
      onChange={event => {
        const files = [...event.target.files ?? []], target = placement.current;
        event.target.value = ''; placement.current = null;
        if (!target || !files.length || blocked) return;
        onChoose(); clips.onAddFiles(files, target.position, target.mode, target.limit);
      }}/>
    <div ref={panel} id={id} popover="auto" role="dialog" className="vi-media-popover" aria-label={kind === 'audio' ? '효과음과 음악' : '영상 놓기'}
      data-quick-open={Boolean(kind)} onToggle={event => { if (!event.currentTarget.matches(':popover-open')) setKind(null); }}>
      {kind && <>
        <div className="vi-media-heading">
          <strong>{kind === 'audio' ? '효과음과 음악' : '영상 놓기'}</strong>
          <time>{kind === 'video' && canFit && fit ? range.label : label}</time>
          <button type="button" aria-label="클립 메뉴 닫기" onClick={close}><X size={15}/></button>
        </div>
        {kind === 'audio' ? <div className="vi-effect-grid">
          {EFFECTS.map((item, index) => <div key={item.id}>
            <button type="button" aria-label={`${item.label} 미리 듣기`} title="미리 듣기" onClick={() => cues.play(item)}><Play size={13} fill="currentColor"/></button>
            <button type="button" aria-label={`${item.label} 효과음 추가`} aria-keyshortcuts={`Alt+${index + 5}`} title={`현재 위치에 ${item.label} 추가 · ${duration(item.frames)}`} onClick={() => effect(item)}>
              {item.label}<kbd>{ALT} {index + 5}</kbd><Plus size={14}/>
            </button>
          </div>)}
        </div> : <>
          <div className="vi-media-modes" role="group" aria-label="영상 놓는 방식">
            {MODES.map(([value, name, help]) => <button key={value} type="button" aria-pressed={mode === value} title={help} onClick={() => setMode(value)}>{name}</button>)}
          </div>
          <p>{MODES.find(([value]) => value === mode)?.[2]}</p>
          {canFit && <label className="vi-media-limit"><input type="checkbox" checked={fit} onChange={event => setFit(event.target.checked)}/>선택 구간에만 덮기 · {duration(range.frames)}</label>}
        </>}
        <button type="button" className="vi-media-choose" onClick={choose}>
          {kind === 'audio' ? <FileAudio size={16}/> : <FileVideo size={16}/>}
          {kind === 'audio' ? '내 효과음·음악 파일' : '내 영상 파일 선택'}
        </button>
        {recent[kind].length > 0 && <div className="vi-media-recent">
          <strong>최근 가져온 파일</strong>
          {recent[kind].map((item, index) => <button type="button" key={item.id} title={`${item.name} · ${duration(item.durationFrames)}`} onClick={() => reuse(item)}>
            <Plus size={14}/><span>{item.name}</span><small>{duration(item.durationFrames)}</small>
            {!index && (kind === 'audio' || mode === 'cover') && <kbd>{ALT} {kind === 'audio' ? 'A' : 'V'}</kbd>}
          </button>)}
        </div>}
      </>}
    </div>
  </>;
}
