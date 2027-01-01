import { useEffect, useRef, useState } from 'react';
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
  const [disconnected, setDisconnected] = useState(false);
  const [check, setCheck] = useState(0);
  const latest = useRef({ data, paused, onRefresh, onArrive });
  latest.current = { data, paused, onRefresh, onArrive };
  const project = data?.project.id;
  useEffect(() => {
    if (!project) return;
    let stopped = false, looking = false, timer = 0, needsRefresh = check > 0;
    const controller = new AbortController();
    const look = async () => {
      window.clearTimeout(timer);
      if (stopped || looking) return;
      looking = true;
      if (document.visibilityState === 'visible' && !latest.current.paused) {
        try {
          const pulse = await api<{ project: string | null; drafts: number }>('/api/pulse', 'GET', undefined, controller.signal);
          const { data, paused, onRefresh } = latest.current;
          if (stopped) return;
          if (pulse.project !== data?.project.id) throw new Error('Project changed');
          if (!paused && (needsRefresh || pulse.drafts !== data?.drafts.length)) {
            const fresh = await onRefresh();
            needsRefresh = false;
            if (!stopped && fresh.length) latest.current.onArrive(fresh);
          }
          if (!stopped) setDisconnected(false);
        } catch {
          if (!stopped) { needsRefresh = true; setDisconnected(true); }
        }
      }
      looking = false;
      if (!stopped) timer = window.setTimeout(look, LOOK_EVERY);
    };
    const back = () => { if (document.visibilityState === 'visible') void look(); };
    timer = window.setTimeout(look, needsRefresh ? 0 : LOOK_EVERY);
    document.addEventListener('visibilitychange', back); window.addEventListener('focus', back); window.addEventListener('online', back);
    return () => {
      stopped = true; controller.abort(); window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); window.removeEventListener('online', back);
    };
  }, [project, check]);
  return { disconnected, recheck: () => setCheck(n => n + 1) };
}
