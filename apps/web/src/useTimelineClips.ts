import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AppState, ClipMedia, ClipRender, TimelineClip, Version } from '../../../packages/core/types';
import { CLIP_LIMIT, clipSignature, createClipPlacement, patchClipPlacement, resolveClips, splitClip, type ClipPatch, type ResolvedClip } from '../../../packages/core/timeline-clips.mjs';
import { api, isAbortError, upload } from './api';
import { time } from './format';

const HISTORY_LIMIT = 50;
/** Adding at the very end would leave nothing to see or hear, so the clip starts at the beginning instead. */
const MIN_ROOM_FRAMES = 15;
let sequence = 0;
const newId = () => `clip_${Date.now().toString(36)}_${(sequence++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

export interface ClipUpload { name: string; index: number; count: number; stage: 'sending' | 'preparing'; progress: number }

/** Everything the player and the timeline need to show and edit clips. Edits apply at once and save in the background. */
export interface ClipWorkspace {
  items: TimelineClip[];
  media: ClipMedia[];
  selectedId: string | null;
  uploading: ClipUpload | null;
  render: ClipRender | null;
  /** The combined file no longer matches the clips on screen. */
  renderStale: boolean;
  onSelect: (id: string | null) => void;
  onAddFiles: (files: File[], frame: number) => void;
  onCancelUpload: () => void;
  onChange: (id: string, patch: ClipPatch) => void;
  onRemove: (id: string) => void;
  onSplit: (id: string, frame: number) => void;
  onDuplicate: (id: string, frame: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onRender: () => void;
  onCancelRender: () => void;
}

interface Options {
  data: AppState | null;
  version: Version | undefined;
  reload: () => Promise<unknown>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}

/**
 * Owns the clip list. The list on screen is the truth while editing; the whole list is saved after each change, and
 * changes made while a save is running are sent together afterwards. Undo is simply an earlier list.
 */
export function useTimelineClips({ data, version, reload, onError, onNotice }: Options): ClipWorkspace {
  const [items, setItems] = useState<TimelineClip[]>([]);
  const [uploaded, setUploaded] = useState<ClipMedia[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState<ClipUpload | null>(null);
  const [render, setRender] = useState<ClipRender | null>(null);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const current = useRef(items), revision = useRef(-1), projectId = useRef<string | null>(null);
  const unsaved = useRef<TimelineClip[] | null>(null), saving = useRef<Promise<void> | null>(null);
  const undoStack = useRef<TimelineClip[][]>([]), redoStack = useRef<TimelineClip[][]>([]);
  const uploadAbort = useRef<AbortController | null>(null);

  const media = useMemo(() => {
    const known = data?.clipMedia ?? [], ids = new Set(known.map(item => item.id));
    return [...known, ...uploaded.filter(item => !ids.has(item.id))];
  }, [data?.clipMedia, uploaded]);
  const latest = useRef({ data, version, media, reload, onError, onNotice });
  latest.current = { data, version, media, reload, onError, onNotice };

  const show = useCallback((next: TimelineClip[]) => { current.current = next; setItems(next); }, []);
  const countHistory = () => setHistory({ undo: undoStack.current.length, redo: redoStack.current.length });

  // Server state is adopted only when it is newer than this list, so a slow refresh never rolls back an edit.
  useLayoutEffect(() => {
    if (!data) return;
    if (projectId.current !== data.project.id) {
      projectId.current = data.project.id; revision.current = -1; unsaved.current = null; saving.current = null;
      undoStack.current = []; redoStack.current = []; countHistory();
      uploadAbort.current?.abort(); setUploaded([]); setSelectedId(null);
    }
    if (saving.current || unsaved.current || data.clipRevision <= revision.current) return;
    if (revision.current >= 0) { undoStack.current = []; redoStack.current = []; countHistory(); }
    revision.current = data.clipRevision; show(data.clips);
  }, [data, show]);
  useEffect(() => { setRender(data?.clipRender ?? null); }, [data?.clipRender]);

  const flush = useCallback((): Promise<void> => {
    if (saving.current) return saving.current;
    const project = projectId.current;
    const save = async () => {
      try {
        while (unsaved.current) {
          const clips = unsaved.current; unsaved.current = null;
          const saved = await api<{ clipRevision: number }>('/api/clips', 'PUT', { clips, revision: revision.current });
          if (projectId.current !== project) return;
          revision.current = saved.clipRevision;
        }
      } catch (error) {
        if (projectId.current !== project) return;
        // The saved list on the server becomes the truth again, including edits made in another window.
        unsaved.current = null; revision.current = -1; saving.current = null;
        undoStack.current = []; redoStack.current = []; countHistory();
        latest.current.onError(`얹은 클립을 저장하지 못했습니다. ${(error as Error).message}`);
        await latest.current.reload().catch(() => {});
      }
    };
    const task: Promise<void> = save().finally(() => {
      if (saving.current === task) saving.current = null;
      if (unsaved.current && !saving.current) void flush();
    });
    return saving.current = task;
  }, []);

  const commit = useCallback((next: TimelineClip[]) => {
    undoStack.current = [...undoStack.current.slice(1 - HISTORY_LIMIT), current.current]; redoStack.current = [];
    countHistory(); show(next); unsaved.current = next; void flush();
  }, [flush, show]);
  const step = useCallback((from: typeof undoStack, to: typeof undoStack) => {
    const next = from.current.pop();
    if (!next) return;
    to.current.push(current.current);
    countHistory(); show(next); unsaved.current = next; void flush();
    setSelectedId(id => next.some(item => item.id === id) ? id : null);
  }, [flush, show]);

  /** Runs an edit rule; an impossible value is reported instead of being applied. */
  const edit = useCallback((change: (list: TimelineClip[]) => TimelineClip[] | null) => {
    try { const next = change(current.current); if (next) commit(next); return Boolean(next); }
    catch (error) { latest.current.onError((error as Error).message); return false; }
  }, [commit]);

  const place = useCallback((file: ClipMedia, target: Version, startFrame: number) => {
    const clip = { id: newId(), ...createClipPlacement({ mediaId: file.id, versionId: target.id, startFrame }, file, target), createdAt: new Date().toISOString() };
    if (current.current.length >= CLIP_LIMIT) throw new Error(`클립은 최대 ${CLIP_LIMIT}개까지 얹을 수 있습니다.`);
    commit([...current.current, clip]); setSelectedId(clip.id);
    return clip;
  }, [commit]);

  const addFiles = useCallback(async (files: File[], frame: number) => {
    const target = latest.current.version;
    if (!files.length || !target) return;
    if (uploadAbort.current) { latest.current.onError('먼저 추가 중인 파일이 끝난 뒤 다시 추가해 주세요.'); return; }
    const controller = uploadAbort.current = new AbortController(), room = target.durationFrames - frame;
    // Several files of one kind follow each other instead of piling up on one spot.
    const next = { audio: room < MIN_ROOM_FRAMES ? 0 : frame, video: room < MIN_ROOM_FRAMES ? 0 : frame };
    let added = 0, last = '', skipped = 0;
    try {
      for (const [index, file] of files.entries()) {
        const base = { name: file.name, index, count: files.length };
        setUploading({ ...base, stage: 'sending', progress: 0 });
        const item = await upload<ClipMedia>('/api/clip-media', file, file.name, undefined, { signal: controller.signal, onProgress: (sent, total) => setUploading({ ...base, stage: sent >= total ? 'preparing' : 'sending', progress: total ? sent / total : 0 }) });
        setUploaded(list => [...list, item]);
        latest.current.media = [...latest.current.media, item];
        if (next[item.kind] >= target.durationFrames) { skipped++; continue; }
        const clip = place(item, target, next[item.kind]);
        next[item.kind] += clip.durationFrames; added++; last = `${file.name} · ${time(clip.startFrame)}`;
      }
      if (added) latest.current.onNotice(`${added > 1 ? `${added}개를 이어서` : `${last}에`} 얹었습니다. 렌더 없이 재생하면 바로 들리고 보입니다.${skipped ? ` 영상 끝을 넘는 ${skipped}개는 얹지 않았습니다.` : ''}`);
      else if (skipped) latest.current.onError('영상 끝을 넘어 얹을 자리가 없습니다. 재생 위치를 앞으로 옮겨 다시 추가해 주세요.');
    } catch (error) {
      if (!isAbortError(error)) latest.current.onError(`파일을 얹지 못했습니다. ${(error as Error).message}`);
    } finally { if (uploadAbort.current === controller) uploadAbort.current = null; setUploading(null); }
  }, [place]);

  const resolveNow = (id: string): ResolvedClip | undefined => {
    const { data: state, version: target, media: files } = latest.current;
    return state && target ? resolveClips(current.current.filter(item => item.id === id), files, state.versions, target)[0] : undefined;
  };
  const change = useCallback((id: string, patch: ClipPatch) => {
    edit(list => {
      const clip = list.find(item => item.id === id);
      if (!clip || !(Object.keys(patch) as (keyof ClipPatch)[]).some(key => JSON.stringify(clip[key]) !== JSON.stringify(patch[key]))) return null;
      const { media: files, data: state } = latest.current;
      const placement = patchClipPlacement(clip, patch, files.find(item => item.id === clip.mediaId), state?.versions ?? []);
      return list.map(item => item.id === id ? { id, ...placement, createdAt: clip.createdAt } : item);
    });
  }, [edit]);
  const remove = useCallback((id: string) => {
    if (edit(list => list.some(item => item.id === id) ? list.filter(item => item.id !== id) : null)) setSelectedId(selected => selected === id ? null : selected);
  }, [edit]);
  const split = useCallback((id: string, frame: number) => {
    const resolved = resolveNow(id), target = latest.current.version;
    if (!resolved || !target) return;
    let rightId = '';
    const done = edit(list => {
      if (list.length >= CLIP_LIMIT) throw new Error(`클립은 최대 ${CLIP_LIMIT}개까지 얹을 수 있습니다.`);
      const index = list.findIndex(item => item.id === id), parts = splitClip(list[index], resolved, target.id, frame);
      if (!parts) throw new Error('재생 위치를 클립 안쪽으로 옮긴 뒤 나눠 주세요.');
      // Both halves keep the original's place in the stacking order.
      return [...list.slice(0, index), parts.left, { ...parts.right, id: rightId = newId(), createdAt: new Date().toISOString() }, ...list.slice(index + 1)];
    });
    if (done) setSelectedId(rightId);
  }, [edit]);
  const duplicate = useCallback((id: string, frame: number) => {
    const target = latest.current.version;
    if (!target) return;
    const copyId = newId();
    if (edit(list => {
      if (list.length >= CLIP_LIMIT) throw new Error(`클립은 최대 ${CLIP_LIMIT}개까지 얹을 수 있습니다.`);
      const clip = list.find(item => item.id === id);
      return clip ? [...list, { ...clip, id: copyId, versionId: target.id, startFrame: Math.min(frame, target.durationFrames - 1), createdAt: new Date().toISOString() }] : null;
    })) setSelectedId(copyId);
  }, [edit]);

  const startRender = useCallback(async () => {
    const target = latest.current.version;
    if (!target) return;
    try { await saving.current; setRender(await api<ClipRender>('/api/clip-render', 'POST', { versionId: target.id })); }
    catch (error) { latest.current.onError((error as Error).message); }
  }, []);
  const cancelRender = useCallback(() => { void api('/api/clip-render', 'DELETE').catch(error => latest.current.onError((error as Error).message)); }, []);
  useEffect(() => {
    if (render?.status !== 'running') return;
    let stopped = false;
    const timer = setInterval(() => {
      void api<ClipRender | null>('/api/clip-render').then(next => {
        if (stopped) return;
        setRender(next);
        if (next?.status === 'completed') latest.current.onNotice('음악과 영상을 합친 MP4가 준비됐습니다.');
        if (next?.status === 'failed') latest.current.onError(next.error || 'MP4를 만들지 못했습니다.');
      }).catch(() => { /* The next poll retries. */ });
    }, 500);
    return () => { stopped = true; clearInterval(timer); };
  }, [render?.id, render?.status]);

  const signature = useMemo(() => data && version ? clipSignature(version.id, resolveClips(items, media, data.versions, version)) : '', [items, media, data, version]);
  const undo = useCallback(() => step(undoStack, redoStack), [step]), redo = useCallback(() => step(redoStack, undoStack), [step]);
  return useMemo<ClipWorkspace>(() => ({
    items, media, selectedId, uploading, render, renderStale: Boolean(render && render.signature !== signature),
    onSelect: setSelectedId, onAddFiles: (files, frame) => void addFiles(files, frame), onCancelUpload: () => uploadAbort.current?.abort(),
    onChange: change, onRemove: remove, onSplit: split, onDuplicate: duplicate,
    onUndo: history.undo ? undo : undefined, onRedo: history.redo ? redo : undefined,
    onRender: () => void startRender(), onCancelRender: cancelRender,
  }), [items, media, selectedId, uploading, render, signature, history, addFiles, change, remove, split, duplicate, undo, redo, startRender, cancelRender]);
}
