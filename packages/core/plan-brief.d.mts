import type { AppState, DraftEdit, Version } from './types';
/** `hidden` counts feedback whose scene is gone, `voices` feedback with an automatic transcript that could come along. */
export interface PlanBrief { text: string; feedback: number; hidden: number; voices: number }
export function planBrief(state: Pick<AppState, 'project' | 'versions' | 'comments' | 'attachments'>, version: Version, options?: { wish?: string; voice?: boolean; edits?: DraftEdit[]; tool?: string }): PlanBrief;
