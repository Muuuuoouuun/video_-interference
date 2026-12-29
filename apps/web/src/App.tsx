import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Check, CornerUpLeft, Info, LoaderCircle, PanelRightClose, PanelRightOpen, SquarePen } from 'lucide-react';
import type { AppState, Comment, Draft, DraftEdit, Drawing, InterpretResult, LayerChangeInput, LayerChangeResult, RenderLayer, Version } from '../../../packages/core/types';
import type { ComposerDraftAnchor } from '../../../packages/core/composer-draft.mjs';
import { projectComment } from '../../../packages/core/comment-projection.mjs';
import { comparisonBase, headId, isSameVersion } from '../../../packages/core/drafts.mjs';
import { drawingFrame, groupDrawings, projectDrawings } from '../../../packages/core/drawing-anchors.mjs';
import { hasPlan } from '../../../packages/core/edit-plan.mjs';
import { followFrame, followRange } from '../../../packages/core/live-version.mjs';
import { createProjectedRequestDraft, planPlayerCompose } from '../../../packages/core/request-draft.mjs';
import { useActions } from './actions/registry';
import { api } from './api';
import { Composer } from './components/Composer';
import type { RequestAnchor, RequestOptions } from './components/Composer';
import { EditList } from './components/EditList';
import { FeedbackExportDialog } from './components/FeedbackExportDialog';
import type { ImageOverlayPreview } from './components/ImagePlacementOverlay';
import { RequestPanel } from './components/RequestPanel';
import { ResizableWorkspace } from './components/ResizableWorkspace';
import { SavedRequestContext } from './components/SavedRequestContext';
import { useStableHandlers } from './components/useStable';
import { VideoStart } from './components/VideoStart';
import { VideoWorkspace } from './components/VideoWorkspace';
import type { VideoWorkspaceHandle } from './components/VideoWorkspace';
import { FeedbackTrashDialog, ShortcutDialog } from './components/WorkspaceDialogs';
import { versionName } from './editLabels';
import { AppSeats } from './features/Seats';
import { time } from './format';
import { AppHeader } from './shell/AppHeader';
import { AssetDrawer } from './shell/AssetDrawer';
import type { AppCommands } from './shell/commands';
import { GenerateDialogs, type Generated } from './shell/GenerateDialogs';
import { Notices } from './shell/Notices';
import { ProjectRail } from './shell/ProjectRail';
import { StatusBar } from './shell/StatusBar';
import { useAppState } from './state/useAppState';
import { useExports } from './state/useExports';
import { useFeedbackActions } from './state/useFeedbackActions';
import { useImport } from './state/useImport';
import { useMarkers } from './state/useMarkers';
import { Deferred } from './ui/Deferred';
import { mergeHistory, useDrafts, type EditPlace } from './useDrafts';
import { useOutsideDrafts } from './useOutsideDrafts';
import { useTimelineClips } from './useTimelineClips';
import { createPlayhead } from './workspace/playhead';
import './components/RequestContext.css';

// Secondary surfaces load on first use, so opening a video does not wait for editing or generation code.
const LayerPanel = lazy(() => import('./components/LayerPanel').then(module => ({ default: module.LayerPanel })));
const PlanDialog = lazy(() => import('./components/PlanDialog').then(module => ({ default: module.PlanDialog })));
const PremiereExportDialog = lazy(() => import('./components/PremiereExportDialog').then(module => ({ default: module.PremiereExportDialog })));

