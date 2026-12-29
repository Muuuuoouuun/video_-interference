import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Clock3, MessageSquare, SlidersHorizontal, X, PencilLine, ChevronUp, ChevronDown, Search, LayoutList, StickyNote, ArrowDownWideNarrow, History } from 'lucide-react';
import { versionName } from '../editLabels';
import type { Attachment, Comment, EditOp, Version, FeedbackCategory } from '../../../../packages/core/types';
import { projectComment } from '../../../../packages/core/comment-projection.mjs';
import { selectFeedbackList } from '../../../../packages/core/feedback-list.mjs';
import type { FeedbackSort } from '../../../../packages/core/feedback-list.mjs';
import { projectDrawings } from '../../../../packages/core/drawing-anchors.mjs';
import { useShallowStable, useStableHandlers } from './useStable';
import { useActions } from '../actions/registry';
import { isChangedDraft, settleIntoView, type CardShared, type CommentDraft, type PreparedContextBundle } from '../feedback/cardShared';
import { FeedbackCard } from '../feedback/FeedbackCard';
import './RequestPanel.css';

export type { PreparedContextBundle } from '../feedback/cardShared';
const filterIcons = { all: LayoutList, feedback: MessageSquare, notes: StickyNote, awaiting: Clock3, pending: SlidersHorizontal, applied: Check };
interface Props { /** Replaces the plain title, for example with a switch between panels. */ heading?: ReactNode; hidden?: boolean; headerActions?: ReactNode; keyboardEnabled?: boolean; editingMode?: boolean; revealToken?: number; comments: Comment[]; attachments: Attachment[]; ops: EditOp[]; versions: Version[]; currentVersion: Version; selectedId: string | null; busy: boolean; onSelect: (comment: Comment) => void; onSelectAuthored: (comment: Comment) => void; onOp: (id: string, patch: Record<string, unknown>) => Promise<boolean>; onInterpret: (id: string) => Promise<void>; onPrepareContextBundle: (id: string) => Promise<PreparedContextBundle | null>; onSupplement: (id: string, text: string) => Promise<boolean>; onEditComment: (id: string, patch: { text: string; sceneDescription: string; category?: FeedbackCategory }) => Promise<boolean>; onDeleteComment: (id: string) => Promise<boolean>; onDraftChange?: (hasContent: boolean) => void; previewOpId?: string|null; onPreviewOverlay?: (id: string) => void; onTranscribe?: (id: string) => Promise<void>; transcribingId?: string | null }

