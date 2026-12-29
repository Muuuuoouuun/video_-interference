import { useEffect, useMemo, useRef } from 'react';
import type { PointerEvent, RefObject } from 'react';
import type { ClipMedia } from '../../../../packages/core/types';
import { anchorInSequence, buildSequence } from '../../../../packages/core/clip-sequence.mjs';
import { dragClip, dragInsert, isInsert, pointsInSequence, type ClipChange, type ClipDragMode, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import type { TimelineAxis } from '../timelineAxis';

const SNAP_PIXELS = 8, CLICK_PIXELS = 3;

export interface ClipDragProps {
  /** Every clip of the version, laid and inserted, in joined timeline frames. */
  clips: ResolvedClip[];
  media: ClipMedia[];
  selectedId: string | null;
  draggingId: string | null;
  axis: TimelineAxis;
  /** The playhead on the joined timeline. */
  position: number;
  /** Version frames a dragged edge sticks to besides other clips: usually review markers. */
  snapFrames: number[];
  disabled: boolean;
  onSelect: (id: string) => void;
  /** A change being dragged; null puts the clip back. */
  onDraft: (id: string, change: ClipChange | null) => void;
  onChange: (id: string, change: ClipChange) => void;
}
interface Drag { pointerId: number; target: HTMLElement; clip: ResolvedClip; mode: ClipDragMode; startX: number; latestX: number; left: number; width: number; moved: boolean; change: (delta: number, threshold: number) => ClipChange }

/** Pointer handling shared by laid clips and inserts. `root` spans the whole timeline. `onClick` gets the pressed joined frame. */
export function useClipDrag(root: RefObject<HTMLElement | null>, { clips, media, axis, position, snapFrames, disabled, onSelect, onDraft, onChange }: ClipDragProps, onClick?: (position: number) => void) {
  const drag = useRef<Drag | null>(null);
  const animation = useRef<number | null>(null);
  const lengths = useMemo(() => new Map(media.map(item => [item.id, item.durationFrames])), [media]);
  const actions = useRef({ onDraft, onChange, onClick, frames: axis.frames });
  actions.current = { onDraft, onChange, onClick, frames: axis.frames };

  /** The rules for one drag, measured on the timeline as it is when the drag begins. */
  function rules(clip: ResolvedClip, mode: ClipDragMode): Drag['change'] {
    const { sequence } = axis, mediaFrames = lengths.get(clip.mediaId) ?? clip.frameOut - clip.frameIn;
    const edges = [position, ...clips.flatMap(item => item.id === clip.id ? [] : [item.frameIn, item.frameOut])];
    if (!isInsert(clip)) {
      const points = [0, sequence.frames, ...edges, ...pointsInSequence(sequence, snapFrames)];
      return (delta, threshold) => {
        const patch = dragClip(clip, mediaFrames, mode, delta, { durationFrames: sequence.frames, points, threshold });
        return { patch: patch.startFrame === undefined ? patch : { ...patch, ...anchorInSequence(sequence, patch.startFrame) }, beside: null };
      };
    }
    // A moving insert is out of the timeline until it is let go, so everything behind it counts as closed up.
    const without = buildSequence(sequence.baseFrames, sequence.gaps.filter(gap => gap.id !== clip.id)), length = clip.frameOut - clip.frameIn;
    const closed = (frame: number) => frame >= clip.frameOut ? frame - length : Math.min(frame, clip.frameIn);
    const points = [0, without.frames, ...edges.map(closed), ...pointsInSequence(without, snapFrames)];
    return (delta, threshold) => dragInsert(clip, mediaFrames, mode, delta, { sequence: without, points, threshold });
  }
  function changeOf(active: Drag) {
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
    if (!active.moved) { if (commit) actions.current.onClick?.(Math.round((active.startX - active.left) / active.width * actions.current.frames)); return; }
    // Measured before the draft is dropped: a trimmed insert changes the scale only once it is let go.
    const change = changeOf(active);
    actions.current.onDraft(active.clip.id, null);
    if (commit) actions.current.onChange(active.clip.id, change);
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

  function begin(event: PointerEvent<HTMLElement>, clip: ResolvedClip) {
    if (event.button !== 0 || drag.current) return;
    event.stopPropagation();
    onSelect(clip.id);
    const bounds = root.current?.getBoundingClientRect();
    if (disabled || !bounds?.width) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const mode = (event.target as HTMLElement).dataset.edge as 'start' | 'end' | undefined ?? 'move';
    drag.current = { pointerId: event.pointerId, target: event.currentTarget, clip, mode, startX: event.clientX, latestX: event.clientX, left: bounds.left, width: bounds.width, moved: false, change: rules(clip, mode) };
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
      if (drag.current) actions.current.onDraft(drag.current.clip.id, changeOf(drag.current));
    });
  }
  function end(event: PointerEvent<HTMLElement>, commit: boolean) {
    if (drag.current?.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (commit) drag.current.latestX = event.clientX;
    finish(commit);
  }
  return (clip: ResolvedClip) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => begin(event, clip), onPointerMove: move,
    onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, true), onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, false), onLostPointerCapture: (event: PointerEvent<HTMLElement>) => end(event, false),
  });
}
