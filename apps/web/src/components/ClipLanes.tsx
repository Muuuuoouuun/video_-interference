import { useMemo, useRef } from 'react';
import { Clapperboard, Film, Music } from 'lucide-react';
import { isInsert, layoutClipLanes, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import { added, time } from '../format';
import { ALT } from '../platform';
import { axisPercent } from '../timelineAxis';
import { useClipDrag, type ClipDragProps } from './useClipDrag';
import './TimelineClips.css';

const HINT = `양 끝을 드래그해 자르기 · ${ALT} + ← → 1프레임 · S 나누기 · Delete 지우기`;

/** Laid music and video as bars under the filmstrip. Drag to move, drag an edge to trim; the player follows live. */
export function ClipLanes({ label, lanes, onReview, ...props }: ClipDragProps & {
  label: (position: number) => string;
  lanes: ReturnType<typeof layoutClipLanes>;
  onReview: (clip: ResolvedClip) => void;
}) {
  const { clips, selectedId, draggingId, axis, disabled, onSelect } = props;
  const root = useRef<HTMLDivElement>(null), dragEvents = useClipDrag(root, props);
  const byId = useMemo(() => new Map(clips.map(clip => [clip.id, clip])), [clips]);
  return <div className="vi-clip-lanes" ref={root} role="group" aria-label="얹은 음악과 영상">
    {lanes.map((lane, index) => <div className="vi-clip-lane" key={`${lane.kind}-${index}`} data-kind={lane.kind}>
      {lane.clips.map(({ id }) => {
        const clip = byId.get(id);
        if (!clip) return null;
        const range = `${label(clip.frameIn)}–${label(clip.frameOut)}`, dragging = draggingId === id;
        const caption = clip.kind === 'audio' ? clip.name.replace(/^효과음 · (.+)\.wav$/, '$1') : clip.name;
        return <div key={id} className="vi-clip" role="button" tabIndex={disabled ? -1 : 0} data-kind={clip.kind} data-selected={selectedId === id} data-dragging={dragging}
          aria-pressed={selectedId === id} aria-label={`${clip.kind === 'video' ? '영상' : '음악'} 클립 ${clip.name}, ${range}`}
          title={`${clip.name} · ${range}\n더블클릭으로 앞뒤 재생 · 드래그해 옮기기 · ${HINT}`}
          style={{ left: axisPercent(axis, clip.frameIn), width: axisPercent(axis, clip.frameOut - clip.frameIn) }}
          {...dragEvents(clip)}
          onDoubleClick={event => { event.stopPropagation(); if (!disabled) onReview(clip); }}
          onKeyDown={event => { if (event.key !== 'Enter' || event.nativeEvent.isComposing) return; event.preventDefault(); event.stopPropagation(); onSelect(id); }}>
          {clip.kind === 'video' ? <Clapperboard size={12} aria-hidden="true"/> : <Music size={12} aria-hidden="true"/>}
          <span className="vi-clip-name">{dragging ? range : caption}</span>
          <i data-edge="start" aria-hidden="true"/><i data-edge="end" aria-hidden="true"/>
        </div>;
      })}
    </div>)}
  </div>;
}

/** Inserted videos stand in the filmstrip itself, between the scenes they part. A click also moves the playhead there. */
export function InsertBlocks({ onSeek, ...props }: ClipDragProps & { onSeek: (position: number) => void }) {
  const { clips, selectedId, draggingId, axis, disabled, onSelect } = props;
  const root = useRef<HTMLDivElement>(null), dragEvents = useClipDrag(root, props, onSeek);
  return <div className="vi-inserts" ref={root} role="group" aria-label="끼워 넣은 영상">
    {clips.filter((clip): clip is ResolvedClip & { insertAt: number } => isInsert(clip)).map(clip => {
      const length = clip.frameOut - clip.frameIn, where = `${time(clip.insertAt)} ${added(length)}`, dragging = draggingId === clip.id;
      return <div key={clip.id} className="vi-clip vi-insert" role="button" tabIndex={disabled ? -1 : 0} data-kind="video" data-selected={selectedId === clip.id} data-dragging={dragging}
        aria-pressed={selectedId === clip.id} aria-label={`끼워 넣은 영상 ${clip.name}, ${where}`}
        title={`${clip.name} · ${where}\n드래그해 다른 장면 사이로 옮기기 · ${HINT}`}
        style={{ left: axisPercent(axis, clip.frameIn), width: axisPercent(axis, length) }}
        {...dragEvents(clip)}
        onKeyDown={event => { if (event.key !== 'Enter' || event.nativeEvent.isComposing) return; event.preventDefault(); event.stopPropagation(); onSelect(clip.id); onSeek(clip.frameIn); }}>
        <Film size={12} aria-hidden="true"/>
        <span className="vi-clip-name">{dragging ? where : clip.name}</span>
        <i data-edge="start" aria-hidden="true"/><i data-edge="end" aria-hidden="true"/>
      </div>;
    })}
  </div>;
}
