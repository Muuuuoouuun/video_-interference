import type { EditInput, Region, SourceRange } from './types';
export const EDIT_PLAN_KIND: 'video-edit-plan';
export const EDIT_PLAN_VERSION: 1;
export const EDIT_PLAN_LIMIT: number;
export type TextPosition = 'bottom' | 'center' | 'top';
export const TEXT_POSITIONS: Readonly<Record<TextPosition, Region>>;
export interface PlanProblem { at: string; message: string }
export interface PlanSpan { from: string; to: string }
/** One feedback as a plan's author reads it. A single picture has `at`, a scene that was cut in two has `parts`. */
export interface PlanFeedback { id: string; number?: number; at?: string; from?: string; to?: string; parts?: PlanSpan[]; type?: string; scene?: string; feedback?: string; drawings?: string[]; voice?: string }
export type PlanEdit = PlanSpan & ({ do: 'speed'; rate: number } | { do: 'volume'; gain: number } | { do: 'text'; text: string });
export interface EditPlan { title: string; /** The version the times belong to, when the plan names one. */ base: string | null; edits: EditInput[] }
export function readPlanTime(value: unknown): number | null;
export function writePlanTime(frame: number): string;
export function findPlan(text: string): unknown;
export function hasPlan(text: string): boolean;
export function planBase(input: unknown): string | null;
export function readEditPlan(input: unknown, options: { durationFrames: number; feedbackIds?: string[] }): { plan: EditPlan | null; errors: PlanProblem[] };
export function planProblems(errors: PlanProblem[]): string;
export function planGuide(input: { name: string; label: string; base?: string; durationFrames: number; wish?: string; feedback?: PlanFeedback[]; hidden?: number; edits?: PlanEdit[]; pauses?: SourceRange[]; changes?: number[]; tool?: string }): string;
