import type { Ref } from 'react';
import type { Asset, Attachment, Comment, Drawing, ReviewMarker, Version } from '../../../../packages/core/types';
import type { ImageOverlayPreview } from '../components/ImagePlacementOverlay';
import type { EditUndo } from '../components/useQuickEdit';
import type { DraftWorkspace } from '../useDrafts';
import type { ClipWorkspace } from '../useTimelineClips';
import type { Playhead } from './playhead';

export type Range = { in: number; out: number };

export interface VideoWorkspaceHandle {
  /** The version frame on screen; over an inserted video, the scene right behind it. */
  pauseAndReadFrame: () => number;
  /** The same moment on the joined timeline, where clips are placed. */
  pauseAndReadPosition: () => number;
  /** Chooses an edit of the draft and brings its scene on screen. */
  openEdit: (key: string) => void;
}

export interface VideoWorkspaceProps {
  version: Version;
  versions: Version[];
  asset: Asset;
  comments: Comment[];
  attachments?: Attachment[];
  selectedCommentId: string | null;
  selectedRangeIndex?: number;
  /** The frame the app wants on screen. */
  currentFrame: number;
  /** Counts up with every wish, so the same frame can be asked for again after the playhead moved on. */
  askedId?: number;
  focusFrameToken?: number;
  /** Follows playback without rendering the app; made here when nobody else needs it. */
  playhead?: Playhead;
  playbackRef?: Ref<VideoWorkspaceHandle>;
  onFrameChange: (frame: number) => void;
  range: Range;
  rangeAvailable?: boolean;
  rangeActive?: boolean;
  onRangeClear?: () => void;
  onRangeStart?: () => void;
  canCompose?: boolean;
  composeLabel?: string;
  onRangeChange: (range: Range) => void;
  drawings: Drawing[];
  onDrawingsChange: (drawings: Drawing[]) => void;
  onCompose: () => void;
  compareVersion?: Version | null;
  /** Shows or hides the version to compare with; missing when there is none. */
  onToggleCompare?: () => void;
  onInsertDrawings?: () => void;
  onDrawingCreate?: (frame: number) => void;
  imageOverlay?: ImageOverlayPreview | null;
  annotationsReadOnly?: boolean;
  editingLocked?: boolean;
  editingLockLabel?: string;
  annotationFrame?: number;
  drawingHistoryKey?: string;
  onDrawingHistoryChange?: (available: boolean) => void;
  onSelectComment?: (comment: Comment, rangeIndex?: number, focusFrame?: number) => void;
  reviewMarkers?: ReviewMarker[];
  onToggleMarker?: (frame: number) => void;
  /** Returns false when the app cannot take the range, so the loop stays off. */
  onLoopMarkers?: (range: Range) => boolean;
  /** Music and video laid over the timeline, played live without rendering. */
  clips?: ClipWorkspace;
  /** Quick edits of the version on screen, played live without rendering. */
  drafts?: DraftWorkspace;
  /** Undo and redo of everything on the timeline: edits and clips. */
  history?: EditUndo;
}

const EMPTY_ATTACHMENTS: Attachment[] = [];
const EMPTY_MARKERS: ReviewMarker[] = [];
/** The same props with every default filled in, so the parts of the workspace can be handed one object. */
export function withDefaults({ attachments = EMPTY_ATTACHMENTS, reviewMarkers = EMPTY_MARKERS, selectedRangeIndex = 0, rangeAvailable = true, rangeActive = true, canCompose = true, composeLabel = '선택 구간에 피드백', annotationsReadOnly = false, editingLocked = false, ...given }: VideoWorkspaceProps) {
  const durationFrames = Math.max(1, given.version.durationFrames), frame = clamp(given.currentFrame, 0, durationFrames - 1);
  const safeIn = clamp(given.range.in, 0, durationFrames - 1), safeOut = clamp(given.range.out, safeIn + 1, durationFrames);
  return {
    ...given, attachments, reviewMarkers, selectedRangeIndex, rangeAvailable, canCompose, composeLabel, annotationsReadOnly, editingLocked,
    /** Every edit makes a new version. What belongs to the draft as a whole stays mounted through it. */
    viewKey: given.version.draftId ?? given.version.id, durationFrames, frame, safeIn, safeOut, hasActiveRange: rangeAvailable && rangeActive,
  };
}
export type WorkspaceInput = ReturnType<typeof withDefaults>;
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
