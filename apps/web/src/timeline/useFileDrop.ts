import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent as ReactDragEvent } from 'react';
import { endToSequence, insertPlace } from '../../../../packages/core/clip-sequence.mjs';
import { seekFrameAtPointer } from '../../../../packages/core/timeline-seek.mjs';
import type { Player } from '../player/usePlayer';
import type { ClipWorkspace } from '../useTimelineClips';
import type { JoinedTimeline } from './useJoinedTimeline';

/** Files from the file dialog or dropped on the workspace, laid over the scenes or put between them. */
export function useFileDrop(clips: ClipWorkspace | undefined, versionId: string, { sequence, shownFrames }: Pick<JoinedTimeline, 'sequence' | 'shownFrames'>, { readPosition, pauseAndReadPosition }: Player) {
  const [clipDrop, setClipDrop] = useState<{ position: number; insert: boolean } | null>(null);
  const clipFileRef = useRef<HTMLInputElement>(null);
  const clipFrameRef = useRef(0);
  useEffect(() => { setClipDrop(null); }, [versionId]);
  function chooseClipFiles() { clipFrameRef.current = pauseAndReadPosition(); clipFileRef.current?.click(); }
  /**
   * Over the timeline a file lands where it is dropped; anywhere else in the workspace it lands at the playhead. A
   * video dropped on the filmstrip goes between the scenes, everything else is laid over them.
   */
  function dropPlace(event: ReactDragEvent<HTMLElement>) {
    const over = (selector: string) => event.target instanceof Element ? event.target.closest(selector) : null, bounds = over('.vi-timeline-seek-surface')?.getBoundingClientRect();
    const items = [...event.dataTransfer.items].filter(item => item.kind === 'file');
    // Some browsers name the file type only once it is dropped; the server decides in the end.
    const video = items.some(item => !item.type || item.type.startsWith('video/')), insert = video && Boolean(over('.vi-timeline'));
    return { position: Math.min(sequence.frames - 1, (bounds ? seekFrameAtPointer(event.clientX, bounds.left, bounds.width, shownFrames) : null) ?? readPosition()), insert };
  }
  const clipDropEvents = clips ? {
    onDragOver: (event: ReactDragEvent<HTMLElement>) => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; const next = dropPlace(event); setClipDrop(previous => previous?.position === next.position && previous.insert === next.insert ? previous : next); },
    onDragLeave: (event: ReactDragEvent<HTMLElement>) => { if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setClipDrop(null); },
    onDrop: (event: ReactDragEvent<HTMLElement>) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); const { position: at, insert } = dropPlace(event); setClipDrop(null); clips.onAddFiles([...event.dataTransfer.files], at, insert); },
  } : {};
  const dropCut = clipDrop?.insert ? insertPlace(sequence, clipDrop.position) : null;
  const dropGap = dropCut?.beside ? sequence.gaps.find(gap => gap.id === dropCut.beside?.id) : undefined;
  const dropLine = !clipDrop ? null : !dropCut ? clipDrop.position : dropGap ? dropGap.start + (dropCut.beside?.side === 'after' ? dropGap.length : 0) : endToSequence(sequence, dropCut.startFrame);
  const chooseEvents = { ref: clipFileRef, onChange: (event: ChangeEvent<HTMLInputElement>) => { const files = [...event.target.files ?? []]; event.target.value = ''; clips?.onAddFiles(files, clipFrameRef.current); } };
  return { clipDrop, dropCut, dropLine, clipDropEvents, chooseClipFiles, chooseEvents };
}
export type FileDrop = ReturnType<typeof useFileDrop>;
