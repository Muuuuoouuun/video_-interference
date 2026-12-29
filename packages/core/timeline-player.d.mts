import type { TimelineSegment } from './types';
/** What the app uses of a <video>. An HTMLVideoElement fits it too. */
export interface TimelineMedia {
  currentTime: number; playbackRate: number; volume: number; muted: boolean;
  readonly duration: number; readonly paused: boolean; readonly ended: boolean; readonly seeking: boolean;
  readonly error: MediaError | null; readonly readyState: number; readonly videoWidth: number; readonly videoHeight: number;
  play(): Promise<void>; pause(): void;
  /** Shows one picture of the file itself while something is dragged; null returns to the playhead. Not on a plain <video>. */
  peek?(sourceFrame: number | null): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}
export interface TimelinePlayer extends TimelineMedia {
  attach(first: HTMLVideoElement | null, second?: HTMLVideoElement | null): void;
  load(input: { timelineMap: TimelineSegment[]; durationFrames: number; frame?: number }): void;
  destroy(): void;
  watch(callback: ((frame: number) => void) | null): void;
}
export interface Amplifier { prepare(elements: HTMLMediaElement[]): void; set(element: HTMLMediaElement, gain: number): void }
export interface PlayerEnvironment {
  requestFrame(callback: () => void): number; cancelFrame(id: number): void;
  setTimer(callback: () => void, milliseconds: number): unknown; clearTimer(id: unknown): void; now(): number;
}
export function createTimelinePlayer(options?: Partial<PlayerEnvironment> & { amplify?: Amplifier | null }): TimelinePlayer;
