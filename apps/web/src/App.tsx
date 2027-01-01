import { createRef, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { FolderOpen, ShieldCheck, Layers, Film, X, LoaderCircle, Info, ListChecks, Package, Keyboard, Trash2, RotateCcw, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, SquarePen, CornerUpLeft, MoreHorizontal, Check, CircleCheck, CircleAlert, FileAudio, Image as ImageIcon, AudioLines, Clapperboard, ChevronDown, Sparkles, RectangleVertical } from 'lucide-react';
import type { AppState, Attachment, BootstrapState, Comment, Draft, DraftEdit, Drawing, EditOp, FeedbackExportResult, FeedbackCategory, InterpretResult, LayerChangeInput, LayerChangeResult, RenderLayer, ReviewMarker, Version } from '../../../packages/core/types';
import { confirmedMutation } from '../../../packages/core/confirmed-mutation.mjs';
import { shortcutKey } from '../../../packages/core/shortcut-key.mjs';
import { projectComment } from '../../../packages/core/comment-projection.mjs';
import { comparisonBase, headId, isSameVersion } from '../../../packages/core/drafts.mjs';
import { hasPlan } from '../../../packages/core/edit-plan.mjs';
import { followFrame, followRange } from '../../../packages/core/live-version.mjs';
import { placeMarkers } from '../../../packages/core/review-markers.mjs';
import { createProjectedRequestDraft, planPlayerCompose } from '../../../packages/core/request-draft.mjs';
import { drawingFrame, groupDrawings, projectDrawings } from '../../../packages/core/drawing-anchors.mjs';
import { api, ConnectionError, isAbortError, upload } from './api';
import { ImportProgress, type ImportProgressState } from './components/ImportProgress';
import { time } from './format';
import { FeedbackExportDialog } from './components/FeedbackExportDialog';
import type { PremiereExportResult } from './components/PremiereExportDialog';
import { RequestPanel } from './components/RequestPanel';
import type { PreparedContextBundle } from './components/RequestPanel';
import type { FeedbackPreset } from './components/QuickFeedback';
import { Composer } from './components/Composer';
import type { RequestAnchor, RequestOptions } from './components/Composer';
import type { ComposerDraftAnchor } from '../../../packages/core/composer-draft.mjs';
import { VideoWorkspace } from './components/VideoWorkspace';
import { useTimelineClips } from './useTimelineClips';
import { useShortsLayout } from './useShortsLayout';
import { mergeHistory, useDrafts, type EditPlace } from './useDrafts';
import { useOutsideDrafts } from './useOutsideDrafts';
import { versionName } from './editLabels';
import { DraftTabs } from './components/DraftTabs';
import { EditList } from './components/EditList';
import { VideoExport } from './components/VideoExport';
import { ResizableWorkspace } from './components/ResizableWorkspace';
import { VideoStart } from './components/VideoStart';
import { HeaderMenu } from './ui/HeaderMenu';
import type { VideoWorkspaceHandle } from './components/VideoWorkspace';
import { ShortcutDialog, FeedbackTrashDialog } from './components/WorkspaceDialogs';
import { SavedRequestContext } from './components/SavedRequestContext';
import type { ImageOverlayPreview } from './components/ImagePlacementOverlay';
import './components/RequestContext.css';

// Secondary surfaces load on first use, so opening a video does not wait for editing or generation code.
const LayerPanel = lazy(() => import('./components/LayerPanel').then(module => ({ default: module.LayerPanel })));
const PlanDialog = lazy(() => import('./components/PlanDialog').then(module => ({ default: module.PlanDialog })));
const PremiereExportDialog = lazy(() => import('./components/PremiereExportDialog').then(module => ({ default: module.PremiereExportDialog })));
const VertexImageDialog = lazy(() => import('./components/VertexImageDialog').then(module => ({ default: module.VertexImageDialog })));
const VertexAudioDialog = lazy(() => import('./components/VertexAudioDialog').then(module => ({ default: module.VertexAudioDialog })));
const VertexVideoDialog = lazy(() => import('./components/VertexVideoDialog').then(module => ({ default: module.VertexVideoDialog })));

/** Mounts its children the first time `when` is true and keeps them mounted, so a closed dialog keeps its state. */
function Deferred({ when, children }: { when: boolean; children: ReactNode }) {
  const used = useRef(false);
  if (when) used.current = true;
  return used.current ? <Suspense fallback={null}>{children}</Suspense> : null;
}

export function App() {
  const [data, setData] = useState<AppState|null>(null);
  const layout = useShortsLayout(data?.asset);
  const [empty, setEmpty] = useState(false);
  const [editingMode, setEditingMode] = useState(false);
  const [projectPanelOpen, setProjectPanelOpen] = useState(false);
  const [feedbackPanelOpen, setFeedbackPanelOpen] = useState(true);
  const [feedbackAnchorMode, setFeedbackAnchorMode] = useState<'point'|'range'>('point');
  const [exportOpen, setExportOpen] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [vertexImageOpen, setVertexImageOpen] = useState(false);
  const [vertexAudioOpen, setVertexAudioOpen] = useState(false);
  const [vertexVideoOpen, setVertexVideoOpen] = useState(false);
  const [premiereOpen, setPremiereOpen] = useState(false);
  const [premiereResult, setPremiereResult] = useState<PremiereExportResult | null>(null);
  const [premiereError, setPremiereError] = useState('');
  const premiereInFlight = useRef(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const feedbackMutationInFlight = useRef(false);
  const [exportResult, setExportResult] = useState<FeedbackExportResult | null>(null);
  const [exportError, setExportError] = useState('');
  const exportInFlight = useRef(false);
  const initialized = useRef(false);
  const [error, setError] = useState('');
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [busy, setBusy] = useState(false);
  const [composerActive, setComposerActive] = useState(false);
  const [voiceAnchorLocked, setVoiceAnchorLocked] = useState(false);
  const [draftContent, setDraftContent] = useState(false);
  const [supplementDraft, setSupplementDraft] = useState(false);
  const [layerDraftOpen, setLayerDraftOpen] = useState(false);
  const [feedbackRevealToken, setFeedbackRevealToken] = useState(0);
  const [loadingFile, setLoadingFile] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgressState | null>(null);
  const importAbort = useRef<AbortController | null>(null);
  const [selectedId, setSelectedId] = useState<string|null>(null);
  const [selectedRangeIndex, setSelectedRangeIndex] = useState(0);
  const [currentFrame, setCurrentFrame] = useState(0);
  const [focusFrameToken, setFocusFrameToken] = useState(0);
  const [range, setRange] = useState({ in: 0, out: 1 });
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [drawingGeneration, setDrawingGeneration] = useState(0);
  const [drawingHistoryAvailable, setDrawingHistoryAvailable] = useState(false);
  const resetDrawingHistory = useCallback(() => { setDrawingGeneration(value => value + 1); setDrawingHistoryAvailable(false); }, []);
  const [previewOpId, setPreviewOpId] = useState<string|null>(null);
  const drawingContext = useRef(0);
  const draftFrame = useRef(0);
  const liveFrame = useRef(currentFrame);
  liveFrame.current = currentFrame;
  const [compare, setCompare] = useState(false);
  const [panel, setPanel] = useState<'feedback' | 'edits'>('feedback');
  const [showAssets, setShowAssets] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [pastedPlan, setPastedPlan] = useState('');
  const [notice, showNotice] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null);
  const setNotice = useCallback((text: string, run?: () => void, label = '되돌리기') => showNotice(text ? { text, action: run && { label, run } } : null), []);
  const [lastSaved, setLastSaved] = useState<{ frameIn: number; frameOut: number; kind: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const feedbackExpandRef = useRef<HTMLButtonElement>(null);
  const feedbackCollapseRef = useRef<HTMLButtonElement>(null);
  const workspacePlaybackRef = useRef<VideoWorkspaceHandle>(null);
  const markerRequests = useRef(new Set<string>());
  const load = useCallback(async (signal?: AbortSignal) => {
    const state = await api<BootstrapState>('/api/state', 'GET', undefined, signal);
    signal?.throwIfAborted();
    setLocalOnly(Boolean(state.capabilities.localOnly));
    if ('empty' in state) { setEmpty(true); setData(null); return state; }
    setEmpty(false); setData(state);
    if (!initialized.current) {
      setCurrentFrame(0); drawingContext.current = 0; draftFrame.current = 0;
      setRange({ in: 0, out: 1 }); setFeedbackAnchorMode('point'); setSelectedId(null);
      initialized.current = true;
    }
    return state;
  }, []);
  const [bootAttempt, setBootAttempt] = useState(0);
  useEffect(() => {
    // A file import already reloads state and restores its preview position.
    // A late response to a previous boot attempt must not replace it.
    if (empty || data || loadingFile) return;
    const controller = new AbortController();
    let timer = 0;
    const retry = () => setBootAttempt(attempt => attempt + 1);
    void load(controller.signal).then(() => { if (!controller.signal.aborted) setError(''); }).catch(error => {
      if (controller.signal.aborted) return;
      setError(error.message);
      timer = window.setTimeout(retry, Math.min(10_000, 1000 * (bootAttempt + 1)));
    });
    window.addEventListener('online', retry);
    return () => { controller.abort(); window.clearTimeout(timer); window.removeEventListener('online', retry); };
  }, [load, empty, data, loadingFile, bootAttempt]);
  useEffect(() => { if (!notice) return; const timeout = setTimeout(() => showNotice(null), notice.action ? 9000 : 5000); return () => clearTimeout(timeout); }, [notice]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.repeat || target?.closest('input, textarea, select, [contenteditable], dialog, [role="dialog"]')) return;
      const key = shortcutKey(event);
      if (key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey || key === '/' && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault(); setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    // A file dropped beside a drop target would replace the whole app with that file and lose the draft.
    const ignore = (event: DragEvent) => { if (!event.defaultPrevented && event.dataTransfer?.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; } };
    window.addEventListener('dragover', ignore); window.addEventListener('drop', ignore);
    return () => { window.removeEventListener('dragover', ignore); window.removeEventListener('drop', ignore); };
  }, []);
  const version = data?.versions.find(v => v.id === data.project.activeVersionId) ?? data?.versions[0];
  const clips = useTimelineClips({ data, version, reload: load, onError: setError, onNotice: setNotice });
  /** What is tied to the frames of the version on screen has to be finished before those frames move. */
  const editBlocked = loadingFile ? '영상을 가져오는 중입니다.' : drawings.length ? '그린 위치 메모를 먼저 피드백으로 저장하거나 지워 주세요.' : composerActive || voiceAnchorLocked ? '녹음이나 첨부를 먼저 마무리해 주세요.' : layerDraftOpen ? '그래픽 수정을 먼저 저장하거나 취소해 주세요.' : '';
  const standing = useRef({ version, range, reviewing: Boolean(selectedId) });
  standing.current = { version, range, reviewing: Boolean(selectedId) };
  /** Another step or version takes the screen at the same scene, together with everything that points at a frame. */
  const adoptState = useCallback((state: AppState, place: EditPlace = {}) => {
    const { version: from, range, reviewing } = standing.current, next = state.versions.find(item => item.id === state.project.activeVersionId);
    if (!from || !next || next.id === from.id) { setData(state); return; }
    const frame = Math.min(place.frame ?? followFrame(from, next, workspacePlaybackRef.current?.pauseAndReadFrame() ?? liveFrame.current), next.durationFrames - 1);
    // A range of saved feedback is not the draft's own: that one stays with its scenes.
    const kept = place.keepRange || reviewing ? followRange(from, next, range) : null, isRange = Boolean(kept && kept.out - kept.in > 1);
    // At once, because the next edit in line starts from what this one shows.
    flushSync(() => {
      setData(state); setCurrentFrame(frame); setPreviewOpId(null); resetDrawingHistory();
      setRange(kept ?? { in: frame, out: Math.min(frame + 1, next.durationFrames) }); if (!isRange) setFeedbackAnchorMode('point');
      draftFrame.current = reviewing ? followFrame(from, next, draftFrame.current) : frame;
      drawingContext.current = followFrame(from, next, drawingContext.current);
      if (next.edits && state.drafts.some(draft => draft.id === next.draftId && draft.proposal && !draft.proposal.acceptedAt)) { if (next.draftId !== from.draftId) setPanel('edits'); }
      else if (!next.draftId) setPanel('feedback');
    });
  }, [resetDrawingHistory]);
  const drafts = useDrafts({ data, version, blocked: editBlocked, onState: adoptState, onError: setError, onNotice: setNotice });
  const history = useMemo(() => mergeHistory(drafts.history, clips.history), [drafts.history, clips.history]);
  const selectedComment = data?.comments.find(comment => comment.id === selectedId);
  const selectedOrigin = data?.versions.find(item => item.id === selectedComment?.versionId);
  const projection = useMemo(() => selectedComment && version ? projectComment(selectedComment, selectedOrigin, version) : null, [selectedComment, selectedOrigin, version]);
  const drawingProjections = useMemo(() => selectedComment && version ? projectDrawings(selectedComment, selectedOrigin, version) : [], [selectedComment, selectedOrigin, version]);
  const selectedDrawings = useMemo(() => drawingProjections.filter(item => item.status === 'present').map(item => item.drawing), [drawingProjections]);
  const savedDrawingGroups = useMemo(() => groupDrawings(selectedDrawings, 0), [selectedDrawings]);
  const selectedProjectedRange = projection?.ranges[selectedRangeIndex] ?? projection?.ranges[0];
  const draftPending = draftContent || drawings.length > 0;
  const draftReturnable = draftPending || drawingHistoryAvailable;
  const reviewRange = selectedComment ? selectedProjectedRange ? { in: selectedProjectedRange.frameIn, out: selectedProjectedRange.frameOut } : { in: 0, out: 1 } : range;
  const rangeActive = selectedComment ? Boolean(selectedProjectedRange && selectedProjectedRange.frameOut - selectedProjectedRange.frameIn > 1) : feedbackAnchorMode === 'range';
  const approved = data?.ops.filter(op => op.status === 'approved' && op.type !== 'note' && isSameVersion(data.versions.find(item => item.id === op.versionId), version)) ?? [];
  const draftLocked = busy || loadingFile || composerActive || voiceAnchorLocked || layerDraftOpen;
  const unsavedWork = savingFeedback || draftPending || supplementDraft || layerDraftOpen || composerActive || Boolean(clips.retrySave);
  useEffect(() => {
    // Typed composer text is recoverable locally; drawings, uploads, recordings and card edits are not, so warn before leaving.
    if (!unsavedWork) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsavedWork]);
  const mutate = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try {
      const result = await confirmedMutation(action, load);
      if (result.refreshError) setError(`작업은 저장했습니다. 화면을 갱신하려면 다시 연결하세요. ${(result.refreshError as Error).message}`);
    } catch (error) { setError((error as Error).message); throw error; }
    finally { setBusy(false); }
  }, [load]);
  const acceptInterpretation = useCallback((result: InterpretResult) => setData(state => state ? { ...state, comments: state.comments.map(comment => comment.id === result.comment.id ? result.comment : comment), ops: [...state.ops.filter(op => op.commentId !== result.comment.id), ...result.ops] } : state), []);
  const onOp = useCallback(async (id: string, patch: Record<string, unknown>) => { try { await mutate(async () => { const op = await api<EditOp>(`/api/ops/${id}`, 'PATCH', patch); setData(state => state ? { ...state, ops: state.ops.map(item => item.id === id ? op : item), comments: state.comments.map(comment => comment.id === op.commentId ? { ...comment, status: op.status === 'approved' ? 'approved' : 'interpreted' } : comment) } : state); }); return true; } catch { return false; } }, [mutate]);
  const onInterpret = useCallback(async (id: string) => { try { await mutate(async () => acceptInterpretation(await api<InterpretResult>(`/api/comments/${id}/interpret`, 'POST', {}))); } catch { /* displayed in app */ } }, [mutate, acceptInterpretation]);
  const onPrepareContextBundle = useCallback(async (id: string) => {
    setBusy(true); setError('');
    try { return await api<PreparedContextBundle>(`/api/comments/${id}/context-bundle`, 'POST', {}); }
    catch (error) { setError((error as Error).message); return null; }
    finally { setBusy(false); }
  }, []);
  async function exportPremiere() {
    if (!version || !data || busy || loadingFile || composerActive || feedbackMutationInFlight.current || premiereInFlight.current) return;
    if (draftPending || supplementDraft || layerDraftOpen) { setError('작성 중인 피드백을 먼저 저장한 뒤 내보내 주세요.'); return; }
    premiereInFlight.current = true; setPremiereOpen(true); setPremiereResult(null); setPremiereError(''); setBusy(true);
    try { setPremiereResult(await api<PremiereExportResult>('/api/premiere-exports', 'POST', { versionId: version.id })); }
    catch (error) { setPremiereError(error instanceof Error ? error.message : 'Premiere 연동 자료를 준비하지 못했습니다.'); }
    finally { premiereInFlight.current = false; setBusy(false); }
  }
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
  async function exportFeedback() {
    if (!version || !data || !data.comments.length || busy || loadingFile || composerActive || feedbackMutationInFlight.current || exportInFlight.current) return;
    if (draftPending || supplementDraft || layerDraftOpen) { setError('작성 중인 피드백을 먼저 저장한 뒤 내보내 주세요.'); return; }
    exportInFlight.current = true; setExportOpen(true); setExportResult(null); setExportError(''); setBusy(true);
    try { setExportResult(await api<FeedbackExportResult>('/api/feedback-exports', 'POST', { versionId: version.id })); }
    catch (error) { setExportError(error instanceof Error ? error.message : '피드백 자료를 준비하지 못했습니다.'); }
    finally { exportInFlight.current = false; setBusy(false); }
  }
  const onLayerChange = useCallback(async (layer: RenderLayer, input: LayerChangeInput) => {
    if (!version) return false;
    try {
      await mutate(async () => {
        const result = await api<LayerChangeResult>(`/api/versions/${encodeURIComponent(version.id)}/layers/${encodeURIComponent(layer.id)}/changes`, 'POST', input);
        setData(state => state ? { ...state, comments: [...state.comments, result.comment], ops: [...state.ops, result.op] } : state);
        if (!selectedId) draftFrame.current = liveFrame.current;
        setSelectedId(result.comment.id); setSelectedRangeIndex(0); setPreviewOpId(null); setFeedbackRevealToken(value => value + 1);
        setCurrentFrame(result.comment.contextFrame ?? result.comment.frameIn); setFocusFrameToken(token => token + 1);
      });
      setNotice(`${input.action === 'remove' ? '제거' : '수정'} 요청을 저장했습니다. 요청 카드에서 승인한 뒤 ‘승인한 요청 적용’을 누르세요.`);
      return true;
    } catch { return false; }
  }, [version?.id, mutate, selectedId]);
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
        if (selectedId === id) { setSelectedId(null); setSelectedRangeIndex(0); setPreviewOpId(null); setCurrentFrame(draftFrame.current); setFocusFrameToken(value => value + 1); }
      });
      setNotice('피드백을 휴지통으로 옮겼습니다.', () => void restoreComment.current(id)); return true;
    } catch { return false; }
    finally { feedbackMutationInFlight.current = false; }
  }, [mutate, selectedId]);
  // Timestamp a routine request without stopping playback, changing the selection,
  // discarding the draft or running interpretation. The response is the saved card.
  const onQuickFeedback = useCallback(async (preset: FeedbackPreset) => {
    if (!version || feedbackMutationInFlight.current) return;
    const frame = workspacePlaybackRef.current?.readFrame() ?? liveFrame.current;
    const span = !selectedId && feedbackAnchorMode === 'range' ? range : { in: frame, out: frame + 1 };
    feedbackMutationInFlight.current = true;
    // Short local saves finish in one UI update. Only show a busy state when a
    // slower disk needs it, retaining the in-flight guard from the first tick.
    const delayed = window.setTimeout(() => setSavingFeedback(true), 120);
    try {
      const comment = await api<Comment>('/api/comments', 'POST', {
        versionId: version.id, frameIn: span.in, frameOut: span.out, contextFrame: frame,
        kind: 'request', category: preset.category, text: preset.text, drawings: [], attachmentIds: [],
      });
      setData(state => !state || !state.versions.some(item => item.id === version.id) || state.comments.some(item => item.id === comment.id)
        ? state : { ...state, comments: [...state.comments, comment] });
      setLastSaved({ frameIn: comment.frameIn, frameOut: comment.frameOut, kind: 'request' });
      setNotice(`${time(comment.frameIn)} · ${preset.label} 피드백 저장`, () => void onDeleteComment(comment.id));
    } catch (error) { setError((error as Error).message); }
    finally { window.clearTimeout(delayed); feedbackMutationInFlight.current = false; setSavingFeedback(false); }
  }, [version, feedbackAnchorMode, range, selectedId, onDeleteComment, setNotice]);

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
  async function onSubmit(text: string, attachmentIds: string[], voiceAssetId?: string, anchor?: RequestAnchor, options: RequestOptions = { kind: 'request', interpretNow: false }) {
    if (!version) throw new Error('피드백을 남길 영상을 찾지 못했습니다.');
    const target = anchor ?? range;
    // Text has an immutable frame and no dependent uploads. Saving it must
    // not pause the player, re-select a card or disable the next keystroke.
    if (options.textOnly && anchor && !attachmentIds.length && !voiceAssetId && !options.interpretNow) {
      const comment = await api<Comment>('/api/comments', 'POST', {
        versionId: version.id, frameIn: anchor.in, frameOut: anchor.out, contextFrame: anchor.contextFrame,
        kind: options.kind, category: options.category, sceneDescription: options.sceneDescription, text, drawings: [], attachmentIds: [],
      }).catch(error => {
        // A short outage may go unnoticed between two successful pulses.
        // Re-read the list once instead of repeating a possibly saved POST.
        if (error instanceof ConnectionError) recheck();
        throw error;
      });
      setData(state => !state || !state.versions.some(item => item.id === version.id) || state.comments.some(item => item.id === comment.id)
        ? state : { ...state, comments: [...state.comments, comment] });
      setLastSaved({ frameIn: comment.frameIn, frameOut: comment.frameOut, kind: comment.kind ?? 'request' });
      setNotice(`${time(comment.frameIn)} · ${options.kind === 'note' ? '메모' : '피드백'} 저장`, () => void onDeleteComment(comment.id));
      return;
    }
    await mutate(async () => {
      const anchoredDrawings = (anchor?.drawings ?? drawings).map(drawing => ({ ...drawing, frame: drawingFrame(drawing, anchor?.contextFrame ?? drawingContext.current) }));
      const comment = await api<Comment>('/api/comments', 'POST', { versionId: version.id, frameIn: target.in, frameOut: target.out, contextFrame: anchor?.contextFrame ?? currentFrame, kind: options.kind, category: options.category, sceneDescription: options.sceneDescription, text, drawings: anchoredDrawings, attachmentIds, voiceAssetId });
      setData(state => state ? { ...state, comments: [...state.comments, comment] } : state);
      setLastSaved({ frameIn: comment.frameIn, frameOut: comment.frameOut, kind: comment.kind ?? 'request' });
      setSelectedId(comment.id); setSelectedRangeIndex(0); setDrawings([]); resetDrawingHistory(); setRange({ in: comment.frameIn, out: comment.frameOut });
      drawingContext.current = comment.contextFrame ?? comment.frameIn; draftFrame.current = drawingContext.current; setCurrentFrame(drawingContext.current); setFocusFrameToken(token => token + 1);
      if (editingMode && options.interpretNow && options.kind === 'request') {
        try { acceptInterpretation(await api<InterpretResult>(`/api/comments/${comment.id}/interpret`, 'POST', {})); }
        catch (error) { setError(`요청은 저장했습니다. 카드의 ‘요청 해석’으로 다시 시도하세요. ${(error as Error).message}`); }
      } else setNotice(options.kind === 'note' ? '메모를 저장했습니다.' : '피드백을 저장했습니다. 내용을 모아 전달 자료로 내보낼 수 있습니다.');
    });
  }
  const { onOpen: openDraft, onSelect: selectEdit } = drafts;
  /** Shows another version at the scene that is on screen. Typed text stays in the composer and keeps its scene. */
  const selectVersion = useCallback(async (target: Version) => {
    if (target.id === version?.id) return true;
    const opened = await openDraft(target);
    if (opened) { setSelectedId(null); setPreviewOpId(null); }
    return opened;
  }, [openDraft, version?.id]);
  const showDraft = useRef<(id: string) => void>(() => {});
  showDraft.current = id => { const draft = data?.drafts.find(item => item.id === id), target = data?.versions.find(item => draft && item.id === headId(draft)); if (target) void selectVersion(target); };
  const announceDrafts = useCallback((fresh: Draft[]) => {
    const draft = fresh.at(-1)!;
    setNotice(`‘${draft.label}’ 편집안${fresh.length > 1 ? ` 외 ${fresh.length - 1}개가` : '이'} 도착했습니다. 렌더 없이 바로 볼 수 있습니다.`, () => showDraft.current(draft.id), '열어 보기');
  }, [setNotice]);
  const { disconnected, recheck } = useOutsideDrafts({ data, paused: busy || loadingFile, onRefresh: drafts.onRefresh, onArrive: announceDrafts });
  useEffect(() => {
    // An AI's answer can be pasted anywhere in the app; a text field keeps what is pasted into it.
    const paste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null, text = event.clipboardData?.getData('text/plain') ?? '';
      if (event.defaultPrevented || target?.closest?.('input, textarea, select, [contenteditable], dialog, [role="dialog"]') || !hasPlan(text)) return;
      event.preventDefault(); setPastedPlan(text); setPlanOpen(true);
    };
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, []);
  const closePlan = useCallback(() => { setPlanOpen(false); setPastedPlan(''); }, []);
  const { onPlan } = drafts;
  const openPlan = useCallback(async (answer: string, versionId: string) => {
    const opened = await onPlan(answer, versionId);
    if (opened) { closePlan(); setSelectedId(null); setPreviewOpId(null); setFeedbackPanelOpen(true); }
    return opened;
  }, [onPlan, closePlan]);
  const selectComment = useCallback((comment: Comment, rangeIndex?: number, reveal = false, focusFrame?: number) => {
    if (!data || !version || busy || loadingFile || composerActive || layerDraftOpen) return;
    setPreviewOpId(null); selectEdit(null);
    if (!selectedId) draftFrame.current = liveFrame.current;
    const origin = data.versions.find(v => v.id === comment.versionId);
    const projected = projectComment(comment, origin, version);
    const index = rangeIndex ?? Math.max(0, projected.ranges.findIndex(item => projected.contextFrame !== null && projected.contextFrame >= item.frameIn && projected.contextFrame < item.frameOut));
    setSelectedId(comment.id); setSelectedRangeIndex(index);
    if (reveal) { setFeedbackPanelOpen(true); setPanel('feedback'); setFeedbackRevealToken(value => value + 1); }
    // Detailed drawing tracks can point outside the comment's range, including a surviving drawing after a cut.
    const explicitFrame = focusFrame !== undefined && Number.isFinite(focusFrame) ? Math.max(0, Math.min(version.durationFrames - 1, Math.round(focusFrame))) : undefined;
    const targetFrame = explicitFrame ?? (projected.status === 'deleted' ? null : rangeIndex === undefined ? projected.contextFrame ?? projected.ranges[index]?.frameIn : projected.ranges[index]?.frameIn);
    if (targetFrame !== null && targetFrame !== undefined) { setCurrentFrame(targetFrame); setFocusFrameToken(token => token + 1); }
    if (projected.status === 'deleted') setNotice('이 요청의 구간은 현재 버전에서 삭제됐습니다. 작성 버전에서 확인할 수 있습니다.');
    else if (projected.status === 'unavailable') setNotice('현재 버전에 표시할 요청 구간을 확인할 수 없습니다. 작성 버전에서 확인하세요.');
  }, [data?.versions, version, selectedId, busy, loadingFile, composerActive, layerDraftOpen, selectEdit]);
  const selectAuthored = useCallback((comment: Comment) => {
    if (!data || busy || loadingFile || composerActive || layerDraftOpen) return;
    const origin = data.versions.find(item => item.id === comment.versionId);
    if (!origin) { setError('요청을 작성한 버전을 찾을 수 없습니다.'); return; }
    if (origin.id === version?.id) { selectComment(comment); return; }
    void selectVersion(origin).then(changed => {
      if (!changed) return;
      setSelectedId(comment.id); setSelectedRangeIndex(0); setPreviewOpId(null);
      setCurrentFrame(comment.contextFrame ?? comment.frameIn); setFocusFrameToken(token => token + 1);
    });
  }, [data?.versions, busy, loadingFile, composerActive, layerDraftOpen, version?.id, selectVersion, selectComment]);
  const composeAtPlayhead = useCallback((focus = true) => {
    if (!version || busy || loadingFile || composerActive || layerDraftOpen) return;
    const player = workspacePlaybackRef.current;
    const live = player?.isPlaying() && !drawings.length && !(selectedComment && draftReturnable);
    const plan = planPlayerCompose({
      liveFrame: (live ? player?.readFrame() : player?.pauseAndReadFrame()) ?? liveFrame.current,
      durationFrames: version.durationFrames,
      reviewing: Boolean(selectedComment), draftReturnable, draftFrame: draftFrame.current,
      range, anchorMode: feedbackAnchorMode,
    });
    if (!plan) return;
    const open = () => {
      if (plan.action === 'new') {
        setRange(plan.range); setFeedbackAnchorMode(plan.anchorMode);
        setDrawings([]); resetDrawingHistory(); drawingContext.current = plan.frame;
      }
      draftFrame.current = plan.frame;
      setFeedbackPanelOpen(true); setPanel('feedback');
      setSelectedId(null); setPreviewOpId(null);
      if (!live) { setCurrentFrame(plan.frame); setFocusFrameToken(token => token + 1); }
    };
    // When the panel was collapsed it must be visible before focus(). Waiting
    // for the next animation frame lets fast typing hit timeline shortcuts.
    if (focus) { flushSync(open); textareaRef.current?.focus(); }
    else open();
    return plan.frame;
  }, [version, busy, loadingFile, composerActive, layerDraftOpen, selectedComment, draftReturnable, range, feedbackAnchorMode, resetDrawingHistory, drawings.length]);
  const startText = () => {
    const player = workspacePlaybackRef.current;
    const frame = selectedComment ? composeAtPlayhead(false) : player?.readFrame();
    return player?.isPlaying() ? frame : undefined;
  };
  const restoreDraftAnchor = useCallback((anchor: ComposerDraftAnchor) => {
    if (!version || draftLocked || drawings.length) return false;
    const last = Math.max(0, version.durationFrames - 1), clamp = (frame: number) => Math.max(0, Math.min(last, frame));
    const frameIn = clamp(anchor.in), frameOut = Math.max(frameIn + 1, Math.min(version.durationFrames, anchor.out)), frame = clamp(anchor.contextFrame);
    workspacePlaybackRef.current?.pauseAndReadFrame();
    setSelectedId(null); setPreviewOpId(null); setFeedbackPanelOpen(true);
    setRange({ in: frameIn, out: frameOut }); setFeedbackAnchorMode(anchor.mode === 'range' && frameOut - frameIn > 1 ? 'range' : 'point');
    drawingContext.current = frame; draftFrame.current = frame; setCurrentFrame(frame); setFocusFrameToken(token => token + 1);
    return true;
  }, [version, draftLocked, drawings.length]);
  const toggleFeedbackPanel = useCallback(() => {
    const open = !feedbackPanelOpen;
    setFeedbackPanelOpen(open);
    requestAnimationFrame(() => (open ? feedbackCollapseRef.current : feedbackExpandRef.current)?.focus({ preventScroll: true }));
  }, [feedbackPanelOpen]);
  const feedbackHeaderActions = useMemo(() => <>
    <button type="button" className="feedback-compose-action" data-returning={Boolean(selectedComment && draftReturnable)} aria-label={selectedComment && draftReturnable ? '작성 중인 초안으로 돌아가기' : '현재 시점에 피드백 쓰기'} disabled={busy || loadingFile || composerActive || layerDraftOpen} onClick={() => composeAtPlayhead()} title={selectedComment && draftReturnable ? '작성 중인 초안으로 돌아가기 (C)' : '현재 시점에 피드백 쓰기 (C)'} aria-keyshortcuts="C">
      {selectedComment && draftReturnable ? <CornerUpLeft size={16}/> : <SquarePen size={16}/>}<span>{selectedComment && draftReturnable ? '초안으로' : '피드백 쓰기'}</span><kbd aria-hidden="true">C</kbd>
    </button>
    <button ref={feedbackCollapseRef} type="button" className="feedback-panel-toggle" aria-label="댓글 패널 접기" aria-expanded={feedbackPanelOpen} aria-controls="feedback-panel-content" disabled={composerActive || layerDraftOpen} title="댓글 패널 접기" onClick={toggleFeedbackPanel}><PanelRightClose size={18}/></button>
  </>, [busy, loadingFile, composerActive, layerDraftOpen, selectedComment, draftReturnable, composeAtPlayhead, feedbackPanelOpen, toggleFeedbackPanel]);
  function changeAnchorMode(mode: 'point' | 'range') {
    if (!version || draftLocked) return;
    const frame = selectedComment ? composeAtPlayhead(false) : workspacePlaybackRef.current?.pauseAndReadFrame() ?? liveFrame.current;
    if (frame === undefined) return;
    setRange({ in: frame, out: Math.min(frame + 1, version.durationFrames) });
    setFeedbackAnchorMode(mode);
  }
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
  // Marker loops reuse the draft I/O range, so a later feedback lands on the looped span.
  function loopMarkers(next: { in: number; out: number }) {
    if (!version || draftLocked) return false;
    setSelectedId(null); setPreviewOpId(null);
    setRange(next); setFeedbackAnchorMode('range');
    if (!draftReturnable) draftFrame.current = next.in;
    return true;
  }
  function clearRange() {
    if (selectedComment) { composeAtPlayhead(false); return; }
    changeAnchorMode('point');
  }
  function composeFromSaved(copyDrawings = false, copyFrame?: number) {
    if (busy || loadingFile || composerActive || layerDraftOpen) return;
    if (selectedComment && (!draftReturnable || copyDrawings && !draftPending)) {
      if (!selectedProjectedRange) { setNotice('작성 버전에서 요청 구간을 확인한 뒤 새 요청을 남겨 주세요.'); return; }
      const copyGroup = copyDrawings ? savedDrawingGroups.find(group => group.frame === copyFrame) : undefined;
      if (copyDrawings && !copyGroup) { setNotice('복사할 그림의 장면을 선택해 주세요. 삭제된 그림은 작성 버전에서 확인할 수 있습니다.'); return; }
      const draft = createProjectedRequestDraft(selectedComment, projection, selectedRangeIndex, copyDrawings, copyGroup ? { drawings: copyGroup.drawings, contextFrame: copyGroup.frame } : undefined);
      if (!draft) { setNotice('현재 버전에서 요청 구간과 그림 위치를 확인해 주세요.'); return; }
      setRange({ in: draft.in, out: draft.out });
      setFeedbackAnchorMode(draft.out - draft.in > 1 ? 'range' : 'point');
      setDrawings(draft.drawings);
      resetDrawingHistory();
      drawingContext.current = draft.contextFrame;
      draftFrame.current = drawingContext.current;
    }
    if (!selectedComment && !draftReturnable) draftFrame.current = currentFrame;
    setFeedbackPanelOpen(true); setSelectedId(null); setPreviewOpId(null); setCurrentFrame(draftFrame.current); setFocusFrameToken(token => token + 1);
    requestAnimationFrame(() => textareaRef.current?.focus());
  }
  /** Requests that were approved become edits of a draft at once; the original and every rendered file stay as they are. */
  async function applyApproved() {
    if (approved.length) await drafts.onEdit({ opIds: approved.map(op => op.id) }, { keepRange: true });
  }
  const feedbackNumbers = useMemo(() => new Map(data?.comments.map((comment, index) => [comment.id, index + 1])), [data?.comments]);
  const feedbackNumber = useCallback((id: string) => feedbackNumbers.get(id) ?? null, [feedbackNumbers]);
  const openEdit = useCallback((edit: DraftEdit) => workspacePlaybackRef.current?.openEdit(edit.key), []);
  const openFeedback = useCallback((id: string) => { const comment = data?.comments.find(item => item.id === id); if (comment) selectComment(comment, undefined, true); }, [data?.comments, selectComment]);
  const closeOverlayPreview = useCallback(() => setPreviewOpId(null), []);
  const previewOp = data?.ops.find(op => op.id === previewOpId && op.versionId === version?.id);
  const previewAsset = data?.attachments.find(asset => asset.id === previewOp?.params.assetRef);
  const imageOverlay = useMemo<ImageOverlayPreview|null>(() => previewOp?.params.kind === 'image' && !previewOp.layerChange && previewAsset ? {
    id: previewOp.id, assetUrl: previewAsset.mediaUrl, name: previewAsset.name,
    region: previewOp.region ?? { x: 0.12, y: 0.16, w: 0.76, h: 0.22 },
    editable: !busy && !layerDraftOpen && !supplementDraft && previewOp.status !== 'applied',
    onRegionChange: region => supplementDraft ? Promise.resolve(false) : onOp(previewOp.id, { region, status: 'proposed' }), onClose: closeOverlayPreview,
  } : null, [previewOp, previewAsset, busy, layerDraftOpen, supplementDraft, onOp, closeOverlayPreview]);
  const previewOverlay = useCallback((id: string) => {
    if (busy || loadingFile || composerActive || layerDraftOpen) return;
    const op = data?.ops.find(item => item.id === id);
    const comment = data?.comments.find(item => item.id === op?.commentId);
    const target = data?.versions.find(item => item.id === op?.versionId);
    if (!op || !comment || !target || op.layerChange) return;
    const openPreview = () => { if (!selectedId) draftFrame.current = liveFrame.current; setSelectedId(comment.id); setSelectedRangeIndex(0); setCurrentFrame(comment.contextFrame ?? comment.frameIn); setFocusFrameToken(token => token + 1); setPreviewOpId(id); };
    if (op.versionId !== version?.id) void selectVersion(target).then(changed => { if (changed) openPreview(); });
    else openPreview();
  }, [data?.ops, data?.comments, data?.versions, version?.id, selectVersion, selectedId, busy, loadingFile, composerActive, layerDraftOpen]);
  async function insertDrawings() {
    if (!drawings.length || busy || composerActive || voiceAnchorLocked || layerDraftOpen) return;
    if (groupDrawings(drawings, drawingContext.current).length > 1) { setNotice('그림을 요청으로 저장한 뒤, 영상에 넣을 장면의 그림을 새 요청으로 복사하세요.'); return; }
    try { await onSubmit('이 그림과 도형을 그대로 영상에 넣어줘', [], undefined, undefined, { kind: 'request', interpretNow: true }); setNotice('그림 삽입 요청을 저장했습니다. 카드에서 해석 결과를 확인하세요.'); } catch { /* displayed */ }
  }
  async function importFile(file: File) {
    if (clips.retrySave) { setError('저장이 확인되지 않은 클립이 있습니다. 먼저 클립을 다시 저장하세요.'); return; }
    if (draftPending || supplementDraft || layerDraftOpen) { setError('작성 중인 요청과 그래픽 수정을 먼저 저장하거나 취소하세요.'); return; }
    if (importAbort.current) return;
    const controller = new AbortController(); importAbort.current = controller;
    workspacePlaybackRef.current?.pauseAndReadFrame();
    const player = createRef<HTMLVideoElement>();
    setLoadingFile(true); setError('');
    setImportProgress({ name: file.name, preview: { file, player }, stage: 'receiving', progress: 0, sentBytes: 0, totalBytes: file.size, stageStartedAt: Date.now() });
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
      const seconds = player.current?.currentTime ?? 0;
      setData(null); setEmpty(false); initialized.current = false;
      const imported = await load();
      if ('empty' in imported) return;
      const { fps, durationFrames } = imported.asset;
      const frame = Math.min(durationFrames - 1, Math.floor(Math.max(0, seconds) * fps + 1e-6));
      setCurrentFrame(frame); setRange({ in: frame, out: frame + 1 });
      drawingContext.current = draftFrame.current = frame;
      setSelectedId(null); setDrawings([]); resetDrawingHistory(); setPreviewOpId(null); setCompare(false);
      setPanel('feedback'); setFeedbackAnchorMode('point'); setExportResult(null); setLastSaved(null);
      setNotice(frame ? `미리 보던 ${time(frame)}에서 이어집니다.` : '영상을 가져왔습니다. 구간을 선택하고 요청을 남겨보세요.');
    } catch (e) {
      if (isAbortError(e)) setNotice('영상 가져오기를 취소했습니다. 기존 작업은 그대로입니다.');
      else setError((e as Error).message);
    } finally { window.clearInterval(poll); importAbort.current = null; setImportProgress(null); setLoadingFile(false); }
  }
  const cancelImport = useCallback(() => importAbort.current?.abort(), []);
  /** A generated result goes through the same path as a file from disk, only when the user asks for it. */
  async function layGenerated(url: string, name: string) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`생성한 파일을 읽지 못했습니다. (HTTP ${response.status})`);
      const file = new File([await response.blob()], name, { type: response.headers.get('content-type') ?? '' });
      setVertexAudioOpen(false); setVertexVideoOpen(false);
      clips.onAddFiles([file], workspacePlaybackRef.current?.pauseAndReadPosition() ?? liveFrame.current);
    } catch (error) { setError((error as Error).message); }
  }
  const onLay = data ? (url: string, name: string) => void layGenerated(url, name) : undefined;
  const vertexDialogs = <>
    <Deferred when={vertexImageOpen}><VertexImageDialog open={vertexImageOpen} onClose={() => setVertexImageOpen(false)}/></Deferred>
    <Deferred when={vertexAudioOpen}><VertexAudioDialog open={vertexAudioOpen} onClose={() => setVertexAudioOpen(false)} onLay={onLay}/></Deferred>
    <Deferred when={vertexVideoOpen}><VertexVideoDialog open={vertexVideoOpen} onClose={() => setVertexVideoOpen(false)} onLay={onLay}/></Deferred>
  </>;
  if (empty) return <><VideoStart busy={loadingFile} error={error} progress={importProgress} onCancel={cancelImport} onImport={importFile} onError={setError} onGenerate={localOnly ? undefined : () => setVertexImageOpen(true)} onGenerateAudio={localOnly ? undefined : () => setVertexAudioOpen(true)} onGenerateVideo={localOnly ? undefined : () => setVertexVideoOpen(true)}/>{vertexDialogs}</>;
  if (!data || !version) return <div className="boot"><span className="wordmark">INTERFERENCE</span><LoaderCircle className="spinning"/><p>{error || '로컬 영상을 준비하고 있습니다.'}</p>{error ? <><p role="status">자동으로 다시 연결하고 있습니다.</p><button className="primary" onClick={() => setBootAttempt(attempt => attempt + 1)}>지금 다시 연결</button></> : null}</div>;
  const working = busy || savingFeedback || loadingFile || composerActive || layerDraftOpen, unsaved = draftPending || supplementDraft || layerDraftOpen || Boolean(clips.retrySave);
  const draft = drafts.draft, proposing = Boolean(draft?.proposal && !draft.proposal.acceptedAt), showsEdits = panel === 'edits' && Boolean(draft);
  const base = comparisonBase(version, data.versions, data.drafts);
  const heading = draft ? <div className="rq-panel-switch" role="group" aria-label="오른쪽 패널에 표시할 내용">
    <button type="button" aria-pressed={!showsEdits} onClick={() => setPanel('feedback')}>{editingMode ? '편집 요청' : '댓글'}<small>{data.comments.length}</small></button>
    <button type="button" aria-pressed={showsEdits} disabled={composerActive || voiceAnchorLocked || layerDraftOpen} onClick={() => setPanel('edits')}>편집<small>{drafts.edits.length}</small></button>
  </div> : undefined;
  return <div className="app-shell">
    <header className="app-header">
      <div className="brand-block"><span className="wordmark">INTERFERENCE</span></div>
      <div className="header-title"><span className="project-name" title={`${data.project.name} · ${data.asset.width} × ${data.asset.height} · 30 fps`}>{data.project.name}</span><DraftTabs drafts={drafts} version={version} disabled={busy || loadingFile} onOpen={target => void selectVersion(target)}/><button type="button" className="plan-trigger" onClick={() => setPlanOpen(true)} title="AI에게 피드백을 글로 보내고, 받은 답을 시안으로 엽니다. 답을 복사한 뒤 화면에 바로 붙여넣어도 됩니다."><Sparkles size={14}/>AI 편집안</button></div>
      <div className="header-actions">
        {layout.wide ? <button type="button" className="shorts-toggle" aria-label="쇼츠 모드" aria-pressed={layout.shorts}
          title={layout.shorts ? '기본 배치로 전환' : '쇼츠 모드 · 영상을 왼쪽에, 댓글과 편집 도구를 오른쪽에 배치'}
          onClick={() => { layout.toggle(); if (!layout.shorts) setFeedbackPanelOpen(true); }}>
          <RectangleVertical size={16}/><span>쇼츠</span>
        </button> : null}
        {!localOnly && <HeaderMenu label="AI 생성" ariaLabel="AI 생성 메뉴" trailing={<ChevronDown size={14}/>}>
          <button className="quiet" onClick={() => setVertexImageOpen(true)} title="Vertex AI로 이미지를 생성합니다. 실행할 때만 모델을 호출합니다."><ImageIcon size={15}/>이미지 생성</button>
          <button className="quiet" onClick={() => setVertexAudioOpen(true)} title="Vertex AI로 음성을 생성합니다. 실행할 때만 모델을 호출합니다."><AudioLines size={15}/>음성 생성</button>
          <button className="quiet" onClick={() => setVertexVideoOpen(true)} title="Vertex AI로 영상을 생성합니다. 실행할 때만 모델을 호출합니다."><Clapperboard size={15}/>영상 생성</button>
        </HeaderMenu>}
        <input type="file" accept="video/*" hidden ref={fileRef} onChange={e => { const file = e.target.files?.[0]; if (file) void importFile(file); e.target.value = ''; }}/>
        <HeaderMenu label="더 보기" ariaLabel="추가 작업 옵션" icon={<MoreHorizontal size={18}/>}><button className="quiet" aria-pressed={editingMode} disabled={working} onClick={() => { setEditingMode(value => !value); setPreviewOpId(null); }} title="피드백 문장을 편집 명령으로 해석하고 승인하는 기능을 표시합니다.">{editingMode ? '요청 해석·승인 닫기' : '요청 해석·승인'}</button><button className="quiet" disabled={working || unsaved} onClick={() => void exportPremiere()} title="영상 없이 댓글·시간·투명 마크업을 Premiere로 전달">Premiere 연동</button></HeaderMenu>
        <button className="secondary" onClick={() => fileRef.current?.click()} disabled={working || unsaved}>{loadingFile ? <LoaderCircle size={16} className="spinning"/> : <FolderOpen size={16}/>}영상 열기</button>
        {editingMode && approved.length ? <button className="secondary" disabled={working || Boolean(drafts.blocked)} onClick={() => void applyApproved()} title={drafts.blocked || '승인한 요청을 시안에 바로 적용합니다. 렌더 없이 재생됩니다.'}><ListChecks size={16}/>승인한 요청 적용<span className="button-count">{approved.length}</span></button> : null}
        <VideoExport version={version} clips={clips} disabled={working || Boolean(clips.retrySave)} blocked={proposing ? '편집안을 ‘이대로 쓰기’로 정하면 MP4로 만들 수 있습니다.' : undefined}/>
        <button className="primary" disabled={!data.comments.length || working || unsaved} onClick={() => void exportFeedback()} title={unsaved ? '작성 중인 피드백을 먼저 저장하세요.' : '저장한 피드백 전체를 타임코드·스틸·그림과 묶습니다. 영상 파일은 포함하지 않습니다.'}><Package size={16}/>피드백 내보내기</button>
      </div>
    </header>
    <ResizableWorkspace projectOpen={projectPanelOpen} feedbackOpen={feedbackPanelOpen} shorts={layout.shorts}>
      <aside className="version-rail" aria-label="프로젝트 패널">
        <div className="rail-collapse-heading"><button type="button" className="rail-collapse-toggle" aria-label={projectPanelOpen ? '프로젝트 패널 접기' : '프로젝트 패널 펼치기'} aria-expanded={projectPanelOpen} aria-controls="project-panel-content" title={projectPanelOpen ? '프로젝트 접기' : '프로젝트 펼치기'} onClick={() => setProjectPanelOpen(value => !value)}>{projectPanelOpen ? <PanelLeftClose size={19}/> : <PanelLeftOpen size={19}/>}</button>{projectPanelOpen ? <span>프로젝트</span> : null}</div>
        {!projectPanelOpen ? <nav className="collapsed-project-tools" aria-label="프로젝트 빠른 메뉴"><button type="button" title="버전 기록" aria-label="버전 기록 펼치기" onClick={() => setProjectPanelOpen(true)}><Layers size={18}/></button><button type="button" title="첨부 보관함" aria-label="첨부 보관함" onClick={() => setShowAssets(true)}><Package size={18}/></button><button type="button" title="휴지통" aria-label="피드백 휴지통" onClick={() => setTrashOpen(true)}><Trash2 size={18}/></button></nav> : null}
        <div id="project-panel-content" className="version-rail-content" hidden={!projectPanelOpen}><div className="project-selected"><Film size={18}/><span>{data.project.name}</span></div><div className="rail-heading version-heading"><Layers size={18}/><span>버전 기록</span></div><div className="version-list">{drafts.list.map(v => <button key={v.draftId ?? v.id} className={`version-card ${isSameVersion(v, version) ? 'active' : ''}`} onClick={() => void selectVersion(v)} disabled={busy || loadingFile}><div><strong>{versionName(v)}</strong><span>{time(v.durationFrames).split('.')[0]}</span></div><img src={v.thumbnailUrl} alt={`${versionName(v)} 미리보기`}/><small>{v.number === 1 ? '원본 보존' : v.live ? `편집 ${v.edits?.length ?? 0}개 · 렌더 없이 재생` : v.appliedOpIds ? `이번 변경 ${v.appliedOpIds.length}개` : `편집 ${v.opIds.length}개`}</small></button>)}</div><button className="rail-link" onClick={() => setShowAssets(!showAssets)}><Package size={17}/>에셋<span>{data.attachments.length || ''}</span></button><button className="rail-link" onClick={() => setTrashOpen(true)}><Trash2 size={17}/>휴지통<span>{data.deletedComments?.length || ''}</span></button><div className="rail-bottom"><ShieldCheck size={15}/><span>로컬 프로젝트</span></div></div></aside>
      <section className="workspace-shell"><VideoWorkspace shorts={layout.shorts} playbackRef={workspacePlaybackRef} version={version} versions={data.versions} asset={data.asset} comments={data.comments} attachments={data.attachments} reviewMarkers={data.markers} onToggleMarker={frame => void toggleMarker(frame)} onLoopMarkers={loopMarkers} selectedCommentId={selectedId} selectedRangeIndex={selectedRangeIndex} currentFrame={currentFrame} focusFrameToken={focusFrameToken} onFrameChange={frame => { setCurrentFrame(frame); if (!selectedComment) draftFrame.current = frame; }} range={reviewRange} rangeActive={rangeActive} onRangeClear={clearRange} onRangeStart={() => changeAnchorMode('range')} rangeAvailable={!selectedComment || Boolean(selectedProjectedRange)} composeLabel={draftReturnable && selectedComment ? '초안으로 돌아가기' : selectedComment || feedbackAnchorMode === 'point' ? '현재 시점에 피드백' : '선택 구간에 피드백'} onRangeChange={next => { if (!selectedComment && !draftLocked) { setRange(next); setFeedbackAnchorMode('range'); } }} drawings={selectedComment ? selectedDrawings : drawings} onDrawingsChange={next => { if (!selectedComment && !draftLocked) setDrawings(next); }} editingLocked={busy || loadingFile || composerActive || layerDraftOpen || (!selectedComment && voiceAnchorLocked)} editingLockLabel={voiceAnchorLocked ? '음성의 구간·그림 고정 · 작성창에서 녹음 저장 상태를 확인하세요' : undefined} drawingHistoryKey={`${version.id}:draft:${drawingGeneration}`} onDrawingHistoryChange={setDrawingHistoryAvailable} annotationsReadOnly={Boolean(selectedComment)} annotationFrame={selectedComment ? projection?.contextFrame ?? undefined : drawingContext.current} onSelectComment={(comment, rangeIndex, frame) => selectComment(comment, rangeIndex, true, frame)} onDrawingCreate={frame => {drawingContext.current=frame;}} onCompose={() => composeAtPlayhead()} onInsertDrawings={!editingMode || selectedComment ? undefined : () => void insertDrawings()} imageOverlay={imageOverlay} compareVersion={compare ? base : null} onToggleCompare={base ? () => setCompare(value => !value) : undefined} clips={clips} drafts={drafts} history={history}/></section>
      <aside className="request-rail" aria-label="댓글 패널">
        {!feedbackPanelOpen ? <div className="request-rail-tools"><button ref={feedbackExpandRef} type="button" className="rail-collapse-toggle feedback-panel-toggle" aria-label="댓글 패널 펼치기" aria-expanded={false} aria-controls="feedback-panel-content" disabled={composerActive || layerDraftOpen} title="댓글 패널 펼치기" onClick={toggleFeedbackPanel}><PanelRightOpen size={18}/></button></div> : null}
        <div id="feedback-panel-content" className="request-rail-content" hidden={!feedbackPanelOpen}>
        {editingMode && !version.live && !showsEdits ? <Suspense fallback={null}><LayerPanel version={version} originalVersion={data.versions.find(item => item.parentVersionId === null) ?? data.versions[0]} asset={data.asset} attachments={data.attachments} busy={busy || loadingFile || composerActive} onChange={onLayerChange} onDraftChange={setLayerDraftOpen} pendingChanges={data.ops} onSelectChange={op => { const comment = data.comments.find(item => item.id === op.commentId); if (comment) { selectComment(comment); setFeedbackRevealToken(value => value + 1); } }} onSeek={frame => { if (!selectedComment) draftFrame.current = frame; setCurrentFrame(frame); setFocusFrameToken(token => token + 1); }}/></Suspense> : null}
        {showsEdits ? <EditList heading={heading} headerActions={feedbackHeaderActions} drafts={drafts} disabled={working} feedbackNumber={feedbackNumber} onOpen={openEdit} onOpenFeedback={openFeedback}/> : null}
        <RequestPanel hidden={showsEdits} heading={heading} headerActions={feedbackHeaderActions} keyboardEnabled={feedbackPanelOpen && !showsEdits} editingMode={editingMode} revealToken={feedbackRevealToken} comments={data.comments} versions={data.versions} currentVersion={version} onSelectAuthored={selectAuthored} onDraftChange={setSupplementDraft} ops={data.ops} selectedId={selectedId} busy={working} onSelect={selectComment} onOp={onOp} onInterpret={onInterpret} onPrepareContextBundle={onPrepareContextBundle} onSupplement={onSupplement} onEditComment={onEditComment} onDeleteComment={onDeleteComment} attachments={data.attachments} previewOpId={previewOpId} onPreviewOverlay={previewOverlay} onTranscribe={data.capabilities.transcription ? onTranscribe : undefined} transcribingId={transcribingId}/>
        {selectedComment && !showsEdits ? <details className="saved-context-details" key={selectedComment.id}><summary>선택한 댓글 · 구간·마크업 재사용</summary><SavedRequestContext comment={selectedComment} projection={projection} drawingGroups={savedDrawingGroups} deletedDrawingCount={drawingProjections.filter(item => item.status === 'deleted').length} unavailableDrawingCount={drawingProjections.filter(item => item.status === 'unavailable').length} versionLabel={versionName(version)} selectedRangeIndex={selectedRangeIndex} hasDraft={draftPending} hasDrawingHistory={drawingHistoryAvailable} busy={busy || loadingFile || composerActive || layerDraftOpen} onRangeSelect={index => selectComment(selectedComment, index, true)} onCompose={composeFromSaved}/></details> : null}
        <Composer comments={data.comments} onStartText={startText} onQuickFeedback={supplementDraft || draftReturnable ? undefined : onQuickFeedback} onBeginWriting={() => selectedComment ? composeAtPlayhead(false) : workspacePlaybackRef.current?.pauseAndReadFrame()} anchorMode={selectedComment && !draftReturnable ? 'point' : feedbackAnchorMode} onAnchorModeChange={changeAnchorMode} onClearRange={() => changeAnchorMode('point')} editingMode={editingMode} range={range} currentFrame={selectedComment && draftReturnable ? draftFrame.current : currentFrame} drawingContextFrame={drawingContext.current} drawings={drawings} busy={busy || savingFeedback || loadingFile || layerDraftOpen} textareaRef={textareaRef} onSubmit={onSubmit} onError={setError} onActivityChange={setComposerActive} onAnchorLockChange={setVoiceAnchorLocked} onDraftChange={setDraftContent} draftVersionId={version.draftId ?? version.id} durationFrames={version.durationFrames} onRestoreDraft={restoreDraftAnchor}/>
        {editingMode ? <div className="interpreter-note"><Info size={14}/><span>{data.capabilities.interpreterLabel}</span></div> : lastSaved ? <div className="interpreter-note last-saved-note" role="status"><Check size={14}/><span><strong>{time(lastSaved.frameIn)}{lastSaved.frameOut - lastSaved.frameIn > 1 ? `–${time(lastSaved.frameOut)}` : ''}</strong>에 {lastSaved.kind === 'note' ? '메모' : '피드백'} 남김</span></div> : null}</div></aside>
    </ResizableWorkspace>
    <footer className="status-bar"><div><ShieldCheck size={17}/>원본 보존<button className="quiet shortcut-trigger" title="단축키 (?)" onClick={() => setShortcutsOpen(true)}><Keyboard size={15}/>단축키</button></div><div className="status-shortcuts" aria-label="주요 단축키"><span><kbd>Space</kbd> 재생</span><span><kbd>J</kbd><kbd>L</kbd> 5초</span><span><kbd>←</kbd><kbd>→</kbd> 1프레임 <small>(Shift 1초)</small></span><span><kbd>I</kbd><kbd>O</kbd> 구간</span><span><kbd>↑</kbd><kbd>↓</kbd> 피드백 이동</span><span><kbd>C</kbd> 피드백 쓰기</span><span><kbd>Enter</kbd> 저장</span></div><div><span className="status-media">{data.asset.width} × {data.asset.height} · 30 fps</span><span>피드백·메모 {data.comments.length}개</span>{editingMode ? <span>승인 {approved.length}개</span> : <span>로컬 자료 준비</span>}</div></footer>
    <ShortcutDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)}/>
    <FeedbackTrashDialog open={trashOpen} comments={data.deletedComments ?? []} busy={busy || loadingFile} onClose={() => setTrashOpen(false)} onRestore={onRestoreComment}/>
    <FeedbackExportDialog open={exportOpen} busy={busy && exportInFlight.current} result={exportResult} error={exportError} onClose={() => { if (!exportInFlight.current) setExportOpen(false); }} onRetry={() => void exportFeedback()}/>
    {vertexDialogs}
    <Deferred when={planOpen}><PlanDialog key={data.asset.id} open={planOpen} state={data} version={version} selectedId={selectedId} shorts={layout.shorts} pasted={pastedPlan} blocked={drafts.blocked} onClose={closePlan} onOpenPlan={openPlan}/></Deferred>
    <Deferred when={premiereOpen}><PremiereExportDialog open={premiereOpen} busy={busy && premiereInFlight.current} result={premiereResult} error={premiereError} onClose={() => { if (!premiereInFlight.current) setPremiereOpen(false); }} onRetry={() => void exportPremiere()}/></Deferred>
    {error ? <div className="feedback error" role="alert"><CircleAlert size={17} aria-hidden="true"/><span>{error}</span><button className="quiet" onClick={() => void load().then(() => setError('')).catch(e => setError((e as Error).message))}>다시 연결</button><button onClick={() => setError('')} aria-label="오류 메시지 닫기"><X size={16}/></button></div> : null}
    {!error && clips.retrySave ? <div className="feedback error" role="alert"><CircleAlert size={17} aria-hidden="true"/>
      <span>클립 저장을 확인하지 못했습니다. 편집 내용은 이 탭에 남아 있습니다.</span>
      <button type="button" className="quiet" onClick={clips.retrySave}>클립 다시 저장</button></div>
      : disconnected && !error ? <div className="feedback error" role="status"><CircleAlert size={17} aria-hidden="true"/>프로젝트에 다시 연결 중입니다. 작성한 글은 이 탭에 보관됩니다.</div> : null}
    {importProgress ? <ImportProgress className="app-import-progress" state={importProgress} onCancel={importProgress.stage === 'finishing' ? undefined : cancelImport}/> : null}
    {notice && !error && !disconnected && !clips.retrySave ? <div className="feedback notice" role="status"><CircleCheck size={17} aria-hidden="true"/><span>{notice.text}</span>{notice.action ? <button className="feedback-undo" disabled={busy} onClick={() => { showNotice(null); notice.action?.run(); }}>{notice.action.label === '되돌리기' ? <RotateCcw size={14}/> : null}{notice.action.label}</button> : null}<button onClick={() => showNotice(null)} aria-label="알림 닫기"><X size={16}/></button></div> : null}
    {showAssets ? <div className="drawer-scrim" onClick={() => setShowAssets(false)}><section className="asset-drawer" role="dialog" aria-modal="true" aria-label="에셋 보관함" onClick={e => e.stopPropagation()}><div className="panel-heading"><h2>에셋 보관함</h2><button className="quiet" onClick={() => setShowAssets(false)} aria-label="에셋 보관함 닫기"><X size={18}/></button></div><p className="subtle">참고 자료와 영상에 넣을 에셋을 구분합니다.</p>{data.attachments.length === 0 ? <p>요청 작성 영역에서 이미지를 첨부하거나 음성을 녹음하세요.</p> : data.attachments.map(a => <a className="asset-row" href={a.mediaUrl} target="_blank" rel="noreferrer" key={a.id}>{a.mimeType.startsWith('image/') ? <img src={a.mediaUrl} alt=""/> : a.mimeType.startsWith('audio/') ? <FileAudio size={24}/> : <FileIcon/>}<div><strong>{a.name}</strong><small>{a.role === 'reference' ? '스타일 참고' : a.role === 'insert' ? '영상에 삽입' : editingMode ? '편집 지시 음성' : '음성 피드백'}</small></div></a>)}</section></div> : null}
  </div>;
}
function FileIcon() { return <Package size={24}/>; }
