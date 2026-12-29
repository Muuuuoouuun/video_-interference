import { useEffect, useRef } from 'react';
import type { AppState, Draft } from '../../../packages/core/types';
import { api } from './api';

const LOOK_EVERY = 2500;
interface Options {
  data: AppState | null;
  /** While something is being saved here, the next look is early enough. */
  paused: boolean;
  onRefresh: () => Promise<Draft[]>;
  onArrive: (drafts: Draft[]) => void;
}

/**
 * Notices drafts an AI tool or the command line added while the app is open. One tiny question every few seconds, only
 * while the page can be seen, and at once when the person comes back to it.
 */
export function useOutsideDrafts({ data, paused, onRefresh, onArrive }: Options) {
  const latest = useRef({ data, paused, onRefresh, onArrive });
  latest.current = { data, paused, onRefresh, onArrive };
  const project = data?.project.id;
  useEffect(() => {
    if (!project) return;
    let stopped = false, looking = false, timer = 0;
    const look = async () => {
      window.clearTimeout(timer);
      if (stopped || looking) return;
      looking = true;
      if (document.visibilityState === 'visible' && !latest.current.paused) {
        try {
          const pulse = await api<{ project: string | null; drafts: number }>('/api/pulse'), { data, paused, onRefresh } = latest.current;
          if (!stopped && !paused && pulse.project === data?.project.id && pulse.drafts !== data?.drafts.length) {
            const fresh = await onRefresh();
            if (!stopped && fresh.length) latest.current.onArrive(fresh);
          }
        } catch { /* The next look tries again; anything the person does reports a lost connection itself. */ }
      }
      looking = false;
      if (!stopped) timer = window.setTimeout(look, LOOK_EVERY);
    };
    const back = () => { if (document.visibilityState === 'visible') void look(); };
    timer = window.setTimeout(look, LOOK_EVERY);
    document.addEventListener('visibilitychange', back); window.addEventListener('focus', back);
    return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [project]);
}
