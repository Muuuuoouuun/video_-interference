import { memo, useRef } from 'react';
import type { PointerEvent } from 'react';
import { Scissors } from 'lucide-react';
import type { DraftEdit, SourceRange, Version } from '../../../../packages/core/types';
import { boundaryFromSequence, endToSequence, toSequence } from '../../../../packages/core/clip-sequence.mjs';
import { dragSpan, jointLimits, type EditBar, type JointEdge } from '../../../../packages/core/edit-timeline.mjs';
import type { TimelineJoint } from '../../../../packages/core/live-version.mjs';
import { editSummary } from '../editLabels';
import { duration, time } from '../format';
import { axisLeft, axisPercent, axisSpan, type TimelineAxis } from '../timelineAxis';
import { EditIcon } from './EditIcon';
import { dragMode, useTimelineDrag } from './useTimelineDrag';
import './EditLanes.css';

export interface EditLanesProps {
  lanes: { type: DraftEdit['type']; bars: EditBar[] }[];
  axis: TimelineAxis;
  selectedKey: string | null;
  /** The stretch a bar is dragged to right now. */
  draft: { id: string; span: SourceRange } | null;
  /** Version frames an edge sticks to: the playhead, joints, markers and other bars. */
  points: number[];
  durationFrames: number;
  disabled: boolean;
  onSelect: (key: string) => void;
  /** Pressed without moving it: its scene is wanted on screen. */
  onOpen: (key: string) => void;
  onDraft: (draft: { id: string; span: SourceRange } | null) => void;
  onMove: (edit: DraftEdit, span: SourceRange) => void;
}

/** Captions, speed and sound changes as bars under the scenes. Drag one to move it, drag an edge to change its length. */
export const EditLanes = memo(function EditLanes({ lanes, axis, selectedKey, draft, points, durationFrames, disabled, onSelect, onOpen, onDraft, onMove }: EditLanesProps) {
  const root = useRef<HTMLDivElement>(null);
  const edits = useRef(new Map<string, DraftEdit>());
  const drag = useTimelineDrag<SourceRange>(root, {
    frames: axis.frames, onDraft: (id, span) => onDraft(span ? { id, span } : null),
    onChange: (id, span) => { const edit = edits.current.get(id); if (edit && (span.frameIn !== edit.ranges[0]?.frameIn || span.frameOut !== edit.ranges[0]?.frameOut)) onMove(edit, span); },
    onClick: (_, id) => { const edit = edits.current.get(id); if (edit) onOpen(edit.key); },
  });
  function begin(event: PointerEvent<HTMLElement>, bar: EditBar) {
    if (event.button !== 0 || drag.isDragging()) return;
    event.stopPropagation(); onSelect(bar.edit.key);
    if (disabled || !bar.movable) { onOpen(bar.edit.key); return; }
    edits.current.set(bar.id, bar.edit);
    // The pointer moves over the joined timeline, the bar over scenes: an inserted video on the way counts for nothing.
    const { sequence } = axis, mode = dragMode(event), edge = mode === 'end' ? bar.frameOut : bar.frameIn, from = mode === 'end' ? endToSequence(sequence, edge) : toSequence(sequence, edge);
    const limits = [0, durationFrames, ...points, ...lanes.flatMap(lane => lane.bars.flatMap(item => item.id === bar.id ? [] : [item.frameIn, item.frameOut]))];
    drag.begin(event, bar.id, (delta, threshold) => dragSpan(bar, mode, boundaryFromSequence(sequence, from + delta) - edge, { durationFrames, points: limits, threshold }));
  }
  return <div className="vi-edit-lanes" ref={root} role="group" aria-label="자막·속도·소리 편집">
    {lanes.map((lane, index) => <div className="vi-edit-lane" key={`${lane.type}-${index}`}>
      {lane.bars.map(bar => {
        const span = draft?.id === bar.id ? draft.span : bar, summary = editSummary(bar.edit), range = `${time(span.frameIn)}–${time(span.frameOut)}`, selected = bar.edit.key === selectedKey;
        return <div key={bar.id} className="vi-clip vi-edit-bar" role="button" tabIndex={disabled ? -1 : 0} data-kind={bar.edit.type} data-selected={selected} data-dragging={draft?.id === bar.id} data-fixed={!bar.movable}
          aria-pressed={selected} aria-label={`${summary}, ${range}`} title={`${summary} · ${range}${bar.movable ? '\n드래그해 옮기기 · 양 끝을 드래그해 길이 바꾸기 · Delete 지우기' : '\n가운데 장면이 삭제되어 나뉘어 있습니다.'}`}
          style={axisSpan(axis, span.frameIn, span.frameOut)} onPointerDown={event => begin(event, bar)} {...drag.events}
          onKeyDown={event => { if (event.key !== 'Enter' || event.nativeEvent.isComposing) return; event.preventDefault(); event.stopPropagation(); onSelect(bar.edit.key); onOpen(bar.edit.key); }}>
          <EditIcon edit={bar.edit} size={12}/><span className="vi-clip-name">{draft?.id === bar.id ? range : summary}</span>
          {bar.movable ? <><i data-edge="start" aria-hidden="true"/><i data-edge="end" aria-hidden="true"/></> : null}
        </div>;
      })}
    </div>)}
  </div>;
});

