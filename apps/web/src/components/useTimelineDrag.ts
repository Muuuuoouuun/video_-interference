import { useEffect, useRef } from 'react';
import type { PointerEvent, RefObject } from 'react';

const SNAP_PIXELS = 8, CLICK_PIXELS = 3;
export type DragMode = 'move' | 'start' | 'end';

interface Options<Change> {
  /** Frames across the full width of `root`. */
  frames: number;
  /** A change being dragged; null puts the bar back. */
  onDraft: (id: string, change: Change | null) => void;
  onChange: (id: string, change: Change) => void;
  /** A press without a movement, with the frame under the pointer. */
  onClick?: (position: number, id: string) => void;
}
interface Drag<Change> { id: string; pointerId: number; target: HTMLElement; startX: number; latestX: number; left: number; width: number; moved: boolean; change: (delta: number, threshold: number) => Change }

/** Which part of a bar was pressed: an edge is marked with `data-edge`. */
export const dragMode = (event: PointerEvent<HTMLElement>): DragMode => (event.target as HTMLElement).dataset.edge as 'start' | 'end' | undefined ?? 'move';

/**
 * Dragging bars along a timeline: clips, captions, speed changes. `root` spans the whole width. The rules of a drag
 * get the distance in frames and how close, in frames, an edge sticks to something.
 */
export function useTimelineDrag<Change>(root: RefObject<HTMLElement | null>, options: Options<Change>) {
  const drag = useRef<Drag<Change> | null>(null), animation = useRef<number | null>(null), actions = useRef(options);
  actions.current = options;

  function changeOf(active: Drag<Change>) {
    const { frames } = actions.current;
    return active.change(Math.round((active.latestX - active.startX) / active.width * frames), SNAP_PIXELS / active.width * frames);
  }
  function finish(commit: boolean) {
    const active = drag.current;
    drag.current = null;
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    if (!active) return;
    if (active.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId);
    if (!active.moved) { if (commit) actions.current.onClick?.(Math.round((active.startX - active.left) / active.width * actions.current.frames), active.id); return; }
    // Measured before the draft is dropped: a trimmed insert changes the scale only once it is let go.
    const change = changeOf(active);
    actions.current.onDraft(active.id, null);
    if (commit) actions.current.onChange(active.id, change);
  }
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    const cancel = () => finishRef.current(false);
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return;
      event.preventDefault(); event.stopPropagation(); cancel();
    };
    window.addEventListener('blur', cancel); window.addEventListener('keydown', escape, true);
    return () => { window.removeEventListener('blur', cancel); window.removeEventListener('keydown', escape, true); cancel(); };
  }, []);

  function begin(event: PointerEvent<HTMLElement>, id: string, change: Drag<Change>['change']) {
    const bounds = root.current?.getBoundingClientRect();
    if (drag.current || !bounds?.width) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id, pointerId: event.pointerId, target: event.currentTarget, startX: event.clientX, latestX: event.clientX, left: bounds.left, width: bounds.width, moved: false, change };
  }
  function move(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (!(event.buttons & 1)) { finish(false); return; }
    active.latestX = event.clientX;
    active.moved ||= Math.abs(active.latestX - active.startX) >= CLICK_PIXELS;
    if (!active.moved || animation.current !== null) return;
    animation.current = requestAnimationFrame(() => {
      animation.current = null;
      if (drag.current) actions.current.onDraft(drag.current.id, changeOf(drag.current));
    });
  }
  function end(event: PointerEvent<HTMLElement>, commit: boolean) {
    if (drag.current?.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (commit) drag.current.latestX = event.clientX;
    finish(commit);
  }
  return {
    begin, isDragging: () => Boolean(drag.current),
    events: { onPointerMove: move, onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, true), onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, false), onLostPointerCapture: (event: PointerEvent<HTMLElement>) => end(event, false) },
  };
}
