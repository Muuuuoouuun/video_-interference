import { useCallback, useEffect, useRef } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import type { Region } from '../../../../../packages/core/types';
import { moveRegion, resizeRegion, type Corner } from '../../../../../packages/core/clip-region.mjs';
import { activeAt, isInsert, type ResolvedClip } from '../../../../../packages/core/timeline-clips.mjs';
import { usePlayhead } from '../../workspace/playhead';
import type { WorkspaceView } from '../../workspace/view';
import './LaidPictures.css';

type Picture = ResolvedClip & { region: Region };
interface Drag { id: string; pointerId: number; corner: Corner | null; x: number; y: number; width: number; height: number; start: Region; next: Region; box: HTMLElement; moved: boolean }
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];
/** A picture this close to a line, in pixels, sticks to it. A hand that only presses moves less than SLACK. */
const REACH = 7, SLACK = 3;
/** One step of an arrow key as a share of the picture; with Shift ten. */
const STEP = 0.005;
const isPicture = (clip: ResolvedClip): clip is Picture => Boolean(clip.region) && !isInsert(clip);
const fills = ({ w, h }: Region) => w > 0.99 && h > 0.99;
const boxOf = ({ x, y, w, h }: Region): CSSProperties => ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });

/**
 * Laid videos and images are taken hold of on the picture itself: drag to move, drag a corner to resize. While one is
 * dragged only styles change; it is saved once, when let go. One that fills the picture shows its corners once chosen.
 */
export function LaidPictures({ view }: { view: WorkspaceView }) {
  const { clips, laidClips, picture, locked, readOnly, playhead, command } = view;
  const root = useRef<HTMLDivElement>(null), drag = useRef<Drag | null>(null);
  const shown = usePlayhead(playhead, at => at.playing ? '' : laidClips.filter(clip => isPicture(clip) && activeAt(clip, at.position / 30)).map(clip => clip.id).join());
  const selectedId = clips?.selectedId ?? null, ids = shown.split(',');
  const held = laidClips.filter(isPicture).filter(clip => ids.includes(clip.id) && (clip.id === selectedId || !fills(clip.region)));

  const lines = (next: { x: number | null; y: number | null } | null) => {
    for (const axis of ['x', 'y'] as const) {
      const guide = root.current?.querySelector<HTMLElement>(`[data-guide="${axis}"]`), at = next?.[axis] ?? null;
      if (!guide) continue;
      guide.hidden = at === null;
      if (at !== null) guide.style[axis === 'x' ? 'left' : 'top'] = `${at * 100}%`;
    }
  };
  const put = useCallback((active: Drag, region: Region) => { Object.assign(active.box.style, boxOf(region)); command.showClipAt(active.id, region); }, [command]);
  const cancel = useCallback(() => { const active = drag.current; if (!active) return; drag.current = null; lines(null); put(active, active.start); }, [put]);
  useEffect(() => {
    const stop = (event: globalThis.KeyboardEvent) => { if (event.key === 'Escape' && drag.current) { event.preventDefault(); event.stopPropagation(); cancel(); } };
    window.addEventListener('keydown', stop, true);
    return () => { window.removeEventListener('keydown', stop, true); cancel(); };
  }, [cancel]);

  function begin(event: PointerEvent<HTMLElement>, clip: Picture, corner: Corner | null) {
    const bounds = root.current?.getBoundingClientRect(), box = event.currentTarget.closest<HTMLElement>('[data-box]');
    if (event.button !== 0 || !bounds?.width || !box || drag.current) return;
    // Without this the press would also take the keys away from the timeline, and the arrows would no longer step frames.
    event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId);
    if (clip.id !== selectedId) command.selectClip(clip.id);
    drag.current = { id: clip.id, pointerId: event.pointerId, corner, x: event.clientX, y: event.clientY, width: bounds.width, height: bounds.height, start: clip.region, next: clip.region, box, moved: false };
  }
  function move(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const across = event.clientX - active.x, down = event.clientY - active.y;
    if (!active.moved && Math.hypot(across, down) < SLACK) return;
    active.moved = true;
    const dx = across / active.width, dy = down / active.height;
    if (active.corner) active.next = resizeRegion(active.start, active.corner, dx, dy);
    else {
      const moved = moveRegion(active.start, dx, dy, event.altKey ? {} : { reachX: REACH / active.width, reachY: REACH / active.height });
      active.next = moved.region; lines(moved.lines);
    }
    put(active, active.next);
  }
  function end(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (!active.moved) { drag.current = null; return; }
    drag.current = null; lines(null);
    command.changeClip(active.id, { patch: { region: active.next }, beside: null });
  }
  function nudge(event: KeyboardEvent<HTMLElement>, clip: Picture) {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!by || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault(); event.stopPropagation();
    const step = STEP * (event.shiftKey ? 10 : 1);
    command.changeClip(clip.id, { patch: { region: moveRegion(clip.region, by[0] * step, by[1] * step).region }, beside: null });
  }

  if (!clips || locked || readOnly || !held.length) return null;
  const events = { onPointerMove: move, onPointerUp: end, onPointerCancel: cancel, onLostPointerCapture: cancel };
  return <div className="vi-laid" ref={root} style={picture}>
    <i data-guide="x" hidden/><i data-guide="y" hidden/>
    {held.map(clip => <div key={clip.id} data-box className="vi-laid-box" data-selected={clip.id === selectedId} data-fills={fills(clip.region)} data-low={clip.region.y + clip.region.h > 0.98} role="button" tabIndex={0} style={boxOf(clip.region)}
      aria-label={`${clip.name} 화면 위치`} title="끌어서 옮기기 · 모서리를 끌어 크기 바꾸기 · Alt를 누르면 자유롭게" onPointerDown={event => begin(event, clip, null)} onKeyDown={event => nudge(event, clip)} {...events}>
      {clip.id === selectedId ? CORNERS.map(corner => <b key={corner} data-corner={corner} onPointerDown={event => begin(event, clip, corner)}/>) : null}
    </div>)}
  </div>;
}
