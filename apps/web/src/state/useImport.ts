import { useCallback, useRef, useState } from 'react';
import { api, isAbortError, upload } from '../api';
import type { ImportProgressState } from '../components/ImportProgress';
import type { AppCore } from './useAppState';

/** Another video becomes the project. `onImported` puts the screen back to the start. */
export function useImport({ loadAnother, setError, setNotice }: AppCore, unsaved: boolean, onImported: () => void) {
  const [loadingFile, setLoadingFile] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgressState | null>(null);
  const importAbort = useRef<AbortController | null>(null);
  async function importFile(file: File) {
    if (unsaved) { setError('작성 중인 요청과 그래픽 수정을 먼저 저장하거나 취소하세요.'); return; }
    if (importAbort.current) return;
    const controller = new AbortController(); importAbort.current = controller;
    setLoadingFile(true); setError('');
    setImportProgress({ name: file.name, stage: 'receiving', progress: 0, sentBytes: 0, totalBytes: file.size, stageStartedAt: Date.now() });
    // Upload bytes come from the browser; once the file is on disk the worker reports conversion progress.
    const poll = window.setInterval(() => {
      void api<{ active: boolean; stage?: 'receiving' | 'converting'; progress?: number }>('/api/import-status').then(status => {
        if (controller.signal.aborted || !status.active || status.stage !== 'converting') return;
        setImportProgress(current => !current || current.stage === 'finishing' ? current : current.stage === 'converting' ? { ...current, progress: status.progress ?? 0 } : { ...current, stage: 'converting', progress: status.progress ?? 0, stageStartedAt: Date.now() });
      }).catch(() => {});
    }, 800);
    try {
      await upload('/api/assets', file, file.name, undefined, { signal: controller.signal, onProgress: (sentBytes, totalBytes) => setImportProgress(current => current?.stage === 'receiving' ? { ...current, sentBytes, totalBytes, progress: totalBytes ? sentBytes / totalBytes : 0 } : current) });
      setImportProgress(current => current ? { ...current, stage: 'finishing', progress: 1 } : current);
      const imported = await loadAnother(); if ('empty' in imported) return; onImported(); setNotice('영상을 가져왔습니다. 구간을 선택하고 요청을 남겨보세요.');
    } catch (e) {
      if (isAbortError(e)) setNotice('영상 가져오기를 취소했습니다. 기존 작업은 그대로입니다.');
      else setError((e as Error).message);
    } finally { window.clearInterval(poll); importAbort.current = null; setImportProgress(null); setLoadingFile(false); }
  }
  const cancelImport = useCallback(() => importAbort.current?.abort(), []);
  return { loadingFile, importProgress, importFile, cancelImport };
}
