import type { ClipMedia, TimelineClip } from './types';
export type EffectGroup = '전환' | '강조' | '반응' | '생활' | '게임';
export interface StereoSound { left: Float32Array; right: Float32Array }
export interface SoundEffect { id: string; name: string; group: EffectGroup; /** What it is found by besides its name. */ words: string; /** Its whole length. */ seconds: number; /** Seconds into the sound that belong on the picture. */ accent: number; /** Replaces the original sound while it plays. */ covers?: true; /** Seconds it gets when it is put down; it can be drawn out to its whole length. */ placed?: number; make(random: () => number): StereoSound }
export const SOUND_EFFECTS: readonly SoundEffect[];
/** The same samples every time, at 48 kHz; null for an id that does not exist. */
export function makeEffect(id: string): StereoSound | null;
export function effectMedia(id: string): ClipMedia | null;
export function effectPlacement(id: string, frame: number): Pick<TimelineClip, 'mediaId' | 'startFrame' | 'trimIn' | 'durationFrames' | 'volume' | 'originalVolume'> | null;
export function effectFile(id: string): Uint8Array | null;
export function waveFile(sound: StereoSound): Uint8Array;
