import type { Sequence, SequenceGap } from './clip-sequence.mjs';

/** The inserted video under the playhead. `seconds` counts from the start of its gap. */
export interface InsertState { seconds: number; moving: boolean; broken: boolean }
export type ClockStep = 'enter' | 'prepare' | 'resume' | 'finish' | null;
export interface SequenceClock {
  readonly sequence: Sequence;
  readonly gap: SequenceGap | null;
  readonly offset: number;
  readonly finished: boolean;
  configure(sequence: Sequence, frame: number): void;
  seek(frame: number): void;
  enter(gapIndex: number, atSeconds?: number): void;
  seconds(baseSeconds: number): number;
  advance(input: { baseSeconds: number; baseEnded?: boolean; insert?: InsertState | null; now: number; rate?: number; lead?: number; /** Version frame playback turns back at, so inserts from there on are not entered. */ stopAt?: number }): ClockStep;
}
export function createSequenceClock(): SequenceClock;
