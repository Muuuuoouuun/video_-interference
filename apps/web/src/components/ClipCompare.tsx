import { useCallback, useEffect, useState } from 'react';
import { EyeOff, VolumeX } from 'lucide-react';

interface Props {
  id: string;
  audio: boolean;
  disabled: boolean;
  onCompare: (id: string | null) => void;
}

/** Hold to hear/see the mix without this layer. Never modifies the saved list. */
export function ClipCompare({ id, audio, disabled, onCompare }: Props) {
  const [held, setHeld] = useState(false);
  const hold = useCallback(() => {
    if (disabled) return;
    setHeld(true);
    onCompare(id);
  }, [disabled, id, onCompare]);
  const release = useCallback(() => {
    setHeld(false);
    onCompare(null);
  }, [onCompare]);
  useEffect(() => {
    if (disabled) return;
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'Backslash' || event.defaultPrevented || event.isComposing || event.repeat
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if ((event.target as Element)?.closest?.('input,textarea,select,audio,video,[contenteditable],[role="dialog"],dialog')) return;
      if (document.querySelector('dialog[open],[data-quick-open="true"]')) return;
      event.preventDefault();
      hold();
    };
    const up = (event: KeyboardEvent) => { if (event.code === 'Backslash') release(); };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
      release();
    };
  }, [disabled, hold, release]);
  const Icon = audio ? VolumeX : EyeOff;
  return <button className="vi-clip-compare" type="button" disabled={disabled} aria-pressed={held}
    aria-label="누르는 동안 선택 클립 빼고 비교" title="누르는 동안 이 클립만 끄고 비교합니다. (역슬래시 키)"
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      hold();
    }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
    onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); hold(); } }}
    onKeyUp={event => { if (event.key === ' ' || event.key === 'Enter') release(); }}>
    <Icon size={14}/>{held ? '비교 중' : '꾹 비교'}
  </button>;
}
