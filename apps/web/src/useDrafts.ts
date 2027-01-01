import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppState, BootstrapState, Draft, DraftEdit, DraftPatch, EditRequest, Project, Version } from '../../../packages/core/types';
import { findDraft, headId, listVersions } from '../../../packages/core/drafts.mjs';
import { api } from './api';
import { versionName } from './editLabels';

/** Where to look after an edit. Without a frame the scene on screen stays. */
export interface EditPlace {
  frame?: number;
  /** Keeps the chosen range on its scenes; otherwise it is used up by the edit. */
  keepRange?: boolean;
  /** Chooses the edit that was just made, so its values can be changed right away. */
  select?: boolean;
}
export type DraftEditRequest = Omit<EditRequest, 'versionId'>;

/** What the timeline, the tabs and the edit list need to show and change drafts. Nothing here renders. */
export interface DraftWorkspace {
  /** Rendered versions, and each draft once as it is now. */
  list: Version[];
  drafts: Draft[];
  /** The draft on screen; undefined on the original and on rendered versions. */
  draft?: Draft;
  edits: DraftEdit[];
  selected: DraftEdit | null;
  /** Why nothing can be edited right now, in the words to show; empty when it can. */
  blocked: string;
  onSelect: (key: string | null) => void;
  /** Edits the version on screen. The original is never touched: its first edit starts a draft. */
  onEdit: (request: DraftEditRequest, place?: EditPlace) => Promise<boolean>;
  onPatch: (id: string, patch: DraftPatch) => Promise<boolean>;
  /** Another take that starts from what is on screen. */
  onNew: () => Promise<boolean>;
  /** Shows another version at the same scene. */
  onOpen: (version: Version) => Promise<boolean>;
  /** Opens an AI's answer as a draft of its own, on the version it was written for. */
  onPlan: (answer: string, versionId: string) => Promise<boolean>;
  /** Takes in what a tool added meanwhile, without changing what is on screen. Answers with the drafts that are new. */
  onRefresh: () => Promise<Draft[]>;
}
/** Undo and redo of drafts, with the time of the change they would take back so other histories can be mixed in. */
export interface HistoryEntry { at: number; run: () => void }
export interface EditHistory { undo: HistoryEntry | null; redo: HistoryEntry | null; /** When something new was last changed. A redo from before that is gone. */ changedAt: number }

interface Options {
  data: AppState | null;
  version: Version | undefined;
  blocked: string;
  /** Takes over the state the server answered with and stays at the scene that was on screen. */
  onState: (state: AppState, place?: EditPlace) => void;
  onError: (message: string) => void;
  onNotice: (message: string, undo?: () => void) => void;
}

const activeVersion = (state: AppState) => state.versions.find(item => item.id === state.project.activeVersionId);
const PICTURE_WAIT = 400;
/** The picture of a new caption is ready before its version shows, so nothing blinks. */
async function loadPictures(next: Version, shown: Version) {
  const known = new Set(shown.graphics?.map(item => item.url)), urls = [...new Set(next.graphics?.map(item => item.url))].filter(url => !known.has(url));
  if (!urls.length) return;
  const pictures = urls.map(url => { const image = new Image(); image.src = url; return image.decode(); });
  await Promise.race([Promise.allSettled(pictures), new Promise(resolve => setTimeout(resolve, PICTURE_WAIT))]);
}

/**
 * Edits run one after the other, each on the result of the last, so quick key presses are never lost or mixed up.
 * Every answer carries the whole state: what plays next is known without another request.
 */
