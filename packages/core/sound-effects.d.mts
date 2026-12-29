export type EffectId = 'click' | 'pop' | 'swish' | 'hit';
export interface Effect { id: EffectId; label: string; frames: number }
export const EFFECTS: readonly Effect[];
export function soundEffectWav(id: EffectId): ArrayBuffer;