export interface JointDraft { key: string; at: number; edge: JointEdge; frames: number }
interface JointProps {
  joints: { joint: TimelineJoint; edit?: DraftEdit }[];
  /** Version frames where the timeline is parted, so a side never moves past its own scene. */
  parts: number[];
  version: Pick<Version, 'timelineMap' | 'durationFrames'>;
  axis: TimelineAxis;
  selectedKey: string | null;
  /** The one joint that was pressed. Without it every joint of the chosen edit is marked. */
  place: TimelineJoint | null;
  draft: JointDraft | null;
  disabled: boolean;
  onSelect: (edit: DraftEdit, joint: TimelineJoint) => void;
  onDraft: (draft: JointDraft | null) => void;
  /** Frames the scene in front ('start') or behind ('end') gets longer (+) or shorter (−) by. */
  onTrim: (edit: DraftEdit, joint: TimelineJoint, edge: JointEdge, frames: number) => void;
}

/** Marks where scenes were taken out. Press one to look at it or bring the scene back; pull its sides to cut less or more. */
export const JointMarks = memo(function JointMarks({ joints, parts, version, axis, selectedKey, place, draft, disabled, onSelect, onDraft, onTrim }: JointProps) {
  const root = useRef<HTMLDivElement>(null);
  const held = useRef<{ edit: DraftEdit; joint: TimelineJoint; edge: JointEdge } | null>(null);
  const drag = useTimelineDrag<number>(root, {
    frames: axis.frames,
    onDraft: (key, frames) => onDraft(frames === null || !held.current ? null : { key, at: held.current.joint.at, edge: held.current.edge, frames }),
    onChange: (_, frames) => { if (held.current && frames) onTrim(held.current.edit, held.current.joint, held.current.edge, frames); },
  });
  return <div className="vi-joints" ref={root}>{joints.map(({ joint, edit }) => {
    const last = joint.at >= version.durationFrames, name = `${duration(joint.sourceOut - joint.sourceIn)} 삭제한 자리`;
    const at = last ? endToSequence(axis.sequence, joint.at) : null, left = at === null ? axisLeft(axis, joint.at) : axisPercent(axis, at);
    const limits = edit ? { start: jointLimits(joint, edit, 'start', version, parts), end: jointLimits(joint, edit, 'end', version, parts) } : { start: null, end: null };
    const selected = Boolean(edit && edit.key === selectedKey && (!place || place.sourceIn === joint.sourceIn));
    const moving = draft && edit && draft.key === edit.key && draft.at === joint.at ? draft : null, shift = moving ? moving.edge === 'start' ? moving.frames : -moving.frames : 0;
    const begin = (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !edit || drag.isDragging()) return;
      event.stopPropagation(); onSelect(edit, joint);
      const edge = (event.target as HTMLElement).dataset.edge as JointEdge | undefined, limit = edge && limits[edge];
      if (disabled || !edge || !limit) return;
      held.current = { edit, joint, edge };
      drag.begin(event, edit.key, delta => Math.max(limit.min, Math.min(limit.max, edge === 'start' ? delta : -delta)));
    };
    return <div key={`${joint.at}:${joint.sourceIn}`} className="vi-joint" role="button" tabIndex={disabled || !edit ? -1 : 0} aria-disabled={!edit} aria-pressed={selected}
      data-selected={selected} data-moving={Boolean(moving)} style={{ left }} aria-label={`${time(joint.at)} ${name}`}
      title={edit ? `${name} · 원본 ${time(joint.sourceIn)}–${time(joint.sourceOut)}\n누르면 되살리기 · 양옆을 드래그하면 자른 자리 조절` : `${name} · 앞선 버전에서 삭제했습니다.`}
      onPointerDown={begin} {...drag.events}
      onKeyDown={event => { if (event.key !== 'Enter' || event.nativeEvent.isComposing || !edit) return; event.preventDefault(); event.stopPropagation(); onSelect(edit, joint); }}>
      {limits.start ? <i data-edge="start" aria-hidden="true"/> : null}{limits.end ? <i data-edge="end" aria-hidden="true"/> : null}
      <span aria-hidden="true"><Scissors size={10}/></span>
      {moving ? <output>{moving.frames > 0 ? `${duration(moving.frames)} 되살리기` : moving.frames < 0 ? `${duration(-moving.frames)} 더 자르기` : '그대로'}</output> : null}
      {moving ? <b aria-hidden="true" data-more={moving.frames < 0} style={{ [shift < 0 ? 'right' : 'left']: '50%', width: `${Math.abs(shift) / axis.frames * 100}cqw` }}/> : null}
    </div>;
  })}</div>;
});