export function useDrafts({ data, version, blocked, onState, onError, onNotice }: Options): DraftWorkspace & { history: EditHistory } {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [changedAt, setChangedAt] = useState(0);
  const latest = useRef({ data, version, blocked, onState, onError, onNotice });
  latest.current = { data, version, blocked, onState, onError, onNotice };
  const tail = useRef<Promise<unknown>>(Promise.resolve());
  /** When undo or redo last moved a draft; the time a step was made says nothing about that. */
  const movedAt = useRef(new Map<string, number>());

  const run = useCallback((action: (version: Version, state: AppState) => Promise<{ state: AppState; place?: EditPlace } | null>) => {
    const task = tail.current.then(async () => {
      const { data: state, version: on, blocked: reason } = latest.current;
      if (!state || !on) return false;
      if (reason) { latest.current.onError(reason); return false; }
      try {
        const result = await action(on, state);
        if (!result) return false;
        const before = new Set(on.edits?.map(edit => edit.key)), next = activeVersion(result.state) ?? on;
        await loadPictures(next, on);
        // The next edit may be waiting already; it must not start from the version before this one.
        latest.current.data = result.state; latest.current.version = next;
        latest.current.onState(result.state, result.place);
        setSelectedKey(selected => result.place?.select ? next.edits?.find(edit => !before.has(edit.key))?.key ?? null : next.edits?.some(edit => edit.key === selected) ? selected : null);
        return true;
      } catch (error) { latest.current.onError((error as Error).message); return false; }
    });
    tail.current = task;
    return task;
  }, []);

  const edit = useCallback((request: DraftEditRequest, place?: EditPlace) => run(async (on, before) => {
    const state = await api<AppState>('/api/edits', 'POST', { ...request, versionId: on.id });
    setChangedAt(Date.now());
    if (state.drafts.length > before.drafts.length && !request.newDraft) latest.current.onNotice(`${versionName(on)}은 그대로 두고 ‘${state.drafts.at(-1)!.label}’에 편집합니다. 렌더 없이 바로 재생됩니다.`);
    return { state, place };
  }), [run]);
  const patch = useCallback((id: string, value: DraftPatch) => run(async (_, before) => {
    const state = await api<AppState>(`/api/drafts/${encodeURIComponent(id)}`, 'PATCH', value);
    if (value.head !== undefined) movedAt.current.set(id, Date.now());
    if (value.deleted) {
      const label = before.drafts.find(draft => draft.id === id)?.label ?? '시안';
      latest.current.onNotice(`‘${label}’ 시안을 지웠습니다.`, () => void patch(id, { deleted: false }));
    }
    return { state, place: { keepRange: true } };
  }), [run]);
  const create = useCallback(() => edit({ newDraft: true }, { keepRange: true }), [edit]);
  const open = useCallback((target: Version) => run(async on => {
    if (target.id === on.id) return null;
    const project = await api<Project>('/api/project', 'PATCH', { activeVersionId: target.id });
    return { state: { ...latest.current.data!, project }, place: { keepRange: true } };
  }).then(() => latest.current.version?.id === target.id), [run]);

  const plan = useCallback((answer: string, versionId: string) => run(async () => {
    const state = await api<AppState>('/api/edit-plans', 'POST', { plan: answer, versionId });
    setChangedAt(Date.now());
    return { state };
  }), [run]);
  const refresh = useCallback(() => {
    const task = tail.current.then(async () => {
      const state = await api<BootstrapState>('/api/state'), before = latest.current.data;
      if ('empty' in state || state.project.id !== before?.project.id) return [];
      const known = new Set(before.drafts.map(item => item.id)), next = { ...state, project: { ...state.project, activeVersionId: before.project.activeVersionId } };
      latest.current.data = next; latest.current.onState(next);
      return state.drafts.filter(item => !known.has(item.id) && !item.deletedAt);
    });
    // Let the connection monitor retry a failed read without poisoning
    // the edit chain or reporting success for an unavailable workspace.
    tail.current = task.catch(() => []);
    return task;
  }, []);

  const draft = findDraft(data?.drafts, version), edits = version?.edits ?? NO_EDITS;
  /** The place where feedback was written can be an earlier step; undo starts from what the draft shows now. */
  const current = draft && version && headId(draft) === version.id && !draft.deletedAt ? draft : undefined;
  const selected = edits.find(item => item.key === selectedKey) ?? null;
  useEffect(() => { setSelectedKey(null); }, [version?.draftId ?? version?.id]);

  return useMemo(() => {
    const step = (head: number, at: number): HistoryEntry | null => current && head >= 0 && head < current.steps.length ? { at, run: () => void patch(current.id, { head }) } : null;
    const shown = data?.versions.find(item => item.id === current?.steps[current.head]);
    const moved = current ? movedAt.current.get(current.id) ?? 0 : 0;
    return {
      list: data ? listVersions(data.versions, data.drafts) : [], drafts: data?.drafts ?? [], draft, edits, selected, blocked,
      onSelect: setSelectedKey, onEdit: edit, onPatch: patch, onNew: create, onOpen: open, onPlan: plan, onRefresh: refresh,
      history: {
        undo: step((current?.head ?? 0) - 1, Math.max(moved, shown ? Date.parse(shown.createdAt) : 0)),
        redo: step((current?.head ?? 0) + 1, moved || (current ? Date.parse(current.updatedAt) : 0)), changedAt,
      },
    };
  }, [data?.versions, data?.drafts, draft, current, edits, selected, blocked, edit, patch, create, open, plan, refresh, changedAt]);
}
const NO_EDITS: DraftEdit[] = [];

/** One undo for everything on the timeline: whichever change was made last is taken back first. */
export function mergeHistory(...histories: EditHistory[]) {
  const latestOf = (entries: (HistoryEntry | null)[]) => entries.reduce<HistoryEntry | null>((best, entry) => entry && (!best || entry.at > best.at) ? entry : best, null);
  const changedAt = Math.max(...histories.map(item => item.changedAt));
  const redo = latestOf(histories.map(item => item.redo));
  return { onUndo: latestOf(histories.map(item => item.undo))?.run, onRedo: redo && redo.at >= changedAt ? redo.run : undefined };
}
