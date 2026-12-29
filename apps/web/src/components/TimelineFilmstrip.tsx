import { memo, useEffect, useMemo, useState } from 'react';
import { LoaderCircle, RotateCcw } from 'lucide-react';
import type { Asset, Version } from '../../../../packages/core/types';
import { sequencePieces } from '../../../../packages/core/clip-sequence.mjs';
import { fileTimeline } from '../../../../packages/core/live-version.mjs';
import { stripTiles, stripViewport } from '../../../../packages/core/scene-strip.mjs';
import { axisPercent, type TimelineAxis } from '../timelineAxis';
import './TimelineFilmstrip.css';

interface Filmstrip {
  versionId: string;
  durationFrames: number;
  fps: 30;
  imageUrl: string;
  cellWidth: number;
  cellHeight: number;
  frames: number[];
}

/** Every strip holds at most this many pictures of its file. */
const CELL_LIMIT = 48;

function validFilmstrip(value: Filmstrip, id: string, durationFrames: number): boolean {
  return value?.versionId === id && value.durationFrames === durationFrames && value.fps === 30
    && typeof value.imageUrl === 'string' && value.imageUrl.startsWith('/media/')
    && value.cellWidth === 160 && value.cellHeight === 90 && Array.isArray(value.frames)
    && value.frames.length > 0 && value.frames.length <= CELL_LIMIT
    && value.frames.every((frame, index) => Number.isInteger(frame) && frame >= 0 && frame < durationFrames && (index === 0 || frame > value.frames[index - 1]));
}

function loadSprite(url: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const sprite = new Image();
    const cleanup = () => { sprite.onload = null; sprite.onerror = null; signal.removeEventListener('abort', abort); };
    const abort = () => { cleanup(); sprite.removeAttribute('src'); reject(new DOMException('장면 미리보기 요청 취소', 'AbortError')); };
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    sprite.onload = () => { cleanup(); resolve(); };
    sprite.onerror = () => { cleanup(); reject(new Error('장면 미리보기 이미지를 불러오지 못했습니다.')); };
    sprite.src = url;
  });
}

export const TimelineFilmstrip = memo(function TimelineFilmstrip({ version, asset, axis, enabled = true }: { version: Version; asset: Pick<Asset, 'id' | 'mediaUrl' | 'durationFrames' | 'width' | 'height'>; axis: TimelineAxis; enabled?: boolean }) {
  // The original and its drafts play one file, so they share one strip and an edit shows at once.
  const shared = version.mediaUrl === asset.mediaUrl;
  const id = shared ? asset.id : version.id, fileFrames = shared ? asset.durationFrames : version.durationFrames;
  const [loaded, setLoaded] = useState<{ key: string; strip: Filmstrip | null; error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([id, fileFrames, version.mediaUrl]);
  const strip = loaded?.key === key ? loaded.strip : null;
  const error = loaded?.key === key ? loaded.error : '';

  useEffect(() => {
    // The compact timeline never needs thumbnails. Keep a completed strip for
    // immediate expansion, but defer requests until the strip is visible.
    if (!enabled || strip) return;
    const controller = new AbortController();
    setLoaded({ key, strip: null, error: '' });
    void (async () => {
      const response = await fetch(shared ? '/api/filmstrip' : `/api/versions/${encodeURIComponent(id)}/filmstrip`, { signal: controller.signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '장면 미리보기를 준비하지 못했습니다.');
      if (!validFilmstrip(body, id, fileFrames)) throw new Error('현재 버전의 장면 미리보기를 확인하지 못했습니다.');
      await loadSprite(body.imageUrl, controller.signal);
      if (!controller.signal.aborted) setLoaded({ key, strip: body, error: '' });
    })().catch(error => { if (!controller.signal.aborted) setLoaded({ key, strip: null, error: error instanceof Error ? error.message : '장면 미리보기를 준비하지 못했습니다.' }); });
    return () => controller.abort();
  }, [key, enabled, strip, attempt]);

  const view = strip && stripViewport(asset, strip);
  const tiles = useMemo(() => strip && view ? stripTiles({
    timelineMap: fileTimeline(version), durationFrames: version.durationFrames, frames: strip.frames,
    pieces: sequencePieces(axis.sequence), slots: view.slots,
  }) : [], [strip, view?.slots, version.id, axis.sequence]);
  return <div className="vi-filmstrip" hidden={!enabled} aria-label={`v${version.number} 실제 장면 미리보기`} aria-busy={enabled && !strip && !error}>
    {strip && view ? <div className="vi-filmstrip-tiles" aria-hidden="true">{tiles.map(tile => <svg key={`${tile.start}:${tile.frameIn}`} data-joint={tile.joint} style={{ left: axisPercent(axis, tile.start), width: axisPercent(axis, tile.frameOut - tile.frameIn) }}
      viewBox={`${tile.cell * strip.cellWidth + view.x} ${view.y} ${view.width} ${view.height}`} preserveAspectRatio="xMidYMid slice" focusable="false">
      <image href={strip.imageUrl} width={strip.cellWidth * strip.frames.length} height={strip.cellHeight} />
    </svg>)}</div> : <div className={`vi-filmstrip-status${error ? ' vi-filmstrip-failed' : ''}`} role="status">
      {error ? <><span title={error}>장면 미리보기 준비 필요</span><button type="button" onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); setAttempt(value => value + 1); }} title={`${error} 재생과 구간 선택은 계속할 수 있습니다.`}><RotateCcw size={12} />다시 준비</button></>
        : <><LoaderCircle size={13} className="spinning" /><span>장면 미리보기 준비 중</span></>}
    </div>}
  </div>;
});
