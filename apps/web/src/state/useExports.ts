import { useRef, useState } from 'react';
import type { FeedbackExportResult } from '../../../../packages/core/types';
import { api } from '../api';
import type { PremiereExportResult } from '../components/PremiereExportDialog';
import type { AppCore } from './useAppState';

/** The two files a review can leave as. Both wait for work that is not saved yet. */
export function useExports({ data, version, busy, setBusy, setError }: AppCore, { occupied, unsaved }: { occupied: boolean; unsaved: boolean }) {
  const [exportOpen, setExportOpen] = useState(false);
  const [exportResult, setExportResult] = useState<FeedbackExportResult | null>(null);
  const [exportError, setExportError] = useState('');
  const exportInFlight = useRef(false);
  const [premiereOpen, setPremiereOpen] = useState(false);
  const [premiereResult, setPremiereResult] = useState<PremiereExportResult | null>(null);
  const [premiereError, setPremiereError] = useState('');
  const premiereInFlight = useRef(false);
  async function exportPremiere() {
    if (!version || !data || busy || occupied || premiereInFlight.current) return;
    if (unsaved) { setError('작성 중인 피드백을 먼저 저장한 뒤 내보내 주세요.'); return; }
    premiereInFlight.current = true; setPremiereOpen(true); setPremiereResult(null); setPremiereError(''); setBusy(true);
    try { setPremiereResult(await api<PremiereExportResult>('/api/premiere-exports', 'POST', { versionId: version.id })); }
    catch (error) { setPremiereError(error instanceof Error ? error.message : 'Premiere 연동 자료를 준비하지 못했습니다.'); }
    finally { premiereInFlight.current = false; setBusy(false); }
  }
  async function exportFeedback() {
    if (!version || !data || !data.comments.length || busy || occupied || exportInFlight.current) return;
    if (unsaved) { setError('작성 중인 피드백을 먼저 저장한 뒤 내보내 주세요.'); return; }
    exportInFlight.current = true; setExportOpen(true); setExportResult(null); setExportError(''); setBusy(true);
    try { setExportResult(await api<FeedbackExportResult>('/api/feedback-exports', 'POST', { versionId: version.id })); }
    catch (error) { setExportError(error instanceof Error ? error.message : '피드백 자료를 준비하지 못했습니다.'); }
    finally { exportInFlight.current = false; setBusy(false); }
  }
  return {
    exportFeedback, exportPremiere, forgetResult: () => setExportResult(null),
    feedbackDialog: { open: exportOpen, busy: busy && exportInFlight.current, result: exportResult, error: exportError, onClose: () => { if (!exportInFlight.current) setExportOpen(false); }, onRetry: () => void exportFeedback() },
    premiereDialog: { open: premiereOpen, busy: busy && premiereInFlight.current, result: premiereResult, error: premiereError, onClose: () => { if (!premiereInFlight.current) setPremiereOpen(false); }, onRetry: () => void exportPremiere() },
  };
}
