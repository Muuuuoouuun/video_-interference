import { useRef } from 'react';
import type { ReviewMarker } from '../../../../packages/core/types';
import { placeMarkers } from '../../../../packages/core/review-markers.mjs';
import { api } from '../api';
import type { AppCore } from './useAppState';

/** Review flags on the timeline. */
export function useMarkers({ data, version, setData, setError }: AppCore) {
  const markerRequests = useRef(new Set<string>());
  // Optimistic: the flag appears/disappears on keypress and rolls back if the save fails.
  // One request per frame at a time, so a held or double-pressed B cannot race itself.
  async function toggleMarker(frame: number) {
    if (!version || !data) return;
    const key = `${version.id}:${frame}`;
    if (markerRequests.current.has(key)) return;
    // The flag here can come from another version of the same scene, or from several of them.
    const existing = data.markers.filter(marker => placeMarkers([marker], data.versions, version)[0]?.frame === frame), ids = new Set(existing.map(marker => marker.id));
    const setMarkers = (update: (markers: ReviewMarker[]) => ReviewMarker[]) => setData(state => state ? { ...state, markers: update(state.markers) } : state);
    markerRequests.current.add(key);
    try {
      if (existing.length) {
        setMarkers(markers => markers.filter(marker => !ids.has(marker.id)));
        const results = await Promise.allSettled(existing.map(marker => api<ReviewMarker>(`/api/markers/${marker.id}`, 'DELETE')));
        const failed = results.findIndex(result => result.status === 'rejected');
        if (failed >= 0) { setMarkers(markers => [...markers, ...existing.filter((_, index) => results[index].status === 'rejected')]); throw (results[failed] as PromiseRejectedResult).reason; }
      } else {
        const pending: ReviewMarker = { id: `pending:${key}`, versionId: version.id, frame, createdAt: new Date().toISOString() };
        setMarkers(markers => [...markers, pending]);
        try {
          const marker = await api<ReviewMarker>('/api/markers', 'POST', { versionId: version.id, frame });
          setMarkers(markers => [...markers.filter(item => item.id !== pending.id && item.id !== marker.id), marker]);
        } catch (error) { setMarkers(markers => markers.filter(item => item.id !== pending.id)); throw error; }
      }
    } catch (error) { setError(`마커를 저장하지 못했습니다. ${(error as Error).message}`); }
    finally { markerRequests.current.delete(key); }
  }
  return toggleMarker;
}
