import { useMemo } from 'react';
import type { PointerEvent, RefObject } from 'react';
import type { ClipMedia } from '../../../../packages/core/types';
import { anchorInSequence, buildSequence } from '../../../../packages/core/clip-sequence.mjs';
import { dragClip, dragInsert, isInsert, pointsInSequence, type ClipChange, type ClipDragMode, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import type { TimelineAxis } from '../timelineAxis';
import { dragMode, useTimelineDrag } from './useTimelineDrag';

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

/** Pointer handling shared by laid clips and inserts. `root` spans the whole timeline. `onClick` gets the pressed joined frame. */
export function useClipDrag(root: RefObject<HTMLElement | null>, { clips, media, axis, position, snapFrames, disabled, onSelect, onDraft, onChange }: ClipDragProps, onClick?: (position: number) => void) {
  const drag = useTimelineDrag<ClipChange>(root, { frames: axis.frames, onDraft, onChange, onClick });
  const lengths = useMemo(() => new Map(media.map(item => [item.id, item.durationFrames])), [media]);

  /** The rules for one drag, measured on the timeline as it is when the drag begins. */
  function rules(clip: ResolvedClip, mode: ClipDragMode): (delta: number, threshold: number) => ClipChange {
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
  function begin(event: PointerEvent<HTMLElement>, clip: ResolvedClip) {
    if (event.button !== 0 || drag.isDragging()) return;
    event.stopPropagation();
    onSelect(clip.id);
    if (!disabled) drag.begin(event, clip.id, rules(clip, dragMode(event)));
  }
  return (clip: ResolvedClip) => ({ onPointerDown: (event: PointerEvent<HTMLElement>) => begin(event, clip), ...drag.events });
}
