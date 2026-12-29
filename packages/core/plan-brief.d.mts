import type { AppState, DraftEdit, Version } from './types';
/** What was measured on the original: loudness per frame (null without sound) and estimated scene changes (null when unknown). */
export interface VideoScan { durationFrames: number; levels: number[] | null; cuts: number[] | null }
/** `hidden` counts feedback whose scene is gone, `voices` feedback with an automatic transcript that could come along. */
export interface PlanBrief { text: string; feedback: number; hidden: number; voices: number; pauses: number; changes: number }
export const REVISION_LIMIT: number;
export function planBrief(state: Pick<AppState, 'project' | 'versions' | 'comments' | 'attachments'>, version: Version, options?: { wish?: string; voice?: boolean; edits?: DraftEdit[]; scan?: VideoScan; tool?: string; feedbackId?: string; revision?: string }): PlanBrief;
