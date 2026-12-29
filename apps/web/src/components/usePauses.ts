import { useEffect, useMemo, useState } from 'react';
import type { SourceRange, TimelineSegment } from '../../../../packages/core/types';
import { findPauses, PAUSE_FRAMES, quietLevel, versionLevels } from '../../../../packages/core/silence.mjs';

/** Lengths offered for the shortest pause to take out. */
export const PAUSE_LENGTHS = [15, PAUSE_FRAMES, 30, 60];
/** How far the quiet level can be moved from the one that was found, in decibels. */
export const QUIET_SHIFT = 15;
const NO_PAUSES: SourceRange[] = [];
const NONE: ReadonlySet<number> = new Set();

export interface PauseTool {
  open: boolean;
  /** Why no pause can be looked for, in the words to show; empty when it can. */
  blocked: string;
  /** Goes on once the sound is measured. */
  measuring: boolean;
  minFrames: number;
  /** The level below which a frame counts as quiet. */
  quiet: number | null;
  shift: number;
  /** What would be taken out, in version frames. */
  found: SourceRange[];
  /** First frames of those that stay all the same. */
  skipped: ReadonlySet<number>;
  count: number;
  frames: number;
  onOpen: () => void;
  onClose: () => void;
  onMinFrames: (frames: number) => void;
  onShift: (shift: number) => void;
  onSkip: (frameIn: number) => void;
  onCut: () => void;
}
interface Options {
  timelineMap: TimelineSegment[];
  /** Levels of the original; null without sound, undefined until they are known. */
  levels: number[] | null | undefined;
  error: string;
  onRetry: () => void;
  range: SourceRange | null;
  onApply: (ranges: SourceRange[]) => void;
}

/** Finds pauses while its panel is open and shows them on the timeline. Nothing is cut before the button is pressed. */
export function usePauses({ timelineMap, levels, error, onRetry, range, onApply }: Options): PauseTool {
  const [open, setOpen] = useState(false), [minFrames, setMinFrames] = useState(PAUSE_FRAMES), [shift, setShift] = useState(0), [skipped, setSkipped] = useState(NONE);
  const heard = useMemo(() => open && levels ? versionLevels(timelineMap, levels) : null, [open, levels, timelineMap]);
  const usual = useMemo(() => heard ? quietLevel(heard) : null, [heard]), quiet = usual === null ? null : usual + shift;
  const all = useMemo(() => heard ? findPauses(heard, { minFrames, quiet }) : NO_PAUSES, [heard, minFrames, quiet]);
  const found = useMemo(() => range ? all.map(item => ({ frameIn: Math.max(item.frameIn, range.frameIn), frameOut: Math.min(item.frameOut, range.frameOut) })).filter(item => item.frameOut - item.frameIn > 2) : all, [all, range?.frameIn, range?.frameOut]);
  useEffect(() => { setSkipped(NONE); }, [found]);
  const taken = found.filter(item => !skipped.has(item.frameIn));
  return {
    open, minFrames, shift, quiet, found, skipped, count: taken.length, frames: taken.reduce((sum, item) => sum + item.frameOut - item.frameIn, 0), measuring: open && levels === undefined && !error,
    blocked: levels === null ? '소리가 없는 영상입니다.' : error || (heard && usual === null ? '들리는 소리가 거의 없습니다.' : ''),
    onOpen: () => { if (error) onRetry(); setOpen(true); }, onClose: () => setOpen(false), onMinFrames: setMinFrames, onShift: setShift,
    onSkip: frameIn => setSkipped(previous => { const next = new Set(previous); if (!next.delete(frameIn)) next.add(frameIn); return next; }),
    onCut: () => { if (!taken.length) return; setOpen(false); onApply(taken); },
  };
}
