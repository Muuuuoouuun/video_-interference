export type RemarkEdit =
  | { type: 'cut' } | { type: 'trim' } | { type: 'pauses' }
  | { type: 'speed'; factor: number } | { type: 'audio'; volume: number } | { type: 'subtitle'; text: string };
export interface Remark { edit: RemarkEdit; /** False where the remark names no amount and the edit holds a usual one. */ sure: boolean }
export function readRemark(text: string): Remark | null;
export function remarkLabel(edit: RemarkEdit, seconds?: number): string;
