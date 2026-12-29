import { useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import type { Region } from '../../../../packages/core/types';
import { captionLayout, captionRegionAt, captionSvg } from '../../../../packages/core/caption.mjs';
import type { CaptionEditor, OpenCaption } from './useCaptionEditor';
import './CaptionLayer.css';

const SNAP = 0.015, CLICK_PIXELS = 3, EMPTY_TEXT = '자막을 입력하세요';
interface Props {
  caption: OpenCaption;
  editor: CaptionEditor;
  picture: { width: number; height: number };
  style: CSSProperties;
  disabled: boolean;
  /** A press without a movement: the text is wanted. */
  onPress: () => void;
}
interface Drag { pointerId: number; startX: number; startY: number; x: number; y: number; perPixel: number; moved: boolean; region: Region }

/** The open caption, drawn live with the same rules as the exported one. Drag it to its place; it sticks to the middle. */
export function CaptionLayer({ caption, editor, picture, style, disabled, onPress }: Props) {
  const root = useRef<HTMLDivElement>(null), drag = useRef<Drag | null>(null);
  const [moving, setMoving] = useState<{ region: Region; centre: boolean; middle: boolean } | null>(null);
  const { text, size, look, color } = caption, region = moving?.region ?? caption.region, empty = !text.trim();
  const layout = useMemo(() => captionLayout({ text: empty ? EMPTY_TEXT : text, size, region }, picture), [text, empty, size, region, picture.width, picture.height]);
  // The text is escaped and every other value checked by the drawing rules shared with the worker.
  const drawing = useMemo(() => ({ __html: captionSvg(layout, { color, look }) }), [layout, color, look]);

  function begin(event: PointerEvent<HTMLDivElement>) {
    const width = root.current?.getBoundingClientRect().width;
    if (disabled || event.button !== 0 || !width) return;
    event.preventDefault(); event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: layout.x, y: layout.y, perPixel: picture.width / width, moved: false, region: caption.region };
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const dx = event.clientX - active.startX, dy = event.clientY - active.startY;
    active.moved ||= Math.hypot(dx, dy) >= CLICK_PIXELS;
    if (!active.moved) return;
    let x = active.x + dx * active.perPixel, y = active.y + dy * active.perPixel;
    const centreX = (picture.width - layout.w) / 2, middleY = (picture.height - layout.h) / 2;
    const centre = Math.abs(x - centreX) < picture.width * SNAP, middle = Math.abs(y - middleY) < picture.height * SNAP;
    if (centre) x = centreX;
    if (middle) y = middleY;
    active.region = captionRegionAt(layout, { x, y }, picture);
    setMoving({ region: active.region, centre, middle });
  }
  function finish(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    event.stopPropagation(); drag.current = null; setMoving(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!commit) return;
    if (!active.moved) onPress();
    else if (caption.id === null) editor.onInput({ region: active.region });
    else editor.onSave({ region: active.region });
  }
  const place = (value: number, whole: number) => `${value / whole * 100}%`;
  return <div className="vi-caption-layer" ref={root} style={style} data-caption-editor>
    {moving?.centre ? <i className="vi-caption-guide" data-axis="x" aria-hidden="true"/> : null}
    {moving?.middle ? <i className="vi-caption-guide" data-axis="y" aria-hidden="true"/> : null}
    <div className="vi-caption-box" data-empty={empty} data-moving={Boolean(moving)} title="드래그해 옮기기 · 누르면 글자 고치기"
      style={{ left: place(layout.x, picture.width), top: place(layout.y, picture.height), width: place(layout.w, picture.width), height: place(layout.h, picture.height) }}
      onPointerDown={begin} onPointerMove={move} onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}
      dangerouslySetInnerHTML={drawing}/>
  </div>;
}
