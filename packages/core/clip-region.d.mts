import type { Region } from './types';
export const REGION_MIN: number;
export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export function moveRegion(region: Region, dx: number, dy: number, reach?: { reachX?: number; reachY?: number }): { region: Region; lines: { x: number | null; y: number | null } };
export function resizeRegion(region: Region, corner: Corner, dx: number, dy: number): Region;
