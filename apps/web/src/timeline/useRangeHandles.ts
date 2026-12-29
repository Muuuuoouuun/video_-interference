import { useCallback, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { boundaryFromSequence, endToSequence, toSequence } from '../../../../packages/core/clip-sequence.mjs';
import { createTimelineRangeGesture, markTimelineRange, type TimelineRangeGesture } from '../../../../packages/core/timeline-range.mjs';
import { FPS, type Player } from '../player/usePlayer';
import { clamp, type Range, type WorkspaceInput } from '../workspace/input';
import type { JoinedTimeline } from './useJoinedTimeline';

type Drag = 'in' | 'out';
type TimelineDrag = { pointerId: number; target: HTMLElement; gesture: TimelineRangeGesture; toRange: (joined: Range) => Range };
type Input = Pick<WorkspaceInput, 'version' | 'durationFrames' | 'range' | 'safeIn' | 'safeOut' | 'hasActiveRange' | 'annotationsReadOnly' | 'editingLocked' | 'onRangeChange' | 'onRangeStart' | 'onRangeClear' | 'drafts'>;
/** The IN and OUT handles: drag, arrow keys, and the marks set at the playhead. */
export function useRangeHandles({ version, durationFrames, range, safeIn, safeOut, hasActiveRange, annotationsReadOnly, editingLocked, onRangeChange, onRangeStart, onRangeClear, drafts }: Input, { sequence, shownFrames }: Pick<JoinedTimeline, 'sequence' | 'shownFrames'>, { clock, pauseVideo, pauseAndReadFrame, setLoopRange }: Player) {
  /** The element whose width is the whole timeline. */
  const timelineRef = useRef<HTMLDivElement>(null);
  const pointerDragRef = useRef<TimelineDrag | null>(null);
  const rangeAnimationRef = useRef<number | null>(null);
  const rangeChangeRef = useRef(onRangeChange);
  rangeChangeRef.current = onRangeChange;
  useLayoutEffect(() => { if (!hasActiveRange || annotationsReadOnly || editingLocked) cancelTimelineDrag(); }, [hasActiveRange, annotationsReadOnly, editingLocked]);
  useLayoutEffect(() => { cancelTimelineDrag(); }, [version.id, durationFrames]);

  useLayoutEffect(() => {
    const timeline = timelineRef.current;
    if (!timeline) return;
    let width = timeline.clientWidth;
    const observer = new ResizeObserver(entries => {
      const next = Math.round(entries[0]?.contentRect.width ?? 0);
      if (next !== width) { width = next; cancelTimelineDrag(); }
    });
    observer.observe(timeline);
    const cancel = () => cancelTimelineDrag();
    const scroll = (event: Event) => {
      if (event.target === window || event.target instanceof Node && event.target.contains(timeline)) cancel();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !pointerDragRef.current) return;
      event.preventDefault(); event.stopPropagation(); cancel();
    };
    window.addEventListener('blur', cancel);
    window.addEventListener('resize', cancel);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      observer.disconnect(); cancel();
      window.removeEventListener('blur', cancel);
      window.removeEventListener('resize', cancel);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [version.id]);

  const markRange = useCallback((edge: 'in' | 'out') => {
    if (editingLocked || annotationsReadOnly) return;
    const here = pauseAndReadFrame();
    // Over an insert the scene in front of it is the last one before OUT.
    const next = markTimelineRange({ edge, frame: edge === 'out' && clock.gap ? Math.max(0, clock.gap.at - 1) : here, durationFrames, range: { in: safeIn, out: safeOut }, active: hasActiveRange });
    if (next) { drafts?.onSelect(null); onRangeChange(next); }
  }, [clock, drafts?.onSelect, editingLocked, annotationsReadOnly, pauseAndReadFrame, durationFrames, safeIn, safeOut, hasActiveRange, onRangeChange]);
  function dragTimeline(event: ReactPointerEvent<HTMLElement>, kind: Drag) {
    if (editingLocked || annotationsReadOnly || !hasActiveRange) { event.stopPropagation(); return; }
    if (event.button !== 0 || pointerDragRef.current) return;
    const width = timelineRef.current?.getBoundingClientRect().width;
    if (!width) return;
    event.preventDefault();
    event.stopPropagation();
    pauseVideo();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    // The handle moves over the joined timeline; the range it sets stays in version frames.
    const toRange = (joined: Range) => kind === 'in' ? { in: Math.min(boundaryFromSequence(sequence, joined.in), safeOut - 1), out: safeOut } : { in: safeIn, out: Math.max(boundaryFromSequence(sequence, joined.out), safeIn + 1) };
    pointerDragRef.current = { pointerId: event.pointerId, target: event.currentTarget, toRange,
      gesture: createTimelineRangeGesture({ edge: kind, range: { in: toSequence(sequence, safeIn), out: endToSequence(sequence, safeOut) }, startX: event.clientX, width, durationFrames: shownFrames }) };
  }

  function updateTimeline(event: ReactPointerEvent<HTMLElement>) {
    const active = pointerDragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (editingLocked || !hasActiveRange || annotationsReadOnly) { cancelTimelineDrag(); return; }
    // IN/OUT gestures belong to the handles, never the surrounding seek surface.
    event.stopPropagation();
    event.preventDefault();
    if (!(event.buttons & 1)) { cancelTimelineDrag(); return; }
    active.gesture.update(event.clientX);
    if (rangeAnimationRef.current !== null) return;
    rangeAnimationRef.current = requestAnimationFrame(() => {
      rangeAnimationRef.current = null;
      const drag = pointerDragRef.current, next = drag?.gesture.flush();
      if (drag && next) rangeChangeRef.current(drag.toRange(next));
    });
  }

  function endTimelineDrag(event: ReactPointerEvent<HTMLElement>) {
    if (pointerDragRef.current?.pointerId !== event.pointerId) return;
    cancelTimelineDrag();
  }

  function cancelTimelineDrag() {
    if (rangeAnimationRef.current !== null) cancelAnimationFrame(rangeAnimationRef.current);
    rangeAnimationRef.current = null;
    const active = pointerDragRef.current;
    pointerDragRef.current = null;
    if (active?.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId);
  }

  function finishTimelineDrag(event: ReactPointerEvent<HTMLElement>) {
    const active = pointerDragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (!editingLocked && hasActiveRange && !annotationsReadOnly) {
      active.gesture.update(event.clientX);
      const next = active.gesture.flush();
      if (next) rangeChangeRef.current(active.toRange(next));
    }
    cancelTimelineDrag();
  }

  function rangeKey(event: ReactKeyboardEvent<HTMLButtonElement>, kind: 'in' | 'out') {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || editingLocked || annotationsReadOnly || !hasActiveRange) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault(); event.stopPropagation();
    const delta = (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? FPS : 1);
    if (kind === 'in') onRangeChange({ in: clamp(safeIn + delta, 0, safeOut - 1), out: safeOut });
    else onRangeChange({ in: safeIn, out: clamp(safeOut + delta, safeIn + 1, durationFrames) });
  }

  function startRange() {
    if (editingLocked || annotationsReadOnly) return;
    const current = pauseAndReadFrame();
    drafts?.onSelect(null);
    if (onRangeStart) onRangeStart();
    else {
      const next = markTimelineRange({ edge: 'in', frame: current, durationFrames, range, active: false });
      if (next) onRangeChange(next);
    }
  }

  function clearRange() {
    if (editingLocked) return;
    cancelTimelineDrag(); setLoopRange(false); pauseVideo(); onRangeClear?.();
  }

  /** Everything a handle needs except its place and its words. */
  const handleEvents = (edge: Drag) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => dragTimeline(event, edge), onPointerMove: updateTimeline, onPointerUp: finishTimelineDrag, onPointerCancel: endTimelineDrag, onLostPointerCapture: endTimelineDrag,
    onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => rangeKey(event, edge),
  });
  return { timelineRef, handleEvents, markRange, startRange, clearRange, cancelDrag: cancelTimelineDrag };
}
export type RangeHandles = ReturnType<typeof useRangeHandles>;
