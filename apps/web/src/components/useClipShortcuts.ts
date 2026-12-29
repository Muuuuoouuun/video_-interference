import { useEffect, useRef } from 'react';
import { useActions } from '../actions/registry';
import type { ClipWorkspace } from '../useTimelineClips';

/**
 * What can be done with the selected clip. ← and → keep moving the playhead, so nudging a clip uses Alt like other editors.
 * Drawing tools listen first and stop their own keys, so Delete reaches a clip only when no drawing uses it.
 */
export function useClipShortcuts(clips: ClipWorkspace | undefined, { disabled, readPosition, onNudge }: { disabled: boolean; readPosition: () => number; onNudge: (id: string, frames: number) => void }) {
  const latest = useRef(clips);
  latest.current = clips;
  const available = Boolean(clips), id = clips?.selectedId ?? '', when = () => Boolean(clips && id && !disabled), nudge = (frames: number) => () => onNudge(id, frames);
  useActions('selection', !clips ? [] : [
    { id: 'clip.nudgeBack', group: 'clip', label: '클립 1프레임 앞으로', row: '1프레임 옮기기 (Shift: 1초)', keys: ['alt+arrowleft'], repeat: true, when, run: nudge(-1) },
    { id: 'clip.nudgeForward', group: 'clip', label: '클립 1프레임 뒤로', row: '1프레임 옮기기 (Shift: 1초)', keys: ['alt+arrowright'], repeat: true, when, run: nudge(1) },
    { id: 'clip.nudgeBackSecond', group: 'clip', label: '클립 1초 앞으로', row: '1초 옮기기', keys: ['alt+shift+arrowleft'], repeat: true, when, run: nudge(-30) },
    { id: 'clip.nudgeForwardSecond', group: 'clip', label: '클립 1초 뒤로', row: '1초 옮기기', keys: ['alt+shift+arrowright'], repeat: true, when, run: nudge(30) },
    { id: 'clip.split', group: 'clip', label: '재생 위치에서 클립 나누기', keys: ['s'], when, run: () => clips.onSplit(id, readPosition()) },
    { id: 'clip.remove', group: 'clip', label: '클립 지우기', keys: ['delete', 'backspace'], when, run: () => clips.onRemove(id) },
    { id: 'clip.deselect', group: 'clip', label: '클립 선택 해제', keys: ['escape'], when, run: () => clips.onSelect(null) },
  ]);
  useEffect(() => {
    if (!available) return;
    // A press elsewhere in the app ends the selection, so Delete never removes a clip nobody is looking at.
    const outside = (event: PointerEvent) => { if (event.target instanceof Element && !event.target.closest('.vi-workspace, .feedback')) latest.current?.onSelect(null); };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [available]);
}
