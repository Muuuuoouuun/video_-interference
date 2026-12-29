import { memo, useMemo } from 'react';
import type { Version } from '../../../../packages/core/types';
import { sequencePieces } from '../../../../packages/core/clip-sequence.mjs';
import { fullLevel, soundBars, soundHeight, versionLevels } from '../../../../packages/core/silence.mjs';
import { duration, time } from '../format';
import { releasePress } from '../releasePress';
import { axisPercent, axisSpan, type TimelineAxis } from '../timelineAxis';
import type { PauseTool } from './usePauses';
import './TimelineSound.css';

/** Bars across the whole timeline. More would be thinner than a pixel. */
const BARS = 900;

/** How loud the video is along the scenes, so words and pauses can be seen while cutting. Changed volume shows too. */
export const TimelineSound = memo(function TimelineSound({ version, levels, axis, quiet }: { version: Pick<Version, 'timelineMap'>; levels: number[]; axis: TimelineAxis; /** Drawn as a line while pauses are looked for. */ quiet: number | null }) {
  // The scale comes from the original, so a scene that was made quieter looks quieter.
  const full = useMemo(() => fullLevel(levels), [levels]);
  const pieces = useMemo(() => {
    const heard = versionLevels(version.timelineMap, levels, { heard: true });
    return sequencePieces(axis.sequence).map(piece => {
      const bars = soundBars(heard, piece.frameIn, piece.frameOut, BARS * (piece.frameOut - piece.frameIn) / axis.frames, full);
      return { ...piece, bars: bars.length, path: `M0 1${bars.map((height, index) => `V${(1 - height).toFixed(3)}H${index + 1}`).join('')}V1Z` };
    });
  }, [version.timelineMap, levels, full, axis]);
  return <div className="vi-sound" aria-hidden="true">
    {pieces.map(piece => <svg key={`${piece.start}:${piece.frameIn}`} style={{ left: axisPercent(axis, piece.start), width: axisPercent(axis, piece.frameOut - piece.frameIn) }} viewBox={`0 0 ${piece.bars} 1`} preserveAspectRatio="none" focusable="false"><path d={piece.path}/></svg>)}
    {quiet === null ? null : <i style={{ bottom: `${soundHeight(quiet, full) * 100}%` }}/>}
  </div>;
});

/** What the pause tool would take out. Pressing one keeps it. */
export function PauseMarks({ pauses, axis, disabled }: { pauses: PauseTool; axis: TimelineAxis; disabled: boolean }) {
  return <div className="vi-pauses" role="group" aria-label="자를 무음 구간">{pauses.found.map(({ frameIn, frameOut }) => {
    const skipped = pauses.skipped.has(frameIn), place = `${time(frameIn)}–${time(frameOut)}`;
    return <button key={frameIn} type="button" disabled={disabled} aria-pressed={!skipped} style={axisSpan(axis, frameIn, frameOut)} aria-label={`무음 ${duration(frameOut - frameIn)}, ${place}`}
      title={`무음 ${duration(frameOut - frameIn)} · ${place}\n${skipped ? '남깁니다. 누르면 다시 자를 곳에 넣습니다.' : '누르면 이곳은 남깁니다.'}`} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); releasePress(event); pauses.onSkip(frameIn); }}/>;
  })}</div>;
}
