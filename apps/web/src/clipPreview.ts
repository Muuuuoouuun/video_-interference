import { CLIP_FULL_REGION, clipAddition, type ClipMode, type ResolvedClip } from '../../../packages/core/timeline-clips.mjs';
import type { Sequence } from '../../../packages/core/clip-sequence.mjs';

export interface ClipPreview {
  clip: ResolvedClip;
  file: File;
  versionId: string;
}

/** Only the player sees an unverified file. The worker supplies authoritative duration,
 * channels and format before the clip is added to the project or its undo history. */
export function previewFile(file: File, id: string, versionId: string, sequence: Sequence, position: number, mode: ClipMode, limit?: number): ClipPreview | null {
  const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : null;
  if (!kind || (kind === 'video' && mode === 'insert') || !document.createElement(kind).canPlayType(file.type)) return null;
  const { patch } = clipAddition({ kind, hasAudio: true, durationFrames: sequence.frames }, sequence, position, mode, limit);
  return {
    file, versionId,
    clip: {
      id, mediaId: id, mediaUrl: '', name: file.name, kind, hasAudio: true, trimIn: 0,
      frameIn: position, frameOut: Math.min(sequence.frames, position + (patch.durationFrames ?? sequence.frames)),
      volume: patch.volume ?? 1, originalVolume: patch.originalVolume ?? 1, fadeIn: 0, fadeOut: 0,
      ...(kind === 'video' ? { region: CLIP_FULL_REGION, fit: patch.fit } : {}),
    },
  };
}
