import { useEffect, useState } from 'react';
import type { Asset } from '../../../packages/core/types';
import type { VideoScan } from '../../../packages/core/plan-brief.mjs';
import { api } from './api';

/** Measured once per video. A video never changes, and every draft plays the same one. */
const known = new Map<string, VideoScan>();

/** How loud each frame of the original is and where its picture changes; undefined until that is known. */
export function useVideoScan({ id, durationFrames }: Pick<Asset, 'id' | 'durationFrames'>, enabled: boolean) {
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null), [, setReady] = useState('');
  useEffect(() => {
    if (!enabled || known.has(id) || failed?.id === id) return;
    let current = true;
    api<VideoScan & { assetId: string }>('/api/scan').then(value => {
      if (value.assetId !== id || value.durationFrames !== durationFrames || value.levels && value.levels.length !== durationFrames) throw new Error('소리를 읽지 못했습니다.');
      known.set(id, value); if (current) setReady(id);
    }).catch(error => { if (current) setFailed({ id, message: (error as Error).message }); });
    return () => { current = false; };
  }, [id, durationFrames, enabled, failed]);
  return { scan: known.get(id), error: failed?.id === id ? failed.message : '', onRetry: () => setFailed(null) };
}