export function App() {
  const app = useAppState(() => {
    goTo(0, false); drawingContext.current = 0; draftFrame.current = 0;
    setRange({ in: 0, out: 1 }); setFeedbackAnchorMode('point'); setSelectedId(null);
  });
  const { data, setData, version, load, mutate, busy, error, setError, setNotice } = app;
  const [editingMode, setEditingMode] = useState(false);
  const [projectPanelOpen, setProjectPanelOpen] = useState(false);
  const [feedbackPanelOpen, setFeedbackPanelOpen] = useState(true);
  const [feedbackAnchorMode, setFeedbackAnchorMode] = useState<'point'|'range'>('point');
  const [generating, setGenerating] = useState<Generated>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [composerActive, setComposerActive] = useState(false);
  const [voiceAnchorLocked, setVoiceAnchorLocked] = useState(false);
  const [draftContent, setDraftContent] = useState(false);
  const [supplementDraft, setSupplementDraft] = useState(false);
  const [layerDraftOpen, setLayerDraftOpen] = useState(false);
  const [feedbackRevealToken, setFeedbackRevealToken] = useState(0);
  const [selectedId, setSelectedId] = useState<string|null>(null);
  const [selectedRangeIndex, setSelectedRangeIndex] = useState(0);
  /** The frame the app asked for last. Where the playhead is right now is in `playhead` and `liveFrame`, and moving it does not render the app. */
  const [asked, setAsked] = useState({ frame: 0, id: 0, focus: 0 });
  const [playhead] = useState(createPlayhead);
  const [range, setRange] = useState({ in: 0, out: 1 });
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [drawingGeneration, setDrawingGeneration] = useState(0);
  const [drawingHistoryAvailable, setDrawingHistoryAvailable] = useState(false);
  const resetDrawingHistory = useCallback(() => { setDrawingGeneration(value => value + 1); setDrawingHistoryAvailable(false); }, []);
  const [previewOpId, setPreviewOpId] = useState<string|null>(null);
  const drawingContext = useRef(0);
  const draftFrame = useRef(0);
  const liveFrame = useRef(0);
  /** Puts a frame on screen. With `focus` playback stops there. */
  const goTo = useCallback((frame: number, focus = true) => { liveFrame.current = frame; setAsked(last => ({ frame, id: last.id + 1, focus: focus ? last.focus + 1 : last.focus })); }, []);
  const [compare, setCompare] = useState(false);
  const [panel, setPanel] = useState<'feedback' | 'edits'>('feedback');
  const [showAssets, setShowAssets] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [pastedPlan, setPastedPlan] = useState('');
  const [lastSaved, setLastSaved] = useState<{ frameIn: number; frameOut: number; kind: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const feedbackExpandRef = useRef<HTMLButtonElement>(null);
  const feedbackCollapseRef = useRef<HTMLButtonElement>(null);
  const workspacePlaybackRef = useRef<VideoWorkspaceHandle>(null);
  const draftPending = draftContent || drawings.length > 0, unsaved = draftPending || supplementDraft || layerDraftOpen;
  const { loadingFile, importProgress, importFile, cancelImport } = useImport(app, unsaved, () => {
    goTo(0, false); setRange({ in: 0, out: 1 }); setSelectedId(null); setDrawings([]); resetDrawingHistory(); setPreviewOpId(null); setCompare(false); setPanel('feedback'); setFeedbackAnchorMode('point'); exports.forgetResult();
  });
  const exports = useExports(app, { occupied: loadingFile || composerActive, unsaved });
  useActions('app', [{ id: 'app.help', group: 'app', label: '단축키 보기', keys: ['?', 'mod+/'], run: () => setShortcutsOpen(true) }]);
  useEffect(() => {
    // A file dropped beside a drop target would replace the whole app with that file and lose the draft.
    const ignore = (event: DragEvent) => { if (!event.defaultPrevented && event.dataTransfer?.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; } };
    window.addEventListener('dragover', ignore); window.addEventListener('drop', ignore);
    return () => { window.removeEventListener('dragover', ignore); window.removeEventListener('drop', ignore); };
  }, []);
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
      setData(state); goTo(frame, false); setPreviewOpId(null); resetDrawingHistory();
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
  const draftReturnable = draftPending || drawingHistoryAvailable;
  const reviewRange = selectedComment ? selectedProjectedRange ? { in: selectedProjectedRange.frameIn, out: selectedProjectedRange.frameOut } : { in: 0, out: 1 } : range;
  const rangeActive = selectedComment ? Boolean(selectedProjectedRange && selectedProjectedRange.frameOut - selectedProjectedRange.frameIn > 1) : feedbackAnchorMode === 'range';
  const approved = data?.ops.filter(op => op.status === 'approved' && op.type !== 'note' && isSameVersion(data.versions.find(item => item.id === op.versionId), version)) ?? [];
  const draftLocked = busy || loadingFile || composerActive || voiceAnchorLocked || layerDraftOpen;
  const unsavedWork = draftPending || supplementDraft || layerDraftOpen || composerActive;
  useEffect(() => {
    // Typed composer text is recoverable locally; drawings, uploads, recordings and card edits are not, so warn before leaving.
    if (!unsavedWork) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsavedWork]);
  /** The feedback on screen went to the trash: back to where writing was. */
  const onDeleted = useCallback((id: string) => {
    if (selectedId !== id) return;
    setSelectedId(null); setSelectedRangeIndex(0); setPreviewOpId(null); goTo(draftFrame.current);
  }, [selectedId]);
  const { acceptInterpretation, onOp, onInterpret, onPrepareContextBundle, transcribingId, onTranscribe, onSupplement, onEditComment, onDeleteComment, onRestoreComment } = useFeedbackActions(app, onDeleted);
  const toggleMarker = useMarkers(app);
  const onLayerChange = useCallback(async (layer: RenderLayer, input: LayerChangeInput) => {
    if (!version) return false;
    try {
      await mutate(async () => {
        const result = await api<LayerChangeResult>(`/api/versions/${encodeURIComponent(version.id)}/layers/${encodeURIComponent(layer.id)}/changes`, 'POST', input);
        setData(state => state ? { ...state, comments: [...state.comments, result.comment], ops: [...state.ops, result.op] } : state);
        if (!selectedId) draftFrame.current = liveFrame.current;
        setSelectedId(result.comment.id); setSelectedRangeIndex(0); setPreviewOpId(null); setFeedbackRevealToken(value => value + 1);
        goTo(result.comment.contextFrame ?? result.comment.frameIn);
      });
      setNotice(`${input.action === 'remove' ? '제거' : '수정'} 요청을 저장했습니다. 요청 카드에서 승인한 뒤 ‘승인한 요청 적용’을 누르세요.`);
      return true;
    } catch { return false; }
  }, [version?.id, mutate, selectedId]);
  async function onSubmit(text: string, attachmentIds: string[], voiceAssetId?: string, anchor?: RequestAnchor, options: RequestOptions = { kind: 'request', interpretNow: false }) {
    if (!version) return;
    const target = anchor ?? range;
    await mutate(async () => {
      const anchoredDrawings = (anchor?.drawings ?? drawings).map(drawing => ({ ...drawing, frame: drawingFrame(drawing, anchor?.contextFrame ?? drawingContext.current) }));
      const comment = await api<Comment>('/api/comments', 'POST', { versionId: version.id, frameIn: target.in, frameOut: target.out, contextFrame: anchor?.contextFrame ?? liveFrame.current, kind: options.kind, category: options.category, sceneDescription: options.sceneDescription, text, drawings: anchoredDrawings, attachmentIds, voiceAssetId });
      setData(state => state ? { ...state, comments: [...state.comments, comment] } : state);
      setLastSaved({ frameIn: comment.frameIn, frameOut: comment.frameOut, kind: comment.kind ?? 'request' });
      setSelectedId(comment.id); setSelectedRangeIndex(0); setDrawings([]); resetDrawingHistory(); setRange({ in: comment.frameIn, out: comment.frameOut });
      drawingContext.current = comment.contextFrame ?? comment.frameIn; draftFrame.current = drawingContext.current; goTo(drawingContext.current);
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
  useOutsideDrafts({ data, paused: busy || loadingFile, onRefresh: drafts.onRefresh, onArrive: announceDrafts });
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
    if (targetFrame !== null && targetFrame !== undefined) { goTo(targetFrame); }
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
      goTo(comment.contextFrame ?? comment.frameIn);
    });
  }, [data?.versions, busy, loadingFile, composerActive, layerDraftOpen, version?.id, selectVersion, selectComment]);
  const composeAtPlayhead = useCallback((focus = true) => {
    if (!version || busy || loadingFile || composerActive || layerDraftOpen) return;
    const plan = planPlayerCompose({
      liveFrame: workspacePlaybackRef.current?.pauseAndReadFrame() ?? liveFrame.current,
      durationFrames: version.durationFrames,
      reviewing: Boolean(selectedComment), draftReturnable, draftFrame: draftFrame.current,
      range, anchorMode: feedbackAnchorMode,
    });
    if (!plan) return;
    if (plan.action === 'new') {
      setRange(plan.range); setFeedbackAnchorMode(plan.anchorMode);
      setDrawings([]); resetDrawingHistory(); drawingContext.current = plan.frame;
    }
    draftFrame.current = plan.frame;
    setFeedbackPanelOpen(true);
    setSelectedId(null); setPreviewOpId(null); goTo(plan.frame);
    if (focus) requestAnimationFrame(() => textareaRef.current?.focus());
    return plan.frame;
  }, [version, busy, loadingFile, composerActive, layerDraftOpen, selectedComment, draftReturnable, range, feedbackAnchorMode, resetDrawingHistory]);
  const restoreDraftAnchor = useCallback((anchor: ComposerDraftAnchor) => {
    if (!version || draftLocked || drawings.length) return false;
    const last = Math.max(0, version.durationFrames - 1), clamp = (frame: number) => Math.max(0, Math.min(last, frame));
    const frameIn = clamp(anchor.in), frameOut = Math.max(frameIn + 1, Math.min(version.durationFrames, anchor.out)), frame = clamp(anchor.contextFrame);
    workspacePlaybackRef.current?.pauseAndReadFrame();
    setSelectedId(null); setPreviewOpId(null); setFeedbackPanelOpen(true);
    setRange({ in: frameIn, out: frameOut }); setFeedbackAnchorMode(anchor.mode === 'range' && frameOut - frameIn > 1 ? 'range' : 'point');
    drawingContext.current = frame; draftFrame.current = frame; goTo(frame);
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
    if (!selectedComment && !draftReturnable) draftFrame.current = liveFrame.current;
    setFeedbackPanelOpen(true); setSelectedId(null); setPreviewOpId(null); goTo(draftFrame.current);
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
    const openPreview = () => { if (!selectedId) draftFrame.current = liveFrame.current; setSelectedId(comment.id); setSelectedRangeIndex(0); goTo(comment.contextFrame ?? comment.frameIn); setPreviewOpId(id); };
    if (op.versionId !== version?.id) void selectVersion(target).then(changed => { if (changed) openPreview(); });
    else openPreview();
  }, [data?.ops, data?.comments, data?.versions, version?.id, selectVersion, selectedId, busy, loadingFile, composerActive, layerDraftOpen]);
  async function insertDrawings() {
    if (!drawings.length || busy || composerActive || voiceAnchorLocked || layerDraftOpen) return;
    if (groupDrawings(drawings, drawingContext.current).length > 1) { setNotice('그림을 요청으로 저장한 뒤, 영상에 넣을 장면의 그림을 새 요청으로 복사하세요.'); return; }
    try { await onSubmit('이 그림과 도형을 그대로 영상에 넣어줘', [], undefined, undefined, { kind: 'request', interpretNow: true }); setNotice('그림 삽입 요청을 저장했습니다. 카드에서 해석 결과를 확인하세요.'); } catch { /* displayed */ }
  }
  /** A generated result goes through the same path as a file from disk, only when the user asks for it. */
  async function layGenerated(url: string, name: string) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`생성한 파일을 읽지 못했습니다. (HTTP ${response.status})`);
      const file = new File([await response.blob()], name, { type: response.headers.get('content-type') ?? '' });
      setGenerating(null);
      clips.onAddFiles([file], workspacePlaybackRef.current?.pauseAndReadPosition() ?? liveFrame.current);
    } catch (error) { setError((error as Error).message); }
  }
  const onLay = data ? (url: string, name: string) => void layGenerated(url, name) : undefined;
  const command: AppCommands = useStableHandlers({
    openVersion: (target: Version) => void selectVersion(target), openPlan: () => setPlanOpen(true), openHelp: () => setShortcutsOpen(true), openAssets: () => setShowAssets(true), openTrash: () => setTrashOpen(true),
    toggleProjectPanel: () => setProjectPanelOpen(value => !value), toggleEditingMode: () => { setEditingMode(value => !value); setPreviewOpId(null); },
    generate: (kind: 'image' | 'audio' | 'video') => setGenerating(kind), importFile: (file: File) => void importFile(file),
    exportFeedback: () => void exports.exportFeedback(), exportPremiere: () => void exports.exportPremiere(), applyApproved: () => void applyApproved(),
  });
  const draft = drafts.draft, proposing = Boolean(draft?.proposal && !draft.proposal.acceptedAt), showsEdits = panel === 'edits' && Boolean(draft);
  const commentCount = data?.comments.length ?? 0, editCount = drafts.edits.length, switches = Boolean(draft);
  const heading = useMemo(() => switches ? <div className="rq-panel-switch" role="group" aria-label="오른쪽 패널에 표시할 내용">
    <button type="button" aria-pressed={!showsEdits} onClick={() => setPanel('feedback')}>{editingMode ? '편집 요청' : '댓글'}<small>{commentCount}</small></button>
    <button type="button" aria-pressed={showsEdits} onClick={() => setPanel('edits')}>편집<small>{editCount}</small></button>
  </div> : undefined, [switches, showsEdits, editingMode, commentCount, editCount]);

  const working = busy || loadingFile || composerActive || layerDraftOpen;
  const generateDialogs = <GenerateDialogs open={generating} onClose={() => setGenerating(null)} onLay={onLay}/>;
  if (app.empty) return <><VideoStart busy={loadingFile} error={error} progress={importProgress} onCancel={cancelImport} onImport={importFile} onError={setError} onGenerate={() => setGenerating('image')} onGenerateAudio={() => setGenerating('audio')} onGenerateVideo={() => setGenerating('video')}/>{generateDialogs}</>;
  if (!data || !version) return <div className="boot"><span className="wordmark">INTERFERENCE</span><LoaderCircle className="spinning"/><p>{error || '로컬 영상을 준비하고 있습니다.'}</p>{error ? <button className="primary" onClick={() => void load().catch(e => setError((e as Error).message))}>다시 연결</button> : null}</div>;
  const base = comparisonBase(version, data.versions, data.drafts);
  return <div className="app-shell">
    <AppHeader state={data} version={version} drafts={drafts} clips={clips} command={command} busy={busy || loadingFile} working={working} loadingFile={loadingFile} unsaved={unsaved} proposing={proposing} editingMode={editingMode} approvedCount={approved.length}/>
    <ResizableWorkspace projectOpen={projectPanelOpen} feedbackOpen={feedbackPanelOpen}>
      <ProjectRail state={data} version={version} versions={drafts.list} open={projectPanelOpen} disabled={busy || loadingFile} command={command}/>
      <section className="workspace-shell">
        <VideoWorkspace
          playbackRef={workspacePlaybackRef}
          version={version}
          versions={data.versions}
          asset={data.asset}
          comments={data.comments}
          attachments={data.attachments}
          reviewMarkers={data.markers}
          onToggleMarker={frame => void toggleMarker(frame)}
          onLoopMarkers={loopMarkers}
          selectedCommentId={selectedId}
          selectedRangeIndex={selectedRangeIndex}
          playhead={playhead}
          currentFrame={asked.frame}
          askedId={asked.id}
          focusFrameToken={asked.focus}
          onFrameChange={frame => { liveFrame.current = frame; if (!selectedComment) draftFrame.current = frame; }}
          range={reviewRange}
          rangeActive={rangeActive}
          onRangeClear={clearRange}
          onRangeStart={() => changeAnchorMode('range')}
          rangeAvailable={!selectedComment || Boolean(selectedProjectedRange)}
          composeLabel={draftReturnable && selectedComment ? '초안으로 돌아가기' : selectedComment || feedbackAnchorMode === 'point' ? '현재 시점에 피드백' : '선택 구간에 피드백'}
          onRangeChange={next => { if (!selectedComment && !draftLocked) { setRange(next); setFeedbackAnchorMode('range'); } }}
          drawings={selectedComment ? selectedDrawings : drawings}
          onDrawingsChange={next => { if (!selectedComment && !draftLocked) setDrawings(next); }}
          editingLocked={busy || loadingFile || composerActive || layerDraftOpen || (!selectedComment && voiceAnchorLocked)}
          editingLockLabel={voiceAnchorLocked ? '음성의 구간·그림 고정 · 작성창에서 녹음 저장 상태를 확인하세요' : undefined}
          drawingHistoryKey={`${version.id}:draft:${drawingGeneration}`}
          onDrawingHistoryChange={setDrawingHistoryAvailable}
          annotationsReadOnly={Boolean(selectedComment)}
          annotationFrame={selectedComment ? projection?.contextFrame ?? undefined : drawingContext.current}
          onSelectComment={(comment, rangeIndex, frame) => selectComment(comment, rangeIndex, true, frame)}
          onDrawingCreate={frame => {drawingContext.current=frame;}}
          onCompose={() => composeAtPlayhead()}
          onInsertDrawings={!editingMode || selectedComment ? undefined : () => void insertDrawings()}
          imageOverlay={imageOverlay}
          compareVersion={compare ? base : null}
          onToggleCompare={base ? () => setCompare(value => !value) : undefined}
          clips={clips}
          drafts={drafts}
          history={history}
        />
      </section>
      <aside className="request-rail" aria-label="댓글 패널">
        {!feedbackPanelOpen ? <div className="request-rail-tools"><button ref={feedbackExpandRef} type="button" className="rail-collapse-toggle feedback-panel-toggle" aria-label="댓글 패널 펼치기" aria-expanded={false} aria-controls="feedback-panel-content" disabled={composerActive || layerDraftOpen} title="댓글 패널 펼치기" onClick={toggleFeedbackPanel}><PanelRightOpen size={18}/></button></div> : null}
        <div id="feedback-panel-content" className="request-rail-content" hidden={!feedbackPanelOpen}>
        {editingMode && !version.live && !showsEdits ? <Suspense fallback={null}>
          <LayerPanel
            version={version}
            originalVersion={data.versions.find(item => item.parentVersionId === null) ?? data.versions[0]}
            asset={data.asset}
            attachments={data.attachments}
            busy={busy || loadingFile || composerActive}
            onChange={onLayerChange}
            onDraftChange={setLayerDraftOpen}
            pendingChanges={data.ops}
            onSelectChange={op => { const comment = data.comments.find(item => item.id === op.commentId); if (comment) { selectComment(comment); setFeedbackRevealToken(value => value + 1); } }}
            onSeek={frame => { if (!selectedComment) draftFrame.current = frame; goTo(frame); }}
          />
        </Suspense> : null}
        {showsEdits ? <EditList
          heading={heading}
          headerActions={feedbackHeaderActions}
          drafts={drafts}
          disabled={working}
          feedbackNumber={feedbackNumber}
          onOpen={openEdit}
          onOpenFeedback={openFeedback}
        /> : null}
        <RequestPanel
          hidden={showsEdits}
          heading={heading}
          headerActions={feedbackHeaderActions}
          keyboardEnabled={feedbackPanelOpen && !showsEdits}
          editingMode={editingMode}
          revealToken={feedbackRevealToken}
          comments={data.comments}
          versions={data.versions}
          currentVersion={version}
          onSelectAuthored={selectAuthored}
          onDraftChange={setSupplementDraft}
          ops={data.ops}
          selectedId={selectedId}
          busy={working}
          onSelect={selectComment}
          onOp={onOp}
          onInterpret={onInterpret}
          onPrepareContextBundle={onPrepareContextBundle}
          onSupplement={onSupplement}
          onEditComment={onEditComment}
          onDeleteComment={onDeleteComment}
          attachments={data.attachments}
          previewOpId={previewOpId}
          onPreviewOverlay={previewOverlay}
          onTranscribe={data.capabilities.transcription ? onTranscribe : undefined}
          transcribingId={transcribingId}
        />
        {selectedComment && !showsEdits ? <details className="saved-context-details" key={selectedComment.id}><summary>선택한 댓글 · 구간·마크업 재사용</summary>
          <SavedRequestContext
            comment={selectedComment}
            projection={projection}
            drawingGroups={savedDrawingGroups}
            deletedDrawingCount={drawingProjections.filter(item => item.status === 'deleted').length}
            unavailableDrawingCount={drawingProjections.filter(item => item.status === 'unavailable').length}
            versionLabel={versionName(version)}
            selectedRangeIndex={selectedRangeIndex}
            hasDraft={draftPending}
            hasDrawingHistory={drawingHistoryAvailable}
            busy={working}
            onRangeSelect={index => selectComment(selectedComment, index, true)}
            onCompose={composeFromSaved}
          />
        </details> : null}
        <Composer
          onBeginWriting={() => selectedComment ? composeAtPlayhead(false) : workspacePlaybackRef.current?.pauseAndReadFrame()}
          anchorMode={selectedComment && !draftReturnable ? 'point' : feedbackAnchorMode}
          onAnchorModeChange={changeAnchorMode}
          onClearRange={() => changeAnchorMode('point')}
          editingMode={editingMode}
          range={range}
          playhead={playhead}
          heldFrame={selectedComment && draftReturnable ? draftFrame.current : null}
          drawingContextFrame={drawingContext.current}
          drawings={drawings}
          busy={busy || loadingFile || layerDraftOpen}
          textareaRef={textareaRef}
          onSubmit={onSubmit}
          onError={setError}
          onActivityChange={setComposerActive}
          onAnchorLockChange={setVoiceAnchorLocked}
          onDraftChange={setDraftContent}
          draftVersionId={version.draftId ?? version.id}
          durationFrames={version.durationFrames}
          onRestoreDraft={restoreDraftAnchor}
        />
        {editingMode ? <div className="interpreter-note"><Info size={14}/><span>{data.capabilities.interpreterLabel}</span></div> : lastSaved ? <div className="interpreter-note last-saved-note" role="status"><Check size={14}/><span><strong>{time(lastSaved.frameIn)}{lastSaved.frameOut - lastSaved.frameIn > 1 ? `–${time(lastSaved.frameOut)}` : ''}</strong>에 {lastSaved.kind === 'note' ? '메모' : '피드백'} 남김</span></div> : null}</div></aside>
    </ResizableWorkspace>
    <StatusBar state={data} editingMode={editingMode} approvedCount={approved.length} command={command}/>
    <ShortcutDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)}/>
    <FeedbackTrashDialog open={trashOpen} comments={data.deletedComments ?? []} busy={busy || loadingFile} onClose={() => setTrashOpen(false)} onRestore={onRestoreComment}/>
    <FeedbackExportDialog {...exports.feedbackDialog}/>
    {generateDialogs}
    <Deferred when={planOpen}><PlanDialog open={planOpen} state={data} version={version} pasted={pastedPlan} blocked={drafts.blocked} onClose={closePlan} onOpenPlan={openPlan}/></Deferred>
    <Deferred when={exports.premiereDialog.open}><PremiereExportDialog {...exports.premiereDialog}/></Deferred>
    <Notices app={app} importProgress={importProgress} onCancelImport={cancelImport}/>
    <AppSeats state={data} version={version} command={command} working={working} unsaved={unsaved} editingMode={editingMode}/>
    {showAssets ? <AssetDrawer attachments={data.attachments} editingMode={editingMode} onClose={() => setShowAssets(false)}/> : null}
  </div>;
}
