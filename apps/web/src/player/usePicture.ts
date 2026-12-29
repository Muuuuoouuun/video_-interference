import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { usePreviewViewport } from '../components/usePreviewViewport';
import { useShallowStable } from '../components/useStable';
import type { WorkspaceInput } from '../workspace/input';
import type { Player } from './usePlayer';

type VideoRect = { left: number; top: number; width: number; height: number };
/** Where the picture stands in the viewer: fitted, zoomed, moved, and on the whole screen. */
export function usePicture({ asset, compareVersion }: Pick<WorkspaceInput, 'asset' | 'compareVersion'>, { videoRef, pauseVideo, setPlayError }: Player, workspaceRef: RefObject<HTMLElement | null>) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [videoRect, setVideoRect] = useState<VideoRect>({ left: 0, top: 0, width: 0, height: 0 });
  const [fullscreen, setFullscreen] = useState(false);
  const preview = usePreviewViewport(surfaceRef, videoRect, asset.id, pauseVideo);
  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement === workspaceRef.current) await document.exitFullscreen();
      else await workspaceRef.current?.requestFullscreen();
    } catch { setPlayError('전체 화면을 열지 못했습니다. 전체 화면 버튼으로 다시 시도하세요.'); }
  }, []);
  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement === workspaceRef.current);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const measureVideo = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const video = videoRef.current;
    const ratio = (video?.videoWidth || asset.width) / (video?.videoHeight || asset.height);
    const surfaceWidth = surface.clientWidth;
    const surfaceHeight = surface.clientHeight;
    const width = Math.min(surfaceWidth, surfaceHeight * ratio);
    const height = width / ratio;
    const left = (surfaceWidth - width) / 2;
    const top = (surfaceHeight - height) / 2;
    setVideoRect(previous => previous.left === left && previous.top === top && previous.width === width && previous.height === height
      ? previous : { left, top, width, height });
  }, [asset.width, asset.height]);

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const observer = new ResizeObserver(measureVideo);
    observer.observe(surface);
    measureVideo();
    return () => observer.disconnect();
  }, [measureVideo, compareVersion?.id]);
  /** Where the picture lies in the viewer, zoom and pan included. The same object until that changes. */
  const overlayStyle = useShallowStable({ left: preview.rect.left, top: preview.rect.top, width: preview.rect.width, height: preview.rect.height });
  return { surfaceRef, measureVideo, preview, overlayStyle, fullscreen, toggleFullscreen };
}
export type Picture = ReturnType<typeof usePicture>;
