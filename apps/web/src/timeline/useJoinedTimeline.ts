import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Version } from '../../../../packages/core/types';
import { anchorInSequence, fromSequence } from '../../../../packages/core/clip-sequence.mjs';
import { clipSequence, isInsert, layoutClipLanes, placeClip, resolveClips, type ClipChange, type ClipPatch, type ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import { added, time as timecode } from '../format';
import { axisLabels, type TimelineAxis } from '../timelineAxis';
import type { ClipWorkspace } from '../useTimelineClips';
import { clamp } from '../workspace/input';

const EMPTY_CLIPS: ResolvedClip[] = [];
/** Matches TimelineClips.css: one lane, its gap, and the settings row. More lanes than this scroll. */
const CLIP_LANE_HEIGHT = 26, CLIP_VISIBLE_LANES = 4;
export const CLIP_BAR_HEIGHT = 36;

export interface JoinedTimelineOptions { clips: ClipWorkspace | undefined; versions: Version[]; version: Version; durationFrames: number }

/** The version's scenes and everything inserted between them as one line: where a frame, a clip and an edge stand on it. */
export function useJoinedTimeline({ clips, versions, version, durationFrames }: JoinedTimelineOptions) {
  const [clipDraft, setClipDraft] = useState<({ id: string } & ClipChange) | null>(null);
  // A start frame only means something together with the version it was chosen on.
  const onThisVersion = useCallback((patch: ClipPatch): ClipPatch => patch.startFrame === undefined ? patch : { ...patch, versionId: version.id }, [version.id]);
  const laidClips = useMemo(() => clips?.items.length ? resolveClips(clipDraft && clips.items.some(clip => clip.id === clipDraft.id) ? placeClip(clips.items, clipDraft.id, onThisVersion(clipDraft.patch), clipDraft.beside) : clips.items, clips.media, versions, version) : EMPTY_CLIPS, [clips?.items, clips?.media, clipDraft, versions, version, onThisVersion]);
  const draggedClipId = clipDraft && (clipDraft.patch.startFrame !== undefined || clipDraft.patch.durationFrames !== undefined) ? clipDraft.id : null;
  const gapKey = laidClips.filter(isInsert).map(clip => `${clip.id}:${clip.insertAt}:${clip.frameOut - clip.frameIn}`).join();
  const sequence = useMemo(() => clipSequence(durationFrames, laidClips), [durationFrames, gapKey]);
  // The scale waits while an insert is trimmed; otherwise its edge would run away from the pointer.
  const axisFrames = useRef(sequence.frames);
  if (!draggedClipId || !sequence.gaps.some(gap => gap.id === draggedClipId)) axisFrames.current = sequence.frames;
  const shownFrames = axisFrames.current;
  const axis = useMemo<TimelineAxis>(() => ({ sequence, frames: shownFrames }), [sequence, shownFrames]);
  const labels = useMemo(() => axisLabels(axis), [axis]);
  /** Scene time, plus how far into an insert that is: inserted seconds never renumber the scenes feedback points at. */
  const positionLabel = useCallback((at: number) => { const { frame: scene, index, offset } = fromSequence(sequence, at); return index < 0 ? timecode(scene) : `${timecode(scene)} ${added(offset)}`; }, [sequence]);
  const boundaryLabel = useCallback((at: number) => at >= sequence.frames && sequence.gaps.at(-1)?.at !== durationFrames ? timecode(durationFrames) : positionLabel(at), [durationFrames, positionLabel, sequence]);

  const laneClips = useMemo(() => laidClips.filter(clip => !isInsert(clip)), [laidClips]);
  const clipLaneCount = useMemo(() => draggedClipId ? null : layoutClipLanes(laneClips).length, [laneClips, draggedClipId]);
  const clipLanes = useRef(0);
  if (clipLaneCount !== null) clipLanes.current = Math.min(CLIP_VISIBLE_LANES, clipLaneCount);
  const clipRows = Boolean(clips && (clips.items.length || clips.uploading));
  const clipLanesHeight = clipLanes.current ? clipLanes.current * CLIP_LANE_HEIGHT + 2 : 0;
  const draftClip = useCallback((id: string, change: ClipChange | null) => setClipDraft(change ? { id, ...change } : null), []);
  const changeClip = (id: string, { patch, beside }: ClipChange) => { setClipDraft(null); clips?.onChange(id, onThisVersion(patch), beside); };
  const nudgeClip = (id: string, frames: number) => {
    const clip = laidClips.find(item => item.id === id);
    if (!clip) return;
    if (clip.insertAt !== undefined) { const startFrame = clamp(clip.insertAt + frames, 0, durationFrames); if (startFrame !== clip.insertAt) changeClip(id, { patch: { startFrame }, beside: null }); return; }
    const start = clamp(clip.frameIn + frames, 0, sequence.frames - 1);
    if (start !== clip.frameIn) changeClip(id, { patch: anchorInSequence(sequence, start), beside: null });
  };
  useEffect(() => { setClipDraft(null); }, [version.id]);
  return {
    laidClips, laneClips, sequence, axis, labels, shownFrames, positionLabel, boundaryLabel,
    /** The clip that is moved or trimmed right now. */
    draggedClipId, draftClip, commitDraft: () => { if (clipDraft) changeClip(clipDraft.id, clipDraft); }, changeClip, nudgeClip,
    clipRows, clipLanesHeight,
  };
}
export type JoinedTimeline = ReturnType<typeof useJoinedTimeline>;
