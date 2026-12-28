import { useEffect, useMemo, useRef } from 'react';
import type { PointerEvent } from 'react';
import { Clapperboard, Music } from 'lucide-react';
import type { ClipMedia } from '../../../../packages/core/types';
import { dragClip, layoutClipLanes, type ClipDragMode, type ClipPatch, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import { time } from '../format';
import { ALT } from '../platform';
import './TimelineClips.css';

const SNAP_PIXELS = 8, CLICK_PIXELS = 3;

interface Props {
  clips: ResolvedClip[];
  media: ClipMedia[];
  selectedId: string | null;
  draggingId: string | null;
  frame: number;
  durationFrames: number;
  /** Frames a dragged edge sticks to besides other clips: usually review markers. */
  snapFrames: number[];
  disabled: boolean;
  onSelect: (id: string) => void;
  /** A change being dragged; null puts the clip back. */
  onDraft: (id: string, patch: ClipPatch | null) => void;
  onChange: (id: string, patch: ClipPatch) => void;
}
interface Drag { pointerId: number; target: HTMLElement; clip: ResolvedClip; mediaFrames: number; mode: ClipDragMode; startX: number; latestX: number; width: number; points: number[]; moved: boolean }

/** Laid music and video as bars under the filmstrip. Drag to move, drag an edge to trim; the player follows live. */
export function ClipLanes({ clips, media, selectedId, draggingId, frame, durationFrames, snapFrames, disabled, onSelect, onDraft, onChange }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const animation = useRef<number | null>(null);
  const lengths = useMemo(() => new Map(media.map(item => [item.id, item.durationFrames])), [media]);
  // A clip keeps its row while it is dragged, so the bar never jumps away from the pointer.
  const lanes = useRef<ReturnType<typeof layoutClipLanes>>([]);
  if (!draggingId) lanes.current = layoutClipLanes(clips);
  const byId = new Map(clips.map(clip => [clip.id, clip]));
  const actions = useRef({ onDraft, onChange, durationFrames });
  actions.current = { onDraft, onChange, durationFrames };

  function patchOf(active: Drag): ClipPatch {
    const frames = (active.latestX - active.startX) / active.width * actions.current.durationFrames;
    return dragClip(active.clip, active.mediaFrames, active.mode, Math.round(frames), { durationFrames: actions.current.durationFrames, points: active.points, threshold: SNAP_PIXELS / active.width * actions.current.durationFrames });
  }
  function finish(commit: boolean) {
    const active = drag.current;
    drag.current = null;
    if (animation.current !== null) cancelAnimationFrame(animation.current);
    animation.current = null;
    if (!active) return;
    if (active.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId);
    if (!active.moved) return;
    actions.current.onDraft(active.clip.id, null);
    if (commit) actions.current.onChange(active.clip.id, patchOf(active));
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

  function begin(event: PointerEvent<HTMLDivElement>, clip: ResolvedClip) {
    if (event.button !== 0 || drag.current) return;
    event.stopPropagation();
    onSelect(clip.id);
    const width = root.current?.getBoundingClientRect().width;
    if (disabled || !width) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const edge = (event.target as HTMLElement).dataset.edge as 'start' | 'end' | undefined;
    const points = [0, durationFrames, frame, ...snapFrames, ...clips.flatMap(item => item.id === clip.id ? [] : [item.frameIn, item.frameOut])];
    drag.current = { pointerId: event.pointerId, target: event.currentTarget, clip, mediaFrames: lengths.get(clip.mediaId) ?? clip.frameOut - clip.frameIn, mode: edge ?? 'move', startX: event.clientX, latestX: event.clientX, width, points, moved: false };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (!(event.buttons & 1)) { finish(false); return; }
    active.latestX = event.clientX;
    active.moved ||= Math.abs(active.latestX - active.startX) >= CLICK_PIXELS;
    if (!active.moved || animation.current !== null) return;
    animation.current = requestAnimationFrame(() => {
      animation.current = null;
      if (drag.current) actions.current.onDraft(drag.current.clip.id, patchOf(drag.current));
    });
  }
  function end(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    if (drag.current?.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    if (commit) drag.current.latestX = event.clientX;
    finish(commit);
  }
  return <div className="vi-clip-lanes" ref={root} role="group" aria-label="얹은 음악과 영상">
    {lanes.current.map((lane, index) => <div className="vi-clip-lane" key={`${lane.kind}-${index}`} data-kind={lane.kind}>
      {lane.clips.map(({ id }) => {
        const clip = byId.get(id);
        if (!clip) return null;
        const range = `${time(clip.frameIn)}–${time(clip.frameOut)}`, dragging = draggingId === id;
        return <div key={id} className="vi-clip" role="button" tabIndex={disabled ? -1 : 0} data-kind={clip.kind} data-selected={selectedId === id} data-dragging={dragging}
          aria-pressed={selectedId === id} aria-label={`${clip.kind === 'video' ? '영상' : '음악'} 클립 ${clip.name}, ${range}`}
          title={`${clip.name} · ${range}\n드래그해 옮기기 · 양 끝을 드래그해 자르기 · ${ALT} + ← → 1프레임 · S 나누기 · Delete 지우기`}
          style={{ left: `${clip.frameIn / durationFrames * 100}%`, width: `${(clip.frameOut - clip.frameIn) / durationFrames * 100}%` }}
          onPointerDown={event => begin(event, clip)} onPointerMove={move} onPointerUp={event => end(event, true)} onPointerCancel={event => end(event, false)} onLostPointerCapture={event => end(event, false)}
          onKeyDown={event => { if (event.key !== 'Enter' || event.nativeEvent.isComposing) return; event.preventDefault(); event.stopPropagation(); onSelect(id); }}>
          {clip.kind === 'video' ? <Clapperboard size={12} aria-hidden="true"/> : <Music size={12} aria-hidden="true"/>}
          <span className="vi-clip-name">{dragging ? range : clip.name}</span>
          <i data-edge="start" aria-hidden="true"/><i data-edge="end" aria-hidden="true"/>
        </div>;
      })}
    </div>)}
  </div>;
}
