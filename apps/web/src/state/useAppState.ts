import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppState, BootstrapState } from '../../../../packages/core/types';
import { confirmedMutation } from '../../../../packages/core/confirmed-mutation.mjs';
import { api } from '../api';

export interface Notice { text: string; action?: { label: string; run: () => void } }

/** The project as the worker knows it, and what the app says about it. `onFirstLoad` runs when a project comes on screen. */
export function useAppState(onFirstLoad: () => void) {
  const [data, setData] = useState<AppState | null>(null);
  const [empty, setEmpty] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, showNotice] = useState<Notice | null>(null);
  const setNotice = useCallback((text: string, run?: () => void, label = '되돌리기') => showNotice(text ? { text, action: run && { label, run } } : null), []);
  const initialized = useRef(false), firstLoad = useRef(onFirstLoad);
  firstLoad.current = onFirstLoad;
  const load = useCallback(async () => {
    const state = await api<BootstrapState>('/api/state');
    if ('empty' in state) { setEmpty(true); setData(null); return state; }
    setEmpty(false); setData(state);
    if (!initialized.current) { firstLoad.current(); initialized.current = true; }
    return state;
  }, []);
  /** After another video took the place of this one. */
  const loadAnother = useCallback(() => { setData(null); setEmpty(false); initialized.current = false; return load(); }, [load]);
  useEffect(() => { void load().catch(e => setError((e as Error).message)); }, [load]);
  useEffect(() => { if (!notice) return; const timeout = setTimeout(() => showNotice(null), notice.action ? 9000 : 5000); return () => clearTimeout(timeout); }, [notice]);
  const version = data?.versions.find(v => v.id === data.project.activeVersionId) ?? data?.versions[0];
  const mutate = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try {
      const result = await confirmedMutation(action, load);
      if (result.refreshError) setError(`작업은 저장했습니다. 화면을 갱신하려면 다시 연결하세요. ${(result.refreshError as Error).message}`);
    } catch (error) { setError((error as Error).message); throw error; }
    finally { setBusy(false); }
  }, [load]);
  return { data, setData, empty, version, load, loadAnother, mutate, busy, setBusy, error, setError, notice, showNotice, setNotice };
}
export type AppCore = ReturnType<typeof useAppState>;
