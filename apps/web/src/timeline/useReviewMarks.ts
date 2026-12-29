import { useCallback, useMemo, useRef } from 'react';
import { projectComment } from '../../../../packages/core/comment-projection.mjs';
import { feedbackCategory } from '../../../../packages/core/feedback-category.mjs';
import { adjacentMarkerFrame, markerAt, markerLoopRange, placeMarkers } from '../../../../packages/core/review-markers.mjs';
import type { FeedbackMarker } from '../components/TimelineMarkers';
import type { Player } from '../player/usePlayer';
import type { WorkspaceInput } from '../workspace/input';

type Input = Pick<WorkspaceInput, 'comments' | 'versions' | 'version' | 'selectedCommentId' | 'reviewMarkers' | 'frame' | 'durationFrames' | 'editingLocked' | 'hasActiveRange' | 'safeIn' | 'safeOut' | 'onSelectComment' | 'onToggleMarker' | 'onLoopMarkers'>;
/** Saved feedback and review flags on the timeline, and what a press on them does. */
export function useReviewMarks({ comments, versions, version, selectedCommentId, reviewMarkers, frame, durationFrames, editingLocked, hasActiveRange, safeIn, safeOut, onSelectComment, onToggleMarker, onLoopMarkers }: Input, player: Player) {
  const { seekFrame, seekPosition, pauseAndReadFrame, currentFrameRef, loopRange, setLoopRange } = player;
  const visibleComments = useMemo(() => {
    const authoredVersions = new Map(versions.map(item => [item.id, item]));
    return comments.map((comment, index) => ({ comment, index, projection: projectComment(comment, authoredVersions.get(comment.versionId), version) })).filter(item => item.projection.ranges.length > 0);
  }, [comments, versions, version]);
  const markers = useMemo(() => visibleComments.flatMap(({ comment, index, projection }) => projection.ranges.map((mapped, rangeIndex) => ({
    key: `${comment.id}-${rangeIndex}`, comment, number: index + 1, frame: mapped.frameIn, frameOut: mapped.frameOut, rangeIndex, rangeCount: projection.ranges.length,
  }))), [visibleComments]);
  const selectedCategory = useMemo(() => feedbackCategory(markers.find(marker => marker.comment.id === selectedCommentId)?.comment), [markers, selectedCommentId]);
  const markerActionsRef = useRef({ editingLocked, onSelectComment, seekFrame, seekPosition, onToggleMarker });
  markerActionsRef.current = { editingLocked, onSelectComment, seekFrame, seekPosition, onToggleMarker };
  const selectMarker = useCallback((marker: FeedbackMarker) => {
    const actions = markerActionsRef.current;
    if (actions.editingLocked) return;
    if (actions.onSelectComment) actions.onSelectComment(marker.comment, marker.rangeIndex);
    else actions.seekFrame(marker.frame);
  }, []);
  const seekMarkerFrame = useCallback((next: number) => markerActionsRef.current.seekFrame(next), []);
  const seekTimeline = useCallback((next: number) => markerActionsRef.current.seekPosition(next), []);
  const removeMarker = useCallback((markerFrame: number) => { if (!markerActionsRef.current.editingLocked) markerActionsRef.current.onToggleMarker?.(markerFrame); }, []);
  const commentsById = useMemo(() => new Map(comments.map(comment => [comment.id, comment])), [comments]);
  const selectDetail = useCallback((commentId: string, rangeIndex?: number, focusFrame?: number) => {
    const actions = markerActionsRef.current;
    const comment = commentsById.get(commentId);
    if (actions.editingLocked || !comment || comment.deletedAt) return;
    if (actions.onSelectComment) actions.onSelectComment(comment, rangeIndex, focusFrame);
    else if (focusFrame !== undefined) actions.seekFrame(focusFrame);
  }, [commentsById]);

  const versionMarkers = useMemo(() => placeMarkers(reviewMarkers, versions, version), [reviewMarkers, versions, version]);
  const markerHere = Boolean(markerAt(versionMarkers, frame));
  const markerLoop = onLoopMarkers ? markerLoopRange(versionMarkers, frame, durationFrames) : null;
  const markerLoopActive = Boolean(markerLoop && loopRange && hasActiveRange && safeIn === markerLoop.in && safeOut === markerLoop.out);
  function toggleMarker() {
    if (editingLocked || !onToggleMarker) return;
    onToggleMarker(pauseAndReadFrame());
  }
  function seekMarker(direction: -1 | 1) {
    const next = adjacentMarkerFrame(versionMarkers, currentFrameRef.current, direction);
    if (next !== null) seekFrame(next);
  }
  function loopMarkers() {
    if (editingLocked || !onLoopMarkers) return;
    const next = markerLoopRange(versionMarkers, pauseAndReadFrame(), durationFrames);
    if (next && onLoopMarkers(next)) setLoopRange(true);
  }
  const snapFrames = useMemo(() => versionMarkers.map(marker => marker.frame), [versionMarkers]);
  return { markers, selectedCategory, versionMarkers, markerHere, markerLoop, markerLoopActive, snapFrames, selectMarker, seekMarkerFrame, seekTimeline, removeMarker, selectDetail, toggleMarker, seekMarker, loopMarkers };
}
export type ReviewMarks = ReturnType<typeof useReviewMarks>;
