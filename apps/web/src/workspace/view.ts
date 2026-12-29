import type { Asset, Region, SourceRange, Version } from '../../../../packages/core/types';
import type { Sequence } from '../../../../packages/core/clip-sequence.mjs';
import type { ClipChange, ResolvedClip } from '../../../../packages/core/timeline-clips.mjs';
import type { DraftWorkspace } from '../useDrafts';
import type { ClipWorkspace } from '../useTimelineClips';
import type { TimelineAxis } from '../timelineAxis';
import type { Playhead } from './playhead';

/** What a feature can do in the workspace. The same functions for as long as the workspace is open. */
export interface WorkspaceCommands {
  togglePlayback: () => void;
  pause: () => void;
  /** Frames of the version, and places on the joined timeline. Both pause. */
  seekFrame: (frame: number) => void;
  seekPosition: (position: number) => void;
  /** Without pausing. */
  readPosition: () => number;
  /** Pauses and answers exactly. */
  pauseAndReadFrame: () => number;
  pauseAndReadPosition: () => number;
  selectClip: (id: string | null) => void;
  changeClip: (id: string, change: ClipChange) => void;
  /** Shows a laid picture somewhere else at once, while it is moved by hand. Nothing renders and nothing is saved. */
  showClipAt: (id: string, region: Region) => void;
  selectEdit: (key: string) => void;
  /** Room for what a feature adds in the lane and dock seats, in pixels; 0 gives it back. Without it the rows below are pushed out of sight. */
  reserveHeight: (id: string, height: number) => void;
}

/** What a feature sees of the workspace. A new object only when one of these changes, never for a new playhead place. */
export interface WorkspaceView {
  version: Version;
  versions: Version[];
  asset: Asset;
  clips: ClipWorkspace | undefined;
  laidClips: ResolvedClip[];
  drafts: DraftWorkspace | undefined;
  sequence: Sequence;
  axis: TimelineAxis;
  /** Frames that dragging snaps to besides the playhead and other clips. */
  snapFrames: number[];
  range: SourceRange | null;
  /** Where the picture lies in the viewer, zoom and pan included: the style of anything that belongs on it. */
  picture: { left: number; top: number; width: number; height: number };
  locked: boolean;
  readOnly: boolean;
  compact: boolean;
  simple: boolean;
  playhead: Playhead;
  command: WorkspaceCommands;
}
