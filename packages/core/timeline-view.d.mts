import type { Sequence } from './clip-sequence.mjs';
/** `zoom` 1 shows the whole timeline; `scroll` is in pixels. */
export interface TimelineView { zoom: number; scroll: number }
/** `frames` of the joined timeline and the `width` of the window in pixels. */
export interface TimelineSize { frames: number; width: number }
export const FRAME_PIXELS: number;
export function maxZoom(frames: number, width: number): number;
export function clampView(view: TimelineView, size: TimelineSize): TimelineView;
export function zoomAt(view: TimelineView, zoom: number, x: number, size: TimelineSize): TimelineView;
export function stepZoom(view: TimelineView, direction: 1 | -1, position: number, size: TimelineSize): TimelineView;
export function showRange(range: { frameIn: number; frameOut: number }, size: TimelineSize, room?: number): TimelineView;
export function followPosition(view: TimelineView, position: number, size: TimelineSize, options?: { playing?: boolean }): number;
export function tickFrames(size: TimelineSize, zoom: number): number;
export function rulerTicks(sequence: Sequence, view: TimelineView, width: number): { frame: number; position: number }[];
