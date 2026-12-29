import type { TimelineSegment } from './types';
export interface StripTile { frameIn: number; frameOut: number; /** First joined frame. */ start: number; /** Index into `frames`. */ cell: number; /** A scene was taken out right before it. */ joint: boolean }
export function stripTiles(input: { timelineMap: TimelineSegment[]; durationFrames: number; /** Frames of the file the strip has pictures of. */ frames: number[]; pieces: { frameIn: number; frameOut: number; start: number }[]; slots?: number }): StripTile[];
