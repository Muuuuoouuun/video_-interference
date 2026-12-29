import { toSequence } from './clip-sequence.mjs';

/**
 * Which part of the joined timeline is on screen. The timeline is `zoom` times as wide as the window it scrolls in, so
 * at 1 all of it shows and everything placed by share of the width stays right at any zoom. `scroll` is in pixels.
 */
const FPS = 30;
/** One frame never gets wider than this, and the whole video never narrower than the window. */
export const FRAME_PIXELS = 16;
const STEP = 1.6;
/** While playing, the view turns like a page when the playhead comes this close to the edge, and leaves this much behind it. */
const EDGE = 0.04, BEHIND = 0.08;
/** Labels closer than this would run into each other. */
const LABEL_PIXELS = 68;
const TICK_FRAMES = [1, 2, 5, 10, 15, ...[1, 2, 5, 10, 15, 30, 60, 120, 300, 600].map(seconds => seconds * FPS)];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export const maxZoom = (frames, width) => Math.max(1, frames * FRAME_PIXELS / Math.max(1, width));
/** A view that fits: after the window, the video or its length changed. */
export function clampView({ zoom, scroll }, { frames, width }) {
  const next = clamp(Number.isFinite(zoom) ? zoom : 1, 1, maxZoom(frames, width));
  return { zoom: next, scroll: clamp(Number.isFinite(scroll) ? scroll : 0, 0, Math.max(0, width * (next - 1))) };
}
/** Zooms so that what is at `x` (pixels from the window's left edge) stays there. */
export function zoomAt(view, zoom, x, size) {
  const { width } = size, share = (view.scroll + x) / (width * view.zoom), next = clampView({ zoom, scroll: 0 }, size).zoom;
  return clampView({ zoom: next, scroll: share * width * next - x }, size);
}
/** Zooms by steps around the playhead, or around the middle when the playhead is not on screen. */
export function stepZoom(view, direction, position, size) {
  const x = position / size.frames * size.width * view.zoom - view.scroll, limit = maxZoom(size.frames, size.width);
  const next = view.zoom * STEP ** direction;
  // The last step ends exactly at the limits instead of just before them.
  return zoomAt(view, direction < 0 && next < Math.sqrt(STEP) ? 1 : direction > 0 && next > limit / Math.sqrt(STEP) ? limit : next, x >= 0 && x <= size.width ? x : size.width / 2, size);
}
/** Shows a stretch with some room on both sides. */
export function showRange({ frameIn, frameOut }, size, room = 0.12) {
  const length = Math.max(1, frameOut - frameIn), zoom = clampView({ zoom: size.frames / (length * (1 + 2 * room)), scroll: 0 }, size).zoom;
  return clampView({ zoom, scroll: ((frameIn + frameOut) / 2 / size.frames) * size.width * zoom - size.width / 2 }, size);
}
/** Where to scroll so that a position can be seen: a page further while playing, just into view after a jump. */
export function followPosition(view, position, size, { playing = false } = {}) {
  const { width, frames } = size, x = position / frames * width * view.zoom - view.scroll;
  if (view.zoom <= 1 || x >= width * (playing ? 0 : EDGE) && x <= width * (1 - EDGE)) return view.scroll;
  const target = playing || x < -width || x > 2 * width ? width * (playing ? BEHIND : 0.5) : x < width * EDGE ? width * EDGE : width * (1 - EDGE);
  return clampView({ zoom: view.zoom, scroll: position / frames * width * view.zoom - target }, size).scroll;
}

/** The distance between two labelled marks for the present zoom. */
export function tickFrames({ frames, width }, zoom) {
  const wanted = LABEL_PIXELS / (width * zoom / frames);
  return TICK_FRAMES.find(step => step >= wanted) ?? Math.ceil(wanted / (600 * FPS)) * 600 * FPS;
}
/**
 * The marks of the ruler that are on screen, and a little beside it. They carry version times and stand above their
 * scenes; an inserted video has none of its own. `position` is a joined frame.
 */
export function rulerTicks(sequence, view, width) {
  const size = { frames: sequence.frames, width }, step = tickFrames(size, view.zoom), scale = width * view.zoom / sequence.frames, ticks = [];
  const from = (view.scroll - LABEL_PIXELS) / scale, to = (view.scroll + width + LABEL_PIXELS) / scale;
  // Version frames are never further to the right than joined ones, so nothing in the window is skipped.
  let last = -Infinity;
  for (let frame = Math.max(0, Math.floor((from - (sequence.frames - sequence.baseFrames)) / step) * step); frame < sequence.baseFrames; frame += step) {
    const position = toSequence(sequence, frame);
    if (position > to) break;
    if (position < from || (position - last) * scale < LABEL_PIXELS * 0.9) continue;
    ticks.push({ frame, position }); last = position;
  }
  return ticks;
}
