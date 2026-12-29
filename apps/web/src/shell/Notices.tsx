import { CircleAlert, CircleCheck, RotateCcw, X } from 'lucide-react';
import { ImportProgress, type ImportProgressState } from '../components/ImportProgress';
import type { AppCore } from '../state/useAppState';

/** What went wrong, what is being loaded, what was done. */
export function Notices({ app: { load, busy, error, setError, notice, showNotice }, importProgress, onCancelImport: cancelImport }: { app: AppCore; importProgress: ImportProgressState | null; onCancelImport: () => void }) {
  return <>
    {error ? <div className="feedback error" role="alert"><CircleAlert size={17} aria-hidden="true"/><span>{error}</span><button className="quiet" onClick={() => void load().then(() => setError('')).catch(e => setError((e as Error).message))}>다시 연결</button><button onClick={() => setError('')} aria-label="오류 메시지 닫기"><X size={16}/></button></div> : null}
    {importProgress ? <ImportProgress className="app-import-progress" state={importProgress} onCancel={importProgress.stage === 'finishing' ? undefined : cancelImport}/> : null}
    {notice ? <div className="feedback notice" role="status"><CircleCheck size={17} aria-hidden="true"/><span>{notice.text}</span>{notice.action ? <button className="feedback-undo" disabled={busy} onClick={() => { showNotice(null); notice.action?.run(); }}>{notice.action.label === '되돌리기' ? <RotateCcw size={14}/> : null}{notice.action.label}</button> : null}<button onClick={() => showNotice(null)} aria-label="알림 닫기"><X size={16}/></button></div> : null}
  </>;
}
