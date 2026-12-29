import type { SourceRange } from './types';
export interface ScriptCaption { text: string; frameIn: number; frameOut: number }
export interface ScriptCaptions { /** 'timed': the text says when. 'spread': an estimate from loudness and letters. */ kind: 'timed' | 'spread'; captions: ScriptCaption[]; /** Lines that found no place. */ dropped: number; /** Syllables per second the text would need; null when it brings its own times. */ perSecond: number | null }
export const CAPTION_LETTERS: number;
export function spokenLength(text: string): number;
export function splitScript(text: string, limit?: number): string[];
export function readTimedText(text: string): ScriptCaption[] | null;
export function speechRuns(pauses: SourceRange[], within: SourceRange): SourceRange[];
export function scriptCaptions(text: string, options: { durationFrames: number; pauses?: SourceRange[]; within?: SourceRange; limit?: number }): ScriptCaptions;
