import { useRef } from 'react';
import { Clapperboard, Film, Image, Music, Volume2 } from 'lucide-react';
import { isInsert, layoutClipLanes, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import { added, time } from '../format';
import { ALT } from '../platform';
import { axisPercent } from '../timelineAxis';
import { useClipDrag, type ClipDragProps } from './useClipDrag';
import './TimelineClips.css';

/** An effect is a sound like music, but it is looked for by another name. */
const KINDS = { video: { name: '영상', Icon: Clapperboard }, audio: { name: '음악', Icon: Music }, image: { name: '이미지', Icon: Image }, effect: { name: '효과음', Icon: Volume2 } };
const kindOf = (clip: ResolvedClip) => clip.effect ? 'effect' : clip.kind;

const HINT = `양 끝을 드래그해 자르기 · ${ALT} + ← → 1프레임 · S 나누기 · Delete 지우기`;

/** Laid music and video as bars under the filmstrip. Drag to move, drag an edge to trim; the player follows live. */
export function ClipLanes({ label, ...props }: ClipDragProps & { /** Time shown for a joined frame. */ label: (position: number) => string }) {
  const { clips, selectedId, draggingId, axis, disabled, onSelect } = props;
  const root = useRef<HTMLDivElement>(null), dragEvents = useClipDrag(root, props);
  // A clip keeps its row while it is dragged, so the bar never jumps away from the pointer.
  const lanes = useRef<ReturnType<typeof layoutClipLanes>>([]);
  if (!draggingId) lanes.current = layoutClipLanes(clips.filter(clip => !isInsert(clip)));
  const byId = new Map(clips.map(clip => [clip.id, clip]));
  return <div className="vi-clip-lanes" ref={root} role="group" aria-label="얹은 소리와 영상, 이미지">
    {lanes.current.map((lane, index) => <div className="vi-clip-lane" key={`${lane.kind}-${index}`} data-kind={lane.kind}>
      {lane.clips.map(({ id }) => {
        const clip = byId.get(id);
        if (!clip) return null;
        const range = `${label(clip.frameIn)}–${label(clip.frameOut)}`, dragging = draggingId === id, kind = kindOf(clip), { name, Icon } = KINDS[kind];
        return <div key={id} className="vi-clip" role="button" tabIndex={disabled ? -1 : 0} data-kind={kind} data-selected={selectedId === id} data-dragging={dragging}
          aria-pressed={selectedId === id} aria-label={`${name} 클립 ${clip.name}, ${range}`}
          title={`${clip.name} · ${range}\n드래그해 옮기기 · ${HINT}`}
          style={{ left: axisPercent(axis, clip.frameIn), width: axisPercent(axis, clip.frameOut - clip.frameIn) }}
          {...dragEvents(clip)}
          onKeyDown={event => { if (event.key !== 'Enter' || event.nativeEvent.isComposing) return; event.preventDefault(); event.stopPropagation(); onSelect(id); }}>
          <Icon size={12} aria-hidden="true"/>
          <span className="vi-clip-name">{dragging ? range : clip.name}</span>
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
