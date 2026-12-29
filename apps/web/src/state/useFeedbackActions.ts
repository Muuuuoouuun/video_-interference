import { useCallback, useRef, useState } from 'react';
import type { Attachment, Comment, EditOp, FeedbackCategory, InterpretResult } from '../../../../packages/core/types';
import { api } from '../api';
import type { PreparedContextBundle } from '../components/RequestPanel';
import type { AppCore } from './useAppState';

/** What a card in the feedback list can ask the worker for. Each one updates the project in place. */
export function useFeedbackActions({ setData, mutate, setBusy, setError, setNotice }: AppCore, onDeleted: (id: string) => void) {
  const feedbackMutationInFlight = useRef(false);
  const acceptInterpretation = useCallback((result: InterpretResult) => setData(state => state ? { ...state, comments: state.comments.map(comment => comment.id === result.comment.id ? result.comment : comment), ops: [...state.ops.filter(op => op.commentId !== result.comment.id), ...result.ops] } : state), []);
  const onOp = useCallback(async (id: string, patch: Record<string, unknown>) => { try { await mutate(async () => { const op = await api<EditOp>(`/api/ops/${id}`, 'PATCH', patch); setData(state => state ? { ...state, ops: state.ops.map(item => item.id === id ? op : item), comments: state.comments.map(comment => comment.id === op.commentId ? { ...comment, status: op.status === 'approved' ? 'approved' : 'interpreted' } : comment) } : state); }); return true; } catch { return false; } }, [mutate]);
  const onInterpret = useCallback(async (id: string) => { try { await mutate(async () => acceptInterpretation(await api<InterpretResult>(`/api/comments/${id}/interpret`, 'POST', {}))); } catch { /* displayed in app */ } }, [mutate, acceptInterpretation]);
  const onPrepareContextBundle = useCallback(async (id: string) => {
    setBusy(true); setError('');
    try { return await api<PreparedContextBundle>(`/api/comments/${id}/context-bundle`, 'POST', {}); }
    catch (error) { setError((error as Error).message); return null; }
    finally { setBusy(false); }
  }, []);
  const [transcribingId, setTranscribingId] = useState<string|null>(null);
  const onTranscribe = useCallback(async (id: string) => {
    // Only the voice memo's button waits; long local transcription does not lock the rest of the workspace.
    setTranscribingId(id); setError('');
    try {
      const attachment = await api<Attachment>(`/api/attachments/${id}/transcribe`, 'POST', {});
      setData(state => state ? { ...state, attachments: state.attachments.map(item => item.id === id ? attachment : item) } : state);
      setNotice('음성을 로컬에서 받아썼습니다. 자동 결과이니 원본 음성과 대조해 주세요. 내보낼 자료에 함께 들어갑니다.');
    } catch (error) { setError((error as Error).message); }
    finally { setTranscribingId(null); }
  }, []);
  const onSupplement = useCallback(async (id: string, text: string) => {
    try { await mutate(async () => { const comment = await api<Comment>(`/api/comments/${id}/supplements`, 'POST', { text }); setData(state => state ? { ...state, comments: state.comments.map(item => item.id === id ? comment : item), ops: state.ops.filter(op => op.commentId !== id) } : state); }); setNotice('보완 내용을 저장했습니다. 내보낼 피드백에 함께 포함됩니다.'); return true; }
    catch { return false; }
  }, [mutate]);
  const onEditComment = useCallback(async (id: string, patch: { text: string; sceneDescription: string; category?: FeedbackCategory }) => {
    if (feedbackMutationInFlight.current) return false;
    feedbackMutationInFlight.current = true;
    try {
      await mutate(async () => {
        const comment = await api<Comment>(`/api/comments/${id}`, 'PATCH', patch);
        setData(state => state ? { ...state, comments: state.comments.map(item => item.id === id ? comment : item), ops: state.comments.find(item => item.id === id)?.updatedAt === comment.updatedAt ? state.ops : state.ops.filter(op => op.commentId !== id) } : state);
      });
      setNotice('피드백을 수정했습니다. 시간·그림·첨부는 유지됩니다.'); return true;
    } catch { return false; }
    finally { feedbackMutationInFlight.current = false; }
  }, [mutate]);
  const restoreComment = useRef<(id: string) => Promise<boolean>>(async () => false);
  const onDeleteComment = useCallback(async (id: string) => {
    if (feedbackMutationInFlight.current) return false;
    feedbackMutationInFlight.current = true;
    try {
      await mutate(async () => {
        const deleted = await api<Comment>(`/api/comments/${id}`, 'DELETE');
        setData(state => state ? { ...state, comments: state.comments.filter(item => item.id !== id), deletedComments: [...(state.deletedComments ?? []).filter(item => item.id !== id), deleted], ops: state.ops.filter(op => op.commentId !== id) } : state);
        onDeleted(id);
      });
      setNotice('피드백을 휴지통으로 옮겼습니다.', () => void restoreComment.current(id)); return true;
    } catch { return false; }
    finally { feedbackMutationInFlight.current = false; }
  }, [mutate, onDeleted]);
  const onRestoreComment = useCallback(async (id: string) => {
    if (feedbackMutationInFlight.current) return false;
    feedbackMutationInFlight.current = true;
    try {
      await mutate(async () => {
        const comment = await api<Comment>(`/api/comments/${id}/restore`, 'POST', {});
        setData(state => state ? { ...state, comments: [...state.comments.filter(item => item.id !== id), comment].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), deletedComments: (state.deletedComments ?? []).filter(item => item.id !== id) } : state);
      });
      setNotice('피드백과 첨부 자료를 복구했습니다.'); return true;
    } catch { return false; }
    finally { feedbackMutationInFlight.current = false; }
  }, [mutate]);
  restoreComment.current = onRestoreComment;
  return { acceptInterpretation, onOp, onInterpret, onPrepareContextBundle, transcribingId, onTranscribe, onSupplement, onEditComment, onDeleteComment, onRestoreComment };
}
