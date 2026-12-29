import { useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent, Ref } from 'react';
import type { Asset, Version } from '../../../../packages/core/types';
import { fileTimeline, isShownAt, playbackRuns } from '../../../../packages/core/live-version.mjs';
import { createTimelinePlayer, type TimelineMedia } from '../../../../packages/core/timeline-player.mjs';
import { mediaAmplifier } from '../mediaAmplifier';
import './VersionVideo.css';

interface Handlers {
  onLoadedMetadata?: () => void; onLoadedData?: () => void; onCanPlay?: () => void; onTimeUpdate?: () => void; onSeeked?: () => void;
  onPlay?: () => void; onPause?: () => void; onEnded?: () => void; onError?: () => void;
}
interface Props extends Handlers {
  version: Version;
  asset: Asset;
  /** Looks and behaves like a <video> of the edited result. */
  playerRef: Ref<TimelineMedia>;
  label: string;
  /** Where the playhead is. Read when another version is loaded, so its first picture is the right one. */
  frame?: number;
  muted?: boolean;
  style?: CSSProperties;
  /** Pressed at a place of the picture, as shares of its width and height. */
  onClick?: (point: { x: number; y: number }) => void;
  /** The edit whose caption is drawn by its editor right now. */
  hiddenEditId?: string;
}

const EVENTS: Record<string, keyof Handlers> = {
  loadedmetadata: 'onLoadedMetadata', loadeddata: 'onLoadedData', canplay: 'onCanPlay', timeupdate: 'onTimeUpdate', seeked: 'onSeeked',
  play: 'onPlay', pause: 'onPause', ended: 'onEnded', error: 'onError',
};

/**
 * The picture and sound of one version. A rendered version is its own file; a draft is the original played through its
 * edits, with its captions laid over. Both share one player, so going from one step to the next loads nothing.
 */
export function VersionVideo({ version, asset, playerRef, label, frame, muted = false, style, onClick, hiddenEditId, ...handlers }: Props) {
  const [player] = useState(() => createTimelinePlayer({ amplify: mediaAmplifier }));
  const first = useRef<HTMLVideoElement>(null), second = useRef<HTMLVideoElement>(null), layers = useRef<HTMLDivElement>(null);
  const latest = useRef(handlers);
  latest.current = handlers;
  // Only cuts need a second element. Once there it stays for this file, because it may be the one on screen.
  const pairedUrl = useRef('');
  if (playbackRuns(fileTimeline(version)).length > 1) pairedUrl.current = version.mediaUrl;
  const paired = pairedUrl.current === version.mediaUrl, graphics = version.graphics;

  useImperativeHandle(playerRef, () => player, [player]);
  useLayoutEffect(() => {
    const removers = Object.entries(EVENTS).map(([type, handler]) => {
      const listener = () => latest.current[handler]?.();
      player.addEventListener(type, listener);
      return () => player.removeEventListener(type, listener);
    });
    return () => { for (const remove of removers) remove(); player.destroy(); };
  }, [player]);
  useLayoutEffect(() => { player.attach(first.current, second.current); }, [player, paired]);
  // A version never changes, so refreshing the app's data must not disturb what is playing.
  useLayoutEffect(() => { player.load({ timelineMap: fileTimeline(version), durationFrames: version.durationFrames, frame }); }, [player, version.id, version.mediaUrl]);
  useLayoutEffect(() => { player.muted = muted; }, [player, muted]);
  useLayoutEffect(() => {
    if (!graphics?.length) { player.watch(null); return; }
    player.watch(frame => graphics.forEach((graphic, index) => {
      const layer = layers.current?.children[index] as HTMLElement | undefined, visibility = isShownAt(graphic.ranges, frame) ? 'visible' : 'hidden';
      if (layer && layer.style.visibility !== visibility) layer.style.visibility = visibility;
    }));
    return () => player.watch(null);
  }, [player, version.id, graphics?.length]);

  const shared = { src: version.mediaUrl, playsInline: true, disablePictureInPicture: true, disableRemotePlayback: true };
  const press = (event: MouseEvent<HTMLDivElement>) => { const box = event.currentTarget.getBoundingClientRect(); onClick?.({ x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }); };
  return <div className="vi-version-video" style={style} onClick={onClick ? press : undefined}>
    <video ref={first} {...shared} data-front="true" muted={muted} preload="metadata" poster={version.thumbnailUrl || asset.thumbnailUrl} aria-label={label}/>
    {paired ? <video ref={second} {...shared} data-front="false" muted preload="auto" aria-hidden="true"/> : null}
    {graphics?.length ? <div ref={layers} className="vi-version-graphics" aria-hidden="true">{graphics.map(({ opId, url, x, y, w, h }) =>
      <img key={opId} src={url} alt="" draggable={false} data-off={opId === hiddenEditId} style={{ left: `${x / asset.width * 100}%`, top: `${y / asset.height * 100}%`, width: `${w / asset.width * 100}%`, height: `${h / asset.height * 100}%` }}/>)}</div> : null}
  </div>;
}
