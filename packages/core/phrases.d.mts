import type { SourceRange } from './types';

export function findPhrases(levels: readonly number[], cuts?: readonly number[], frames?: number): SourceRange[];
export function phraseIndex(phrases: readonly SourceRange[], frame: number): number;
export function markPhrase(phrases: readonly SourceRange[], frame: number, marked?: SourceRange | null, direction?: number): SourceRange | null;
