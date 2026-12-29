import { useSyncExternalStore } from 'react';

export interface PlayheadState {
  /** Frame of the version on screen; over an inserted video, the scene right behind it. */
  frame: number;
  /** The same moment on the joined timeline. */
  position: number;
  /** The inserted video under the playhead. */
  insertId: string | null;
  playing: boolean;
}
type Painter = (position: number, frame: number) => void;
export interface Playhead {
  get: () => PlayheadState;
  set: (next: PlayheadState) => void;
  subscribe: (listener: () => void) => () => void;
  /** Every presented frame while playing, outside React: move an element in place. */
  onPaint: (painter: Painter) => () => void;
  paint: Painter;
}

/** Where playback stands, for any number of rulers, lanes and labels. React hears about it about four times a second while playing. */
export function createPlayhead(state: PlayheadState = { frame: 0, position: 0, insertId: null, playing: false }): Playhead {
  const listeners = new Set<() => void>(), painters = new Set<Painter>();
  return {
    get: () => state,
    set: next => {
      if (next.frame === state.frame && next.position === state.position && next.insertId === state.insertId && next.playing === state.playing) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    onPaint: painter => { painters.add(painter); return () => { painters.delete(painter); }; },
    paint: (position, frame) => { for (const painter of painters) painter(position, frame); },
  };
}

/** Renders only when the chosen value changes: usePlayhead(playhead, at => at.playing). */
export function usePlayhead<T>(playhead: Playhead, select: (state: PlayheadState) => T): T {
  const read = () => select(playhead.get());
  return useSyncExternalStore(playhead.subscribe, read, read);
}
