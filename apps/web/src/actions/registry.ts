import { useEffect, useRef, useSyncExternalStore } from 'react';
import { shortcutKey } from '../../../../packages/core/shortcut-key.mjs';

export type ActionGroup = 'play' | 'view' | 'feedback' | 'edit' | 'clip' | 'draw' | 'app';

/**
 * Who is asked first when several could take the same key: what is chosen on the timeline, then the editing tools, the
 * player, the feedback list and the app. Drawing tools still listen before all of these (OverlayEditor), and so does
 * the control that has the focus.
 */
export const LAYERS = { selection: 50, edit: 40, player: 30, list: 20, app: 10 } as const;
export type ActionLayer = keyof typeof LAYERS;

/** One thing a person can do. Buttons, keys, the command palette, menus and the help all read the same entry. */
export interface Action {
  /** Stable and unique: 'clip.split'. */
  id: string;
  group: ActionGroup;
  /** What a button, a menu and the palette call it. */
  label: string;
  /** Actions with the same row share one line of the help, such as the previous and the next frame. */
  row?: string;
  /** 'space', 'shift+arrowleft', 'mod+z', '?'. See chordOf. */
  keys?: readonly string[];
  /** A held key repeats it. */
  repeat?: boolean;
  /** False: not offered here and now, and its key goes on to the next layer. */
  when?: (event?: KeyboardEvent) => boolean;
  /** For things that are on or off. */
  pressed?: () => boolean;
  run: (event?: KeyboardEvent) => void;
}

interface Owner { level: number; read: () => readonly Action[] }
const owners: Owner[] = [], listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) listener(); };

/** Shift counts only where it does not already make another character: '?' and '+' stay '?' and '+'. */
export function chordOf(event: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>): string {
  const key = event.code === 'Space' ? 'space' : shortcutKey(event), shift = event.shiftKey && (key.length > 1 || /[a-z0-9]/.test(key));
  return `${event.metaKey || event.ctrlKey ? 'mod+' : ''}${event.altKey ? 'alt+' : ''}${shift ? 'shift+' : ''}${key}`;
}

const TYPING = 'input, textarea, select, audio, video, [contenteditable], [role="textbox"], dialog, [role="dialog"]';
/** Text fields and dialogs keep their keys. Space and Enter press the focused button; a slider handle has nothing to press. */
function belongsToFocus(event: KeyboardEvent) {
  const target = event.target instanceof Element ? event.target : null;
  if (target?.closest(TYPING) || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return true;
  return (event.code === 'Space' || event.key === 'Enter') && Boolean(target?.closest('button:not([role="slider"]), summary'));
}

function onKeyDown(event: KeyboardEvent) {
  if (event.defaultPrevented || belongsToFocus(event)) return;
  const chord = chordOf(event);
  for (const owner of owners) for (const action of owner.read()) {
    if (!action.keys?.includes(chord) || event.repeat && !action.repeat || action.when && !action.when(event)) continue;
    event.preventDefault(); action.run(event);
    return;
  }
}

/** Offers these actions while the component is on screen. The newest closures always run, so nothing has to be memoized. */
export function useActions(layer: ActionLayer, actions: readonly Action[]) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const owner: Owner = { level: LAYERS[layer], read: () => latest.current };
    if (!owners.length) window.addEventListener('keydown', onKeyDown);
    owners.push(owner); owners.sort((a, b) => b.level - a.level);
    return () => { owners.splice(owners.indexOf(owner), 1); if (!owners.length) window.removeEventListener('keydown', onKeyDown); notify(); };
  }, [layer]);
  // A button elsewhere follows whether this is possible or switched on. Costs nothing while nobody asks.
  useEffect(() => { if (listeners.size) notify(); });
}

/** Everything on offer, the most specific first. For the palette, menus and the help. */
export const listActions = (): Action[] => owners.flatMap(owner => owner.read());
export const findAction = (id: string) => listActions().find(action => action.id === id);
export function runAction(id: string) { const action = findAction(id); if (action && action.when?.() !== false) action.run(); }

/** For a button outside the component that owns the action. */
export function useAction(id: string) {
  const state = useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => { const action = findAction(id); return action ? `${action.when?.() !== false}|${action.pressed?.() ?? ''}|${action.label}` : ''; },
    () => '',
  );
  const [enabled, pressed, ...label] = state.split('|');
  return { label: label.join('|'), enabled: enabled === 'true', pressed: pressed === '' ? undefined : pressed === 'true', run: () => runAction(id) };
}
