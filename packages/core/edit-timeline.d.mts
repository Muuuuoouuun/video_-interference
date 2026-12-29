import type { DraftEdit, SourceRange, Version } from './types';
import type { TimelineJoint } from './live-version.mjs';
export const SPAN_MIN_FRAMES: number;
export interface EditBar extends SourceRange { id: string; edit: DraftEdit; movable: boolean }
export function editBars(edits: DraftEdit[]): EditBar[];
export function layoutEditLanes(bars: EditBar[]): { type: DraftEdit['type']; bars: EditBar[] }[];
export function dragSpan(span: SourceRange, mode: 'move' | 'start' | 'end', delta: number, limits: { durationFrames: number; points?: number[]; threshold?: number }): SourceRange;
export function jointEdit(joint: TimelineJoint, edits: DraftEdit[]): DraftEdit | undefined;
export function stretchBeside(frame: number, parts: number[], durationFrames: number, side: 'before' | 'after'): SourceRange | null;
export type JointEdge = 'start' | 'end';
type Edited = Pick<Version, 'timelineMap' | 'durationFrames'>;
export function jointLimits(joint: TimelineJoint, edit: DraftEdit, edge: JointEdge, version: Edited, parts: number[]): { min: number; max: number } | null;
export function jointSide(joint: TimelineJoint, edge: JointEdge, frames: number, version: Edited): number;
export function trimJoint(joint: TimelineJoint, edit: DraftEdit, edge: JointEdge, frames: number, version: Edited): SourceRange[] | null;
export function restoreJoint(joint: TimelineJoint, edit: DraftEdit, sourceFrames: number): SourceRange[];
