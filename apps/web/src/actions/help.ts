import { ALT, MOD } from '../platform';
import type { Action, ActionGroup } from './registry';

export const GROUP_TITLES: Record<ActionGroup, string> = {
  play: '영상과 시간', view: '영상 확대와 보기', feedback: '피드백', edit: '빠른 편집 (렌더 없음)', clip: '얹은 얹은 클립을 선택했을 때', draw: '그림 영역', app: '앱',
};
const NAMES: Record<string, string> = { mod: MOD, alt: ALT, shift: 'Shift', space: 'Space', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', delete: 'Delete', backspace: 'Backspace', escape: 'Esc', enter: 'Enter', home: 'Home', end: 'End', f2: 'F2', '-': '−' };

/** 'mod+shift+z' as it stands on the keyboard. */
export const keyText = (chord: string) => (chord === '+' ? ['+'] : chord.split('+')).map(part => NAMES[part] ?? part.toUpperCase()).join(' + ');

export type HelpRow = readonly [keys: string, label: string];
/** One line per action, or per row that several share: '← / →' for the previous and the next frame. */
export function helpRows(actions: readonly Action[], group: ActionGroup): HelpRow[] {
  const rows = new Map<string, string[]>();
  for (const { group: own, keys = [], row, label } of actions) {
    if (own !== group || !keys.length) continue;
    const name = row ?? label, shown = row ? keys.slice(0, 1) : keys, known = rows.get(name) ?? [];
    rows.set(name, [...known, ...shown.map(keyText).filter(text => !known.includes(text))]);
  }
  return [...rows].map(([label, keys]) => [keys.length > 4 ? `${keys[0]} – ${keys.at(-1)}` : keys.join(' / '), label] as const);
}
