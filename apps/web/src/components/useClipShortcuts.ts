import { useEffect, useRef } from 'react';
import { shortcutKey } from '../../../../packages/core/shortcut-key.mjs';
import type { ClipWorkspace } from '../useTimelineClips';

/**
 * Keys for the selected clip. ← and → keep moving the playhead, so nudging a clip uses Alt like other editors.
 * Drawing tools listen first and stop their own keys, so ⌘Z and Delete reach clips only when no drawing uses them.
 */
export function useClipShortcuts(clips: ClipWorkspace | undefined, { disabled, readPosition, onNudge }: { disabled: boolean; readPosition: () => number; onNudge: (id: string, frames: number) => void }) {
  const latest = useRef({ clips, disabled, readPosition, onNudge });
  latest.current = { clips, disabled, readPosition, onNudge };
  const available = Boolean(clips);
  useEffect(() => {
    if (!available) return;
    const handle = (event: KeyboardEvent) => {
      const current = latest.current, target = event.target as HTMLElement | null;
      if (!current.clips || current.disabled || event.defaultPrevented || target?.closest?.('input, textarea, select, audio, video, [contenteditable], dialog, [role="dialog"]')) return;
      const { selectedId, onUndo, onRedo, onSplit, onRemove, onSelect } = current.clips, key = shortcutKey(event);
      let action: (() => void) | undefined;
      if ((event.metaKey || event.ctrlKey) && !event.altKey) action = key === 'z' ? event.shiftKey ? onRedo : onUndo : key === 'y' ? onRedo : undefined;
      else if (!selectedId || event.metaKey || event.ctrlKey) return;
      else if (event.altKey) { if (key === 'arrowleft' || key === 'arrowright') action = () => current.onNudge(selectedId, (key === 'arrowright' ? 1 : -1) * (event.shiftKey ? 30 : 1)); }
      else if (event.repeat || event.shiftKey) return;
      else if (key === 's') action = () => onSplit(selectedId, current.readPosition());
      else if (key === 'delete' || key === 'backspace') action = () => onRemove(selectedId);
      else if (key === 'escape') action = () => onSelect(null);
      if (!action) return;
      event.preventDefault(); action();
    };
    // A press elsewhere in the app ends the selection, so Delete never removes a clip nobody is looking at.
    const outside = (event: PointerEvent) => { if (event.target instanceof Element && !event.target.closest('.vi-workspace, .feedback')) latest.current.clips?.onSelect(null); };
    window.addEventListener('keydown', handle); document.addEventListener('pointerdown', outside, true);
    return () => { window.removeEventListener('keydown', handle); document.removeEventListener('pointerdown', outside, true); };
  }, [available]);
}
