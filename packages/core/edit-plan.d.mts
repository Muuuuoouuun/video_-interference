import type { EditInput, Region } from './types';
export const EDIT_PLAN_KIND: 'video-edit-plan';
export const EDIT_PLAN_VERSION: 1;
export const EDIT_PLAN_LIMIT: number;
export type TextPosition = 'bottom' | 'center' | 'top';
export const TEXT_POSITIONS: Readonly<Record<TextPosition, Region>>;
export interface PlanProblem { at: string; message: string }
export interface PlanFeedback { id: string; from: string; to: string; kind?: string; category?: string; scene?: string; feedback?: string; voice?: string }
export function readPlanTime(value: unknown): number | null;
export function writePlanTime(frame: number): string;
export function findPlan(text: string): unknown;
export function readEditPlan(input: unknown, options: { durationFrames: number; feedbackIds?: string[] }): { plan: { title: string; edits: EditInput[] } | null; errors: PlanProblem[] };
export function planGuide(input: { name: string; label: string; durationFrames: number; feedback?: PlanFeedback[] }): string;
