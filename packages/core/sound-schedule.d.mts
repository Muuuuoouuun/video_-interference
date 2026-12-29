import type { ResolvedClip } from './timeline-clips.mjs';
export const SOUND_MAX_FRAMES: number;
export const SOUND_AHEAD: number;
export function playsDecoded(clip: ResolvedClip): boolean;
export interface Transport { read(seconds: number, mixer: number, rate?: number): void; readonly steady: boolean; readonly known: boolean; readonly rate: number; mixerAt(seconds: number): number; reset(): void }
export function createTransport(): Transport;
export interface SoundPlan { when: number; offset: number; length: number; rate: number; due: number; levels: { at: number; level: number }[] | null }
export function planSound(clip: ResolvedClip, input: { transport: Transport; mixer: number; from: number }): SoundPlan | null;
export function soundKey(clip: ResolvedClip): string;
export function dueSounds(clips: ResolvedClip[], input: { seconds: number; rate: number; until?: number }): ResolvedClip[];
export function soundIsOff(clip: ResolvedClip, voice: { when: number; due: number }, transport: Transport, mixer: number): boolean;
