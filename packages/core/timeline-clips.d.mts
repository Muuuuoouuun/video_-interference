import type { ClipMedia, Region, TimelineClip, Version } from './types';

export const CLIP_LIMIT: number;
export const CLIP_MIN_FRAMES: number;
export const CLIP_FADE_MAX_FRAMES: number;
export const CLIP_FULL_REGION: Readonly<Region>;

/** A clip in the frames of one version, ready to play or export. */
export interface ResolvedClip {
  id: string; mediaId: string; kind: 'audio' | 'video'; name: string; mediaUrl: string; hasAudio: boolean; channels?: number;
  frameIn: number; frameOut: number; trimIn: number;
  volume: number; originalVolume: number; fadeIn: number; fadeOut: number; region?: Region;
}
export type ClipPatch = Partial<Pick<TimelineClip, 'versionId' | 'startFrame' | 'trimIn' | 'durationFrames' | 'volume' | 'originalVolume' | 'fadeIn' | 'fadeOut' | 'region'>>;
export type ClipPlacement = Omit<TimelineClip, 'id' | 'createdAt'>;
type VersionLength = Pick<Version, 'id' | 'durationFrames'>;

export function validateClip(value: Partial<ClipPlacement>, media: ClipMedia | undefined, version: VersionLength | undefined): ClipPlacement;
export function createClipPlacement(input: ClipPatch & { mediaId?: string }, media: ClipMedia | undefined, version: VersionLength | undefined): ClipPlacement;
export function patchClipPlacement(clip: TimelineClip, patch: ClipPatch, media: ClipMedia | undefined, versions: Version[]): ClipPlacement;
export function resolveClips(clips: TimelineClip[], media: ClipMedia[], versions: Version[], version: Version | undefined): ResolvedClip[];
export function clipSignature(versionId: string, resolved: ResolvedClip[]): string;
export function splitClip<T extends ClipPlacement>(clip: T, resolved: ResolvedClip, versionId: string, frame: number): { left: T; right: T } | null;
export function clipGain(clip: ResolvedClip, seconds: number): number;
export function originalGain(clips: ResolvedClip[], seconds: number): number;
export function originalGainRanges(clips: ResolvedClip[]): { frameIn: number; frameOut: number; gain: number }[];
export interface ClipPlaybackInput { seconds: number; playing: boolean; mediaTime: number; mediaPaused: boolean; mediaSeeking?: boolean; correcting?: boolean; /** Seconds of the version to start early by. */ startLead?: number }
export interface ClipPlaybackPlan { active: boolean; gain: number; play: boolean; seekTo: number | null; rate: number; correcting: boolean }
export function planClipPlayback(clip: ResolvedClip, input: ClipPlaybackInput): ClipPlaybackPlan;
export function clipsNear(clips: ResolvedClip[], frame: number, window?: { ahead?: number; behind?: number; limit?: number }): ResolvedClip[];
export type ClipPosition = 'full' | 'top-left' | 'top-right' | 'center' | 'bottom-left' | 'bottom-right';
export const CLIP_POSITIONS: readonly ClipPosition[];
export function placeRegion(position: ClipPosition, size: number, aspect?: number): Region;
export function regionPlacement(region: Region, aspect?: number): { position: ClipPosition; size: number };
export function layoutClipLanes(clips: ResolvedClip[]): { kind: 'audio' | 'video'; clips: ResolvedClip[] }[];
export function snapFrame(frame: number, points: number[], threshold: number): number;
export type ClipDragMode = 'move' | 'start' | 'end';
export function dragClip(resolved: ResolvedClip, mediaFrames: number, mode: ClipDragMode, delta: number, context: { durationFrames: number; points?: number[]; threshold?: number }): ClipPatch;
