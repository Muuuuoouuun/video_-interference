export interface SequenceGap { id: string; /** Version frame the gap opens in front of. */ at: number; /** First joined frame. */ start: number; length: number }
export interface Sequence { baseFrames: number; frames: number; gaps: SequenceGap[] }
export interface InsertPlace { startFrame: number; beside: { id: string; side: 'before' | 'after' } | null }

export function buildSequence(baseFrames: number, inserts?: { id: string; at: number; length: number }[]): Sequence;
export function toSequence(sequence: Sequence, frame: number): number;
export function endToSequence(sequence: Sequence, frameOut: number): number;
export function gapFrame(sequence: Sequence, gap: SequenceGap): number;
export function fromSequence(sequence: Sequence, position: number): { frame: number; index: number; offset: number };
export function boundaryFromSequence(sequence: Sequence, position: number): number;
export function anchorInSequence(sequence: Sequence, position: number): { startFrame: number; into: number | null };
export function anchorToSequence(sequence: Sequence, startFrame: number, into?: number | null): number;
export function insertPlace(sequence: Sequence, position: number): InsertPlace;
export function sequencePieces(sequence: Sequence): { frameIn: number; frameOut: number; start: number }[];
