import type { SourceRange, TimelineSegment } from './types';
export const SILENT: number;
export const PAUSE_FRAMES: number;
export function versionLevels(timelineMap: TimelineSegment[], levels: number[], options?: { heard?: boolean }): number[];
export function quietLevel(levels: number[]): number | null;
export function findPauses(levels: number[], options?: { minFrames?: number; quiet?: number | null }): SourceRange[];
export function fullLevel(levels: number[]): number;
export function soundHeight(level: number, full: number): number;
export function soundBars(levels: number[], frameIn: number, frameOut: number, bars: number, full?: number): number[];
