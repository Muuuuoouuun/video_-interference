import type { CaptionLook, Region } from './types';
export const CAPTION_FONT: string;
export const CAPTION_REGION: Readonly<Region>;
export const CAPTION_LOOKS: readonly ['box', 'outline'];
export const CAPTION_SIZE_MIN: number;
export const CAPTION_SIZE_MAX: number;
export interface CaptionLayout { x: number; y: number; w: number; h: number; fontSize: number; lines: { text: string; x: number; y: number }[] }
export function captionLayout(caption: { text: string; size?: number; region?: Region }, frame: { width: number; height: number }): CaptionLayout;
export function captionRegionAt(layout: CaptionLayout, corner: { x: number; y: number }, frame: { width: number; height: number }): Region;
export function captionSvg(layout: CaptionLayout, style?: { color?: string; look?: CaptionLook }): string;
