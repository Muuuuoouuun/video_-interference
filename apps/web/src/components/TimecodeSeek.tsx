import { useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { Ref } from 'react';
import { parseTimecodeInput } from '../../../../packages/core/timecode-input.mjs';
import { added, time } from '../format';

/** `offset` counts frames into an inserted video; the scene time stands still there. */
export interface TimecodeSeekHandle { open: () => void; show: (frame: number, offset: number | null) => void }
export function TimecodeSeek({ frame, offset = null, durationFrames, addedFrames = 0, locked, onReadFrame, onSeek, controlRef }: {
  frame: number; offset?: number | null; durationFrames: number; addedFrames?: number; locked: boolean; onReadFrame: () => number;
  onSeek: (frame: number) => void; controlRef?: Ref<TimecodeSeekHandle>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const errorId = useId();
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = useRef<HTMLElement>(null);
  const shownOffset = useRef<HTMLElement>(null);
  const skipBlur = useRef(false);
  const restoreFocus = useRef(false);
  const open = () => { if (!locked) { skipBlur.current = false; setError(''); setDraft(time(onReadFrame())); } };
  // Playback writes the same text node React owns; React's next differing value still replaces it.
  const write = (element: HTMLElement | null, text: string) => { const node = element?.firstChild; if (node && node.nodeValue !== text) node.nodeValue = text; };
  const show = (next: number, nextOffset: number | null) => { write(shown.current, time(next)); if (nextOffset !== null) write(shownOffset.current, added(nextOffset)); };
  useImperativeHandle(controlRef, () => ({ open, show }));
  useLayoutEffect(() => {
    if (draft !== null) { input.current?.focus(); input.current?.select(); }
    else if (restoreFocus.current) { restoreFocus.current = false; button.current?.focus({ preventScroll: true }); }
  }, [draft === null]);
  function commit(enter: boolean) {
    if (draft === null || skipBlur.current) return;
    const next = parseTimecodeInput(draft);
    if (next === null && enter) { setError('분:초 또는 초를 입력하세요.'); input.current?.select(); return; }
    skipBlur.current = true; restoreFocus.current = enter; setDraft(null); setError('');
    if (next !== null && !locked) onSeek(Math.min(next, durationFrames - 1));
  }
  return <div className="vi-timecode vi-seek-timecode">
    {draft === null ? <button ref={button} className="vi-current-time" disabled={locked} onClick={open} aria-label={`시간으로 이동 · 현재 ${time(frame)}${offset === null ? '' : ` 끼워 넣은 영상 ${added(offset)}`}`} title="클릭하여 시간 입력 (G) · 분:초 또는 초"><strong ref={shown}>{time(frame)}</strong>{offset === null ? null : <em ref={shownOffset} className="vi-time-added">{added(offset)}</em>}</button>
      : <input ref={input} aria-label="재생 위치 시간 입력" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} title="분:초 또는 초 · Enter 이동 · Esc 취소" value={draft} disabled={locked} maxLength={24} autoComplete="off" spellCheck={false}
        onChange={event => { setDraft(event.target.value); setError(''); }} onBlur={() => commit(false)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); commit(true); }
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); skipBlur.current = true; restoreFocus.current = true; setDraft(null); setError(''); }
        }}/>}<span title={addedFrames ? `끼워 넣은 영상까지 전체 ${time(durationFrames + addedFrames)}` : undefined}>/ {time(durationFrames)}{addedFrames ? ` ${added(addedFrames)}` : null}</span>
    {error ? <small id={errorId} className="vi-timecode-error" role="alert">{error}</small> : null}
  </div>;
}
