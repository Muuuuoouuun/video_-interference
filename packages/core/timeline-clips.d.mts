import type { ClipMedia, Region, TimelineClip, Version } from './types';
import type { InsertPlace, Sequence } from './clip-sequence.mjs';

export const CLIP_LIMIT: number;
export const IMAGE_FRAMES: number;
export const IMAGE_PLACED_FRAMES: number;
export const CLIP_MIN_FRAMES: number;
export const CLIP_FADE_MAX_FRAMES: number;
export const CLIP_FULL_REGION: Readonly<Region>;

/** A clip in joined timeline frames of one version, ready to play or export. */
export interface ResolvedClip {
  id: string; mediaId: string; kind: ClipMedia['kind']; name: string; mediaUrl: string; hasAudio: boolean; channels?: number; /** Length of the whole file, which decides how it is played. */ mediaFrames: number;
  /** The built-in effect it plays; the browser makes that sound itself. */
  effect?: string;
  frameIn: number; frameOut: number; trimIn: number;
  volume: number; originalVolume: number; fadeIn: number; fadeOut: number; region?: Region;
  /** Set for an insert: the version frame it opens the timeline in front of. */
  insertAt?: number;
}
export type ClipPatch = Partial<Pick<TimelineClip, 'versionId' | 'startFrame' | 'trimIn' | 'durationFrames' | 'volume' | 'originalVolume' | 'fadeIn' | 'fadeOut' | 'region' | 'insert'>> & { /** null puts the clip back on a scene of the version. */ into?: number | null };
/** A change to one clip, and for an insert the neighbour it goes next to. */
export interface ClipChange { patch: ClipPatch; beside: InsertPlace['beside'] }
export type ClipPlacement = Omit<TimelineClip, 'id' | 'createdAt'>;
type VersionLength = Pick<Version, 'id' | 'durationFrames'>;

export function validateClip(value: Partial<ClipPlacement>, media: ClipMedia | undefined, version: VersionLength | undefined): ClipPlacement;
export function createClipPlacement(input: ClipPatch & { mediaId?: string }, media: ClipMedia | undefined, version: VersionLength | undefined): ClipPlacement;
export function patchClipPlacement(clip: TimelineClip, patch: ClipPatch, media: ClipMedia | undefined, versions: Version[]): ClipPlacement;
export function resolveClips(clips: TimelineClip[], media: ClipMedia[], versions: Version[], version: Version | undefined): ResolvedClip[];
export function isInsert(clip: ResolvedClip): boolean;
export function clipSequence(baseFrames: number, resolved: ResolvedClip[]): Sequence;
export function placeClip(clips: TimelineClip[], id: string, patch: ClipPatch, beside?: InsertPlace['beside']): TimelineClip[];
export function insertChange(clip: ResolvedClip, sequence: Sequence): ClipChange;
export function clipSignature(versionId: string, resolved: ResolvedClip[]): string;
export function splitClip<T extends ClipPlacement>(clip: T, resolved: ResolvedClip, versionId: string, frame: number, sequence?: Sequence | null): { left: T; right: T } | null;
export function activeAt(clip: Pick<ResolvedClip, 'frameIn' | 'frameOut'>, seconds: number): boolean;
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
export function dragInsert(resolved: ResolvedClip, mediaFrames: number, mode: ClipDragMode, delta: number, context: { sequence: Sequence; points?: number[]; threshold?: number }): ClipChange;
export function pointsInSequence(sequence: Sequence, frames: number[]): number[];
