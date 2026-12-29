import { type RefObject, useEffect, useRef } from 'react';
import { shortcutKey } from '../../../../packages/core/shortcut-key.mjs';

// Plain digits belong to version tabs. Alt/Option is reserved for instant actions.
// Option can produce a Unicode symbol, so prefer the physical key on those layouts.
export function useQuickShortcut(disabled: boolean, action: (key: string) => boolean, panel?: RefObject<HTMLElement | null>) {
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    if (disabled) return;
    const handle = (event: KeyboardEvent) => {
      if (!event.altKey || event.defaultPrevented || event.isComposing || event.repeat || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target as Element | null;
      if (target?.closest?.('input, textarea, select, audio, video, [contenteditable]')) return;
      // A menu can handle the shortcuts it displays, never a dialog underneath it.
      const dialog = target?.closest?.('dialog, [role="dialog"]') ?? document.querySelector('dialog[open], [data-quick-open="true"]');
      if (dialog && dialog !== panel?.current) return;
      const key = /^(Digit\d|Numpad\d|Key[A-Z])$/.test(event.code) ? event.code.slice(-1).toLowerCase() : shortcutKey(event);
      if (latest.current(key)) event.preventDefault();
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [disabled, panel]);
}