export const RequestPanel = memo(function RequestPanel({ heading, hidden = false, headerActions, keyboardEnabled = true, editingMode = false, revealToken = 0, comments, attachments, ops, versions, currentVersion, selectedId, busy, onSelect, onSelectAuthored, onOp, onInterpret, onPrepareContextBundle, onSupplement, onEditComment, onDeleteComment, onDraftChange, previewOpId, onPreviewOverlay, onTranscribe, transcribingId }: Props) {
  const panelRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const localSelection = useRef<string|null>(null);
  const lastSelectedId = useRef(selectedId);
  const [searchQuery, setSearchQuery] = useState('');
  // The search field takes a row only while it is in use; the toolbar otherwise stays on one line.
  const [searchOpen, setSearchOpen] = useState(false);
  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const searchVisible = searchOpen || Boolean(searchQuery);
  function openSearch() { setSearchOpen(true); requestAnimationFrame(() => searchRef.current?.focus()); }
  function closeSearch(returnFocus = false) { setSearchOpen(false); setSearchQuery(''); if (returnFocus) searchToggleRef.current?.focus(); }
  const [sort, setSort] = useState<FeedbackSort>('timeline');
  const [pendingRevealId, setPendingRevealId] = useState<string|null>(null);
  const [focusAfterAction, setFocusAfterAction] = useState<string[] | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, CommentDraft>>({});
  const [editingCommentId, setEditingCommentId] = useState<string|null>(null);
  const [savingCommentId, setSavingCommentId] = useState<string|null>(null);
  const [deletingCommentId, setDeletingCommentId] = useState<string|null>(null);
  const [failedCommentId, setFailedCommentId] = useState<string|null>(null);
  const [resumeCommentId, setResumeCommentId] = useState<string|null>(null);
  const commentInFlight = useRef(false);
  const pendingCommentEdits = useMemo(() => comments.filter(comment => commentDrafts[comment.id] && isChangedDraft(commentDrafts[comment.id]) || savingCommentId === comment.id), [comments, commentDrafts, savingCommentId]);
  const [filter, setFilter] = useState<'all'|'feedback'|'notes'|'awaiting'|'pending'|'applied'>('all');
  useEffect(() => { setFilter('all'); }, [editingMode]);
  const [editing, setEditing] = useState<string|null>(null);
  const [editValue, setEditValue] = useState('');
  const [positioning, setPositioning] = useState<string|null>(null);
  const [supplementing, setSupplementing] = useState<string|null>(null);
  const [supplementDrafts, setSupplementDrafts] = useState<Record<string, string>>({});
  const [savingSupplementId, setSavingSupplementId] = useState<string|null>(null);
  const [failedSupplementId, setFailedSupplementId] = useState<string|null>(null);
  const [resumeSupplementId, setResumeSupplementId] = useState<string|null>(null);
  const supplementInFlight = useRef(false);
  const bundleInFlight = useRef(false);
  const lastRevealToken = useRef(0);
  const [preparingBundleId, setPreparingBundleId] = useState<string|null>(null);
  const [contextBundles, setContextBundles] = useState<Record<string, { revision: string; result: PreparedContextBundle }>>({});
  const pendingSupplements = useMemo(() => comments.filter(comment => Boolean(supplementDrafts[comment.id]?.trim()) || savingSupplementId === comment.id), [comments, supplementDrafts, savingSupplementId]);
  const hasUnsavedSupplement = pendingSupplements.length > 0;
  useEffect(() => {
    if (!focusAfterAction || busy || savingCommentId || savingSupplementId || deletingCommentId) return;
    const raf = requestAnimationFrame(() => {
      const target = focusAfterAction.map(id => document.getElementById(id)).find(element => element instanceof HTMLButtonElement && !element.disabled);
      (target ?? searchRef.current)?.focus({ preventScroll: true });
      setFocusAfterAction(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [focusAfterAction, busy, savingCommentId, savingSupplementId, deletingCommentId]);
  useEffect(() => { onDraftChange?.(hasUnsavedSupplement || pendingCommentEdits.length > 0); }, [hasUnsavedSupplement, pendingCommentEdits.length, onDraftChange]);
  useEffect(() => () => { onDraftChange?.(false); }, [onDraftChange]);
  useEffect(() => {
    if (!resumeSupplementId || supplementing !== resumeSupplementId) return;
    const raf = requestAnimationFrame(() => {
      const textarea = document.getElementById(`supplement-${resumeSupplementId}`);
      if (!textarea) return;
      settleIntoView(() => document.getElementById(`supplement-${resumeSupplementId}`));
      textarea.focus({ preventScroll: true });
      setResumeSupplementId(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [resumeSupplementId, supplementing, filter, searchQuery]);
  useEffect(() => {
    if (!resumeCommentId || editingCommentId !== resumeCommentId || filter !== 'all' || searchQuery) return;
    const raf = requestAnimationFrame(() => {
      const textarea = document.getElementById(`comment-text-${resumeCommentId}`);
      // Show the whole editor with its save row; the focused field wins when the list is shorter than the editor.
      settleIntoView(() => document.getElementById(`comment-text-${resumeCommentId}`)?.closest('.rq-comment-editor') ?? null);
      settleIntoView(() => document.getElementById(`comment-text-${resumeCommentId}`));
      textarea?.focus({ preventScroll: true });
      // Editing usually continues the sentence, so the caret starts at the end instead of the first character.
      if (textarea instanceof HTMLTextAreaElement) textarea.setSelectionRange(textarea.value.length, textarea.value.length);
      setResumeCommentId(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [resumeCommentId, editingCommentId, filter, searchQuery]);
  const versionsById = useMemo(() => new Map(versions.map(version => [version.id, version])), [versions]);
  const attachmentsByComment = useMemo(() => new Map(comments.map(comment => {
    const linked = new Set(comment.attachmentIds);
    if (comment.voiceAssetId) linked.add(comment.voiceAssetId);
    return [comment.id, attachments.filter(attachment => linked.has(attachment.id))];
  })), [comments, attachments]);
  const projections = useMemo(() => new Map(comments.map(comment => {
    const authored = versionsById.get(comment.versionId);
    return [comment.id, authored ? projectComment(comment, authored, currentVersion) : { status: 'unavailable' as const, ranges: [], contextFrame: null, contextStatus: 'unavailable' as const }];
  })), [comments, versionsById, currentVersion]);
  const drawingStates = useMemo(() => new Map(comments.map(comment => {
    const drawings = projectDrawings(comment, versionsById.get(comment.versionId), currentVersion);
    return [comment.id, { scenes: new Set(drawings.filter(item => item.status === 'present').map(item => item.frame)).size, deleted: drawings.filter(item => item.status === 'deleted').length, unavailable: drawings.filter(item => item.status === 'unavailable').length }];
  })), [comments, versionsById, currentVersion]);
  const opsByComment = useMemo(() => {
    const groups = new Map<string, EditOp[]>();
    for (const op of ops) { const group = groups.get(op.commentId); if (group) group.push(op); else groups.set(op.commentId, [op]); }
    return groups;
  }, [ops]);
  const bundleRevisions = useMemo(() => new Map(comments.map(comment => [comment.id, comment.layerChange
    ? JSON.stringify({ change: comment.layerChange, operations: opsByComment.get(comment.id) ?? [] })
    : JSON.stringify({ text: comment.text, sceneDescription: comment.sceneDescription, supplement: comment.supplements?.at(-1)?.id, createdAt: comment.createdAt })])), [comments, opsByComment]);
  useEffect(() => {
    if (!revealToken || !selectedId || lastRevealToken.current === revealToken) return;
    lastRevealToken.current = revealToken;
    setFilter('all'); setSearchQuery(''); setPendingRevealId(selectedId);
  }, [revealToken, selectedId]);
  useEffect(() => {
    if (lastSelectedId.current === selectedId) return;
    lastSelectedId.current = selectedId;
    if (!selectedId) { localSelection.current = null; return; }
    if (localSelection.current === selectedId) { localSelection.current = null; return; }
    setFilter('all'); setSearchQuery(''); setPendingRevealId(selectedId);
  }, [selectedId]);
  const filtered = useMemo(() => comments.filter(comment => filter === 'all'
    || filter === 'feedback' && comment.kind !== 'note'
    || filter === 'notes' && comment.kind === 'note'
    || filter === 'awaiting' && comment.kind !== 'note' && !opsByComment.get(comment.id)?.length
    || filter === 'pending' && opsByComment.get(comment.id)?.some(op => op.type !== 'note' && (op.status === 'proposed' || op.status === 'needs_clarification'))
    || filter === 'applied' && opsByComment.get(comment.id)?.some(op => op.status === 'applied')), [comments, filter, opsByComment]);
  const visible = useMemo(() => selectFeedbackList(filtered, { query: searchQuery, sort, projections, attachments }), [filtered, searchQuery, sort, projections, attachments]);
  const numberById = useMemo(() => new Map(comments.map((comment, index) => [comment.id, index + 1])), [comments]);
  useEffect(() => {
    if (!pendingRevealId || searchQuery || filter !== 'all') return;
    const raf = requestAnimationFrame(() => {
      const card = document.getElementById(`request-${pendingRevealId}`);
      if (!card) return;
      settleIntoView(() => document.getElementById(`request-${pendingRevealId}`));
      setPendingRevealId(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingRevealId, searchQuery, filter, visible]);
  const selectedVisibleIndex = visible.findIndex(comment => comment.id === selectedId);
  const navigationBusy = busy || savingSupplementId !== null || savingCommentId !== null || deletingCommentId !== null;
  const previousComment = selectedVisibleIndex > 0 ? visible[selectedVisibleIndex - 1] : undefined;
  const nextComment = visible[selectedVisibleIndex + 1];
  function selectFromList(comment: Comment) { localSelection.current = comment.id; onSelect(comment); }
  function resetListFilters() { setSearchQuery(''); setSearchOpen(false); setFilter('all'); searchToggleRef.current?.focus(); }
  function moveToComment(comment: Comment | undefined, focusCard = true) {
    if (!comment || navigationBusy || commentInFlight.current || supplementInFlight.current) return;
    selectFromList(comment);
    requestAnimationFrame(() => {
      const card = document.getElementById(`request-${comment.id}`);
      settleIntoView(() => document.getElementById(`request-${comment.id}`));
      // Stepping from the player keeps focus there, so Space still plays and C still writes.
      if (focusCard) card?.querySelector<HTMLButtonElement>('.request-location')?.focus({ preventScroll: true });
    });
  }
  const filters = editingMode ? ([['all','전체'],['awaiting','해석 대기'],['pending','승인 대기'],['applied','적용됨']] as const) : ([['all','전체'],['feedback','피드백'],['notes','메모']] as const);
  const filterCounts = useMemo(() => {
    const counts = { all: comments.length, feedback: 0, notes: 0, awaiting: 0, pending: 0, applied: 0 };
    for (const comment of comments) {
      const related = opsByComment.get(comment.id) ?? [];
      if (comment.kind === 'note') counts.notes++; else counts.feedback++;
      if (comment.kind !== 'note' && related.length === 0) counts.awaiting++;
      if (related.some(op => op.type !== 'note' && (op.status === 'proposed' || op.status === 'needs_clarification'))) counts.pending++;
      if (related.some(op => op.status === 'applied')) counts.applied++;
    }
    return counts;
  }, [comments, opsByComment]);
  function startCommentEdit(comment: Comment) {
    if (busy || commentInFlight.current || comment.layerChange || comment.status === 'applied' || opsByComment.get(comment.id)?.some(op => op.status === 'applied')) return;
    selectFromList(comment);
    setCommentDrafts(drafts => drafts[comment.id] && isChangedDraft(drafts[comment.id]) ? drafts : { ...drafts, [comment.id]: { text: comment.text, sceneDescription: comment.sceneDescription ?? '', originalText: comment.text, originalSceneDescription: comment.sceneDescription ?? '', category: comment.category ?? 'video', originalCategory: comment.category ?? 'video' } });
    setEditingCommentId(comment.id); setFailedCommentId(null); setFilter('all'); setSearchQuery(''); setResumeCommentId(comment.id);
  }
  function cancelCommentEdit(id: string) {
    if (commentInFlight.current) return;
    setEditingCommentId(null); setFailedCommentId(null);
    setFocusAfterAction([`edit-feedback-${id}`]);
    setCommentDrafts(drafts => { const next = { ...drafts }; delete next[id]; return next; });
  }
  async function saveCommentEdit(comment: Comment) {
    const draft = commentDrafts[comment.id];
    if (!draft || !isChangedDraft(draft) || busy || commentInFlight.current) return;
    commentInFlight.current = true; setSavingCommentId(comment.id); setFailedCommentId(null);
    try {
      if (await onEditComment(comment.id, { text: draft.text, sceneDescription: draft.sceneDescription, category: comment.kind === 'note' ? undefined : draft.category })) {
        setEditingCommentId(null); setSearchQuery(''); setFilter('all'); setPendingRevealId(comment.id);
        setFocusAfterAction([`edit-feedback-${comment.id}`]);
        setCommentDrafts(drafts => { const next = { ...drafts }; delete next[comment.id]; return next; });
      } else setFailedCommentId(comment.id);
    } catch { setFailedCommentId(comment.id); }
    finally { commentInFlight.current = false; setSavingCommentId(null); }
  }
  async function deleteComment(comment: Comment) {
    if (busy || commentInFlight.current || savingSupplementId || supplementDrafts[comment.id]?.trim() || commentDrafts[comment.id] && isChangedDraft(commentDrafts[comment.id])) return;
    const focusedBeforeDelete = document.activeElement;
    const hadCardFocus = document.getElementById(`request-${comment.id}`)?.contains(focusedBeforeDelete);
    const index = visible.findIndex(item => item.id === comment.id);
    const neighbors = [visible[index + 1], visible[index - 1]].filter(Boolean).map(item => `locate-feedback-${item.id}`);
    commentInFlight.current = true; setDeletingCommentId(comment.id);
    try {
      if (await onDeleteComment(comment.id)) {
        if (editingCommentId === comment.id) setEditingCommentId(null);
        if (supplementing === comment.id) setSupplementing(null);
        setCommentDrafts(drafts => { const next = { ...drafts }; delete next[comment.id]; return next; });
        if (hadCardFocus && (document.activeElement === focusedBeforeDelete || document.activeElement === document.body)) setFocusAfterAction(neighbors);
      }
    } finally { commentInFlight.current = false; setDeletingCommentId(null); }
  }
  const listening = () => keyboardEnabled && !busy && !commentInFlight.current;
  // ↑ / ↓ steps through the list from anywhere outside a control that uses the arrows itself. Alt keeps working.
  const stepping = (event?: KeyboardEvent) => listening() && !(event && !event.altKey && event.target instanceof Element && event.target.closest('[role="slider"], [role="listbox"], [role="menu"], [role="radiogroup"], [role="tablist"], summary, .vi-details'));
  const step = (to: Comment | undefined) => moveToComment(to, Boolean(panelRef.current?.contains(document.activeElement)));
  /** The card that has the focus, or the selected one. */
  const target = (event?: KeyboardEvent) => {
    const card = event?.target instanceof Element ? event.target.closest('article[data-feedback-id]') : null, focused = card && panelRef.current?.contains(card) ? card.getAttribute('data-feedback-id') : null;
    return visible.find(item => item.id === (focused ?? selectedId));
  };
  useActions('list', [
    { id: 'feedback.previous', group: 'feedback', label: '이전 피드백', row: '이전 / 다음 피드백 (선택한 그림이 없을 때)', keys: ['arrowup', 'alt+arrowup'], repeat: true, when: stepping, run: () => step(previousComment ?? (selectedVisibleIndex < 0 ? visible.at(-1) : undefined)) },
    { id: 'feedback.next', group: 'feedback', label: '다음 피드백', row: '이전 / 다음 피드백 (선택한 그림이 없을 때)', keys: ['arrowdown', 'alt+arrowdown'], repeat: true, when: stepping, run: () => step(nextComment) },
    { id: 'feedback.search', group: 'feedback', label: '피드백 검색 열기', keys: ['/'], when: listening, run: openSearch },
    { id: 'feedback.edit', group: 'feedback', label: '선택한 피드백 수정', keys: ['f2'], when: event => listening() && Boolean(target(event)), run: event => startCommentEdit(target(event)!) },
    { id: 'feedback.remove', group: 'feedback', label: '선택한 피드백을 휴지통으로 이동', keys: ['shift+delete'], when: event => listening() && Boolean(target(event)), run: event => void deleteComment(target(event)!) },
  ]);
  function operationBlocked(op: EditOp) { return busy || commentInFlight.current || supplementInFlight.current || Boolean(supplementDrafts[op.commentId]?.trim()) || Boolean(commentDrafts[op.commentId] && isChangedDraft(commentDrafts[op.commentId])); }
  function startEdit(op: EditOp) { if (operationBlocked(op)) return; setEditing(op.id); setEditValue(String(op.params.factor ?? op.params.text ?? op.params.volume ?? '')); }
  async function prepareContext(comment: Comment) {
    if (busy || bundleInFlight.current) return;
    bundleInFlight.current = true; setPreparingBundleId(comment.id);
    const revision = bundleRevisions.get(comment.id)!;
    try {
      const result = await onPrepareContextBundle(comment.id);
      if (result) setContextBundles(previous => ({ ...previous, [comment.id]: { revision, result } }));
    } finally { bundleInFlight.current = false; setPreparingBundleId(null); }
  }
  async function saveEdit(op: EditOp) {
    if (operationBlocked(op)) return;
    const params = { ...op.params, ...(op.type === 'speed' ? { factor: Number(editValue) } : op.type === 'audio' ? { volume: Number(editValue) } : { text: editValue }) };
    if (await onOp(op.id, { params, status: 'proposed' })) setEditing(null);
  }
  function cancelSupplement(id: string) {
    if (supplementInFlight.current) return;
    setSupplementing(null);
    setFailedSupplementId(null);
    setSupplementDrafts(drafts => { const next = { ...drafts }; delete next[id]; return next; });
    setFocusAfterAction([`supplement-feedback-${id}`]);
  }
  async function saveSupplement(comment: Comment, applied: boolean) {
    const text = supplementDrafts[comment.id]?.trim();
    if (!text || busy || applied || supplementInFlight.current) return;
    supplementInFlight.current = true;
    setSavingSupplementId(comment.id);
    setFailedSupplementId(null);
    try {
      if (await onSupplement(comment.id, text)) {
        setSupplementing(null);
        setFilter('all'); setSearchQuery(''); setPendingRevealId(comment.id);
        setSupplementDrafts(drafts => { const next = { ...drafts }; delete next[comment.id]; return next; });
        setFocusAfterAction([`supplement-feedback-${comment.id}`]);
      } else setFailedSupplementId(comment.id);
    } catch { setFailedSupplementId(comment.id); }
    finally { supplementInFlight.current = false; setSavingSupplementId(null); }
  }
  const cardHandlers = useStableHandlers({ selectFromList, startCommentEdit, deleteComment, saveCommentEdit, cancelCommentEdit, onSelectAuthored, saveEdit, startEdit, onOp, onPreviewOverlay, operationBlocked, prepareContext, onInterpret, saveSupplement, cancelSupplement, onTranscribe });
  // Everything a card reads, except the selection: the object keeps its identity until one of these values changes.
  const cardShared = useShallowStable<CardShared>({
    opsByComment, editingMode, busy, savingSupplementId, savingCommentId, deletingCommentId, commentDrafts, editingCommentId, supplementDrafts, versionsById, projections, drawingStates, contextBundles, bundleRevisions, currentVersion, numberById, supplementing, versions, failedCommentId, attachmentsByComment, transcribingId, editing, editValue, previewOpId, positioning, preparingBundleId, failedSupplementId,
    setSupplementing, setFailedSupplementId, setResumeSupplementId, setCommentDrafts, setFailedCommentId, setEditValue, setPositioning, setSupplementDrafts,
    ...cardHandlers, onTranscribe: onTranscribe ? cardHandlers.onTranscribe : undefined,
  });
  return <section ref={panelRef} className="request-panel" aria-label="시간별 피드백 목록" hidden={hidden}>
    <div className="rq-list-toolbar">
    <div className="panel-heading rq-panel-heading"><div className="rq-heading-title">{heading ?? <h1>{editingMode ? '편집 요청' : '댓글'}</h1>}</div>
      <nav className="rq-navigation" aria-label="피드백 이동"><span title="선택한 피드백 / 표시 중인 피드백">{selectedVisibleIndex < 0 ? '–' : selectedVisibleIndex + 1}<small> / {visible.length}</small></span><button type="button" disabled={navigationBusy || !previousComment} onClick={() => moveToComment(previousComment)} aria-label="이전 피드백" aria-keyshortcuts="ArrowUp" title="이전 피드백 ( ↑ )"><ChevronUp size={16}/></button><button type="button" disabled={navigationBusy || !nextComment} onClick={() => moveToComment(nextComment)} aria-label="다음 피드백" aria-keyshortcuts="ArrowDown" title="다음 피드백 ( ↓ )"><ChevronDown size={16}/></button></nav>
      {headerActions ? <div className="rq-header-actions">{headerActions}</div> : null}</div>
    {pendingCommentEdits.length > 0 ? <button className="rq-draft-summary" disabled={busy || savingCommentId !== null || deletingCommentId !== null} onClick={() => startCommentEdit(pendingCommentEdits[0])}><PencilLine size={13}/><span>수정 중인 피드백 {pendingCommentEdits.length}개 · 이어쓰기</span></button> : null}
    {pendingSupplements.length > 0 ? <button className="rq-draft-summary" disabled={busy || savingSupplementId !== null} onClick={() => { const first = pendingSupplements[0]; setFilter('all'); setSearchQuery(''); setSupplementing(first.id); setFailedSupplementId(null); setResumeSupplementId(first.id); }}><PencilLine size={13}/><span>작성 중인 보완 {pendingSupplements.length}개 · 이어쓰기</span></button> : null}
    <div className="rq-toolbar-row">
      <div className="request-tabs rq-filter-group" role="group" aria-label={editingMode ? '요청 상태 필터' : '댓글 종류 필터'} data-advanced={editingMode}>
        {filters.map(([key,label]) => { const Icon = filterIcons[key]; return <button type="button" key={key} aria-pressed={filter === key} aria-label={`${label} ${filterCounts[key]}개`} title={`${label} ${filterCounts[key]}개`} className={`rq-filter-button${filter === key ? ' active' : ''}`} onClick={() => setFilter(key)}><Icon size={14} aria-hidden="true"/><span className="rq-filter-label">{label}</span><span className="rq-filter-count" aria-hidden="true">{filterCounts[key]}</span></button>; })}
      </div>
      <div className="rq-tools">
        <button type="button" ref={searchToggleRef} className="rq-tool-button" aria-label="피드백 검색" aria-expanded={searchVisible} aria-keyshortcuts="/" data-active={searchVisible} title="검색 ( / )" onClick={() => searchVisible ? closeSearch() : openSearch()}><Search size={15} aria-hidden="true"/></button>
        <button type="button" className="rq-tool-button" aria-label={`정렬: ${sort === 'timeline' ? '영상 시간순' : '최근 작성순'}`} data-active={sort === 'newest'} title={sort === 'timeline' ? `영상 시간순 (${versionName(currentVersion)} 기준) · 누르면 최근 작성순` : '최근 작성순 · 누르면 영상 시간순'} onClick={() => setSort(sort === 'timeline' ? 'newest' : 'timeline')}>{sort === 'timeline' ? <ArrowDownWideNarrow size={15} aria-hidden="true"/> : <History size={15} aria-hidden="true"/>}</button>
      </div>
    </div>
    {searchVisible ? <div className="rq-search" role="search"><Search size={15} aria-hidden="true"/><input ref={searchRef} type="search" aria-label="피드백 검색어" placeholder="댓글·장면·첨부 검색" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) { event.preventDefault(); event.stopPropagation(); if (searchQuery) setSearchQuery(''); else closeSearch(true); } }}/><button type="button" aria-label="검색 닫기" title="검색 닫기 (Esc)" onClick={() => closeSearch(true)}><X size={14}/></button></div> : null}
    {searchQuery.trim() || filter !== 'all' ? <div className="rq-results-summary" role="status"><span>{visible.length}개 표시 · 전체 {comments.length}개</span><button type="button" onClick={resetListFilters}>전체 보기</button></div> : null}
    </div>
    <div className="request-list">
      {visible.length === 0 ? <div className="empty-requests"><MessageSquare size={24}/><p>{comments.length === 0 ? '아직 피드백이 없습니다.' : searchQuery.trim() ? '검색에 맞는 피드백이 없습니다.' : '이 분류의 피드백이 없습니다.'}</p>{searchQuery || filter !== 'all' ? <button type="button" className="outline-mint" onClick={resetListFilters}>검색·필터 초기화</button> : null}</div> : visible.map(comment => <FeedbackCard key={comment.id} comment={comment} selected={selectedId === comment.id} shared={cardShared}/>)}
    </div>
  </section>;
});

/**
 * One feedback card. Memoized so selecting, stepping or typing elsewhere re-renders only the cards that changed:
 * `shared` keeps its identity until a value any card reads actually changes.
 */
