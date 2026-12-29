export function time(frame: number, fps = 30) {
  const seconds = Math.max(0, frame) / fps;
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;
}
/** Short lengths keep two decimals, so a trim of a few frames is never "0초". */
export function duration(frame: number) { return `${(frame / 30).toFixed(frame < 30 && frame % 3 ? 2 : 1).replace(/\.0$/, '')}초`; }
/** Time inserted between scenes. Scene times keep their own numbers, so this is always written as an addition. */
export function added(frames: number) { return `+${(frames / 30).toFixed(2)}초`; }
