import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DraftEdit, SourceRange } from '../../../../packages/core/types';
import { jointSide } from '../../../../packages/core/edit-timeline.mjs';
import { isShownAt, type TimelineJoint } from '../../../../packages/core/live-version.mjs';
import type { JointDraft } from '../components/EditLanes';
import { inspects } from '../components/EditTools';
import { useQuickEdit } from '../components/useQuickEdit';
import type { Player } from '../player/usePlayer';
import type { WorkspaceInput } from '../workspace/input';
import type { JoinedTimeline } from './useJoinedTimeline';

/** Matches EditLanes.css. */
const EDIT_LANE_HEIGHT = 22, EDIT_VISIBLE_LANES = 4;
type Input = Pick<WorkspaceInput, 'version' | 'asset' | 'frame' | 'durationFrames' | 'safeIn' | 'safeOut' | 'hasActiveRange' | 'annotationsReadOnly' | 'editingLocked' | 'selectedCommentId' | 'compareVersion' | 'clips' | 'drafts' | 'history'>;
/** Quick edits on this timeline: the tools, what is chosen, what is being dragged, and what a press on the picture means. */
export function useEditing({ version, asset, frame, durationFrames, safeIn, safeOut, hasActiveRange, annotationsReadOnly, editingLocked, selectedCommentId, compareVersion, clips, drafts, history }: Input, { sequence }: Pick<JoinedTimeline, 'sequence'>, snapFrames: number[], compact: boolean, player: Player) {
  const { videoRef, playing, mediaError, insertHere, pauseAndReadFrame, seekFrame, togglePlayback } = player;
  const editRange = useMemo<SourceRange | null>(() => hasActiveRange ? { frameIn: safeIn, frameOut: safeOut } : null, [hasActiveRange, safeIn, safeOut]);
  const inserts = useMemo(() => sequence.gaps.map(gap => gap.at), [sequence]);
  const quick = useQuickEdit({ drafts, history, version, asset, frame, range: editRange, commentId: annotationsReadOnly ? selectedCommentId : null, inserts, locked: editingLocked || mediaError, showsSound: Boolean(drafts) && !compact, readFrame: pauseAndReadFrame });
  const [editDraft, setEditDraft] = useState<{ id: string; span: SourceRange } | null>(null);
  const [jointDraft, setJointDraft] = useState<JointDraft | null>(null);
  /** A trimmed joint keeps its last picture on screen until the edit is in. */
  const trimming = useRef(false);
  const editLanesHeight = quick.lanes.length ? Math.min(EDIT_VISIBLE_LANES, quick.lanes.length) * EDIT_LANE_HEIGHT + 2 : 0;
  // One thing is chosen at a time, so Delete never means two of them.
  const selectClip = useCallback((id: string | null) => { if (id) drafts?.onSelect(null); clips?.onSelect(id); }, [clips?.onSelect, drafts?.onSelect]);
  const editActions = { selectClip, quick, frame, durationFrames, seekFrame };
  const editActionsRef = useRef(editActions);
  editActionsRef.current = editActions;
  const selectEdit = useCallback((key: string) => { editActionsRef.current.selectClip(null); editActionsRef.current.quick.onSelect(key); }, []);
  /** An edit that is out of sight comes on screen, so its values can be seen changing. */
  const openEdit = useCallback((key: string) => {
    const { quick, seekFrame } = editActionsRef.current, edit = drafts?.edits.find(item => item.key === key), here = pauseAndReadFrame();
    selectEdit(key);
    if (!edit) return;
    if (edit.type === 'cut' || edit.type === 'trim') seekFrame(quick.joints.find(item => item.edit?.key === key)?.joint.at ?? edit.at);
    else if (edit.ranges.length && !isShownAt(edit.ranges, here)) seekFrame(edit.ranges[0].frameIn);
  }, [drafts?.edits, pauseAndReadFrame, selectEdit]);
  const openJoint = useCallback((edit: DraftEdit, joint: TimelineJoint) => { editActionsRef.current.selectClip(null); editActionsRef.current.quick.onSelect(edit.key, joint); editActionsRef.current.seekFrame(joint.at); }, []);
  const trimJoint = useCallback<typeof quick.onTrim>(async (...change) => {
    trimming.current = true;
    const done = await editActionsRef.current.quick.onTrim(...change);
    trimming.current = false;
    if (!done) videoRef.current?.peek?.(null);
    return done;
  }, []);
  // While the side of a cut is pulled, the video shows the last or first picture that would stay.
  useEffect(() => {
    const moving = jointDraft && quick.joints.find(item => item.edit?.key === jointDraft.key && item.joint.at === jointDraft.at)?.joint;
    if (moving && jointDraft) videoRef.current?.peek?.(Math.max(0, jointSide(moving, jointDraft.edge, jointDraft.frames, version) - (jointDraft.edge === 'start' ? 1 : 0)));
    else if (!trimming.current) videoRef.current?.peek?.(null);
  }, [jointDraft]);
  useEffect(() => { setEditDraft(null); setJointDraft(null); }, [version.id]);
  const editPoints = useMemo(() => [frame, ...quick.parts, ...snapFrames], [frame, quick.parts, snapFrames]);
  const caption = quick.caption.open, captionShown = Boolean(caption && !playing && !insertHere && !compareVersion && (caption.id === null || isShownAt(caption.ranges, frame)));
  const picture = useMemo(() => ({ width: asset.width, height: asset.height }), [asset.width, asset.height]);
  /** A press on the video chooses the caption under it, or leaves the chosen edit; otherwise it plays and pauses. */
  const pressPicture = (point: { x: number; y: number }) => {
    const x = point.x * asset.width, y = point.y * asset.height;
    const under = playing || insertHere || !drafts || editingLocked ? undefined : version.graphics?.filter(item => isShownAt(item.ranges, frame) && x >= item.x && x < item.x + item.w && y >= item.y && y < item.y + item.h).at(-1);
    const edit = under && drafts?.edits.find(item => item.id === under.opId && item.type === 'subtitle');
    if (edit) selectEdit(edit.key);
    else if (inspects(quick)) quick.caption.onClose();
    else togglePlayback();
  };
  return { quick, range: editRange, editDraft, setEditDraft, jointDraft, setJointDraft, editLanesHeight, selectClip, selectEdit, openEdit, openJoint, trimJoint, editPoints, caption, captionShown, picture, pressPicture };
}
export type Editing = ReturnType<typeof useEditing>;
