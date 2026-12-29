import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { FOCUS_FRAMES, focusWindowStart } from '../../../../packages/core/timeline-seek.mjs';

/** Only the scroll window changes. Seeking, ranges, cuts and clip dragging
 * keep their original coordinate system, even with inserted footage. */
export function useTimelineFocus(focused: boolean, frames: number, frame: number) {
  const viewport = useRef<HTMLDivElement>(null);
  const [firstSecond, setFirstSecond] = useState(0);
  const position = useRef(frame);
  const start = useRef(0);
  const step = useRef(0);
  const readScroll = useCallback(() => {
    if (!viewport.current || !step.current) return;
    start.current = viewport.current.scrollLeft / step.current;
    setFirstSecond(Math.floor(start.current / 30));
  }, []);
  const scrollToFrame = useCallback((at: number, center = false) => {
    const box = viewport.current;
    if (!box || !step.current) return;
    const next = focusWindowStart(at, frames, center ? undefined : start.current);
    if (!center && next === start.current) return;
    box.scrollLeft = next * step.current;
    readScroll();
  }, [frames, readScroll]);
  useLayoutEffect(() => {
    position.current = frame;
    if (focused) scrollToFrame(frame);
  }, [frame, focused, scrollToFrame]);

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || !focused) return;
    const resize = () => {
      const width = box.clientWidth;
      if (!width || width === step.current * FOCUS_FRAMES) return;
      step.current = width / FOCUS_FRAMES;
      scrollToFrame(position.current, true);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    return () => { observer.disconnect(); step.current = 0; };
  }, [focused, scrollToFrame]);

  const style = focused ? {
    width: `${frames / FOCUS_FRAMES * 100}%`,
    '--vi-frame-width': `${100 / frames}%`,
    '--vi-second-width': `${3000 / frames}%`,
  } as CSSProperties : undefined;
  return { viewport, firstSecond, readScroll, style };
}

/** Even a ten-minute source only needs the visible second labels. */
export function focusLabels(firstSecond: number, frames: number, label: (at: number) => string) {
  const labels = [];
  const end = Math.min(frames, (firstSecond + 6) * 30);
  for (let at = firstSecond * 30; at < end; at += 30) {
    labels.push({ key: at, text: label(at), left: `${at / frames * 100}%`, transform: 'none' });
  }
  return labels;
}
