import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AppState, ClipMedia, ClipRender, TimelineClip, Version } from '../../../packages/core/types';
import { CLIP_LIMIT, clipAddition, clipSequence, clipSignature, createClipPlacement, insertChange, isInsert, patchClipPlacement, placeClip, resolveClips, splitClip, type ClipChange, type ClipMode, type ClipPatch } from '../../../packages/core/timeline-clips.mjs';
import { anchorInSequence, anchorToSequence, insertPlace } from '../../../packages/core/clip-sequence.mjs';
import { api, ConnectionError, isAbortError, upload } from './api';
import { previewFile, type ClipPreview } from './clipPreview';
import { time } from './format';
import type { EditHistory } from './useDrafts';

const HISTORY_LIMIT = 50;
let sequence = 0;
const newId = () => `clip_${Date.now().toString(36)}_${(sequence++).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const sameClips = (left: TimelineClip[], right: TimelineClip[]) => left.length === right.length && left.every((clip, index) => {
  const other = right[index];
  return clip === other || [...new Set([...Object.keys(clip), ...Object.keys(other)] as (keyof TimelineClip)[])].every(key => JSON.stringify(clip[key]) === JSON.stringify(other[key]));
});

export interface ClipUpload { name: string; index: number; count: number; stage: 'sending' | 'preparing'; progress: number }

/**
 * Everything the player and the timeline need to show and edit clips. Edits apply at once and save in the background.
 * A `position` is a frame of the joined timeline, which is the version plus the videos inserted into it.
 */
export interface ClipWorkspace {
  items: TimelineClip[];
  media: ClipMedia[];
  selectedId: string | null;
  uploading: ClipUpload | null;
  preview: ClipPreview | null;
  render: ClipRender | null;
  startingRender: boolean;
  /** The combined file no longer matches the clips on screen. */
  renderStale: boolean;
  onSelect: (id: string | null) => void;
  onAddFiles: (files: File[], position: number, mode?: ClipMode, limit?: number) => void;
  onAddEffect: (file: File, position: number, cue: (clipId: string) => void) => void;
  onPlaceMedia: (id: string, position: number, mode: ClipMode, limit?: number) => void;
  onCancelUpload: () => void;
  retrySave?: () => void;
  onChange: (id: string, patch: ClipPatch, beside?: ClipChange['beside']) => void;
  /** Switches a video between lying over the scenes and standing between them. */
  onToggleInsert: (id: string) => void;
  onRemove: (id: string) => void;
  onSplit: (id: string, position: number) => void;
  onDuplicate: (id: string, position: number) => void;
  /** Earlier and undone lists, with the time of each change. */
  history: EditHistory;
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
  const [preview, setPreview] = useState<ClipPreview | null>(null);
  const imported = useRef(new WeakMap<File, ClipMedia>());
  const [render, setRender] = useState<ClipRender | null>(null);
  const [startingRender, setStartingRender] = useState(false);
  const [history, setHistory] = useState<{ undo: number | null; redo: number | null; changedAt: number }>({ undo: null, redo: null, changedAt: 0 });
  const current = useRef(items), revision = useRef(-1), projectId = useRef<string | null>(null);
  const unsaved = useRef<TimelineClip[] | null>(null), saving = useRef<Promise<boolean> | null>(null);
  const interrupted = useRef<TimelineClip[] | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const undoStack = useRef<{ list: TimelineClip[]; at: number }[]>([]), redoStack = useRef<{ list: TimelineClip[]; at: number }[]>([]);
  const uploadAbort = useRef<AbortController | null>(null);

  const media = useMemo(() => {
    const known = data?.clipMedia ?? [];
    // A repeated upload can return an existing media ID. Keep recency and one row per ID.
    const recent = new Set(uploaded.map(item => item.id));
    return [...known.filter(item => !recent.has(item.id)), ...uploaded];
  }, [data?.clipMedia, uploaded]);
  const latest = useRef({ data, version, media, reload, onError, onNotice });
  latest.current = { data, version, media, reload, onError, onNotice };

  const show = useCallback((next: TimelineClip[]) => { current.current = next; setItems(next); }, []);
  const countHistory = (changed = false) => setHistory(before => ({ undo: undoStack.current.at(-1)?.at ?? null, redo: redoStack.current.at(-1)?.at ?? null, changedAt: changed ? Date.now() : before.changedAt }));

  // Server state is adopted only when it is newer than this list, so a slow refresh never rolls back an edit.
  useLayoutEffect(() => {
    if (!data) return;
    if (projectId.current !== data.project.id) {
      projectId.current = data.project.id; revision.current = -1; unsaved.current = null; saving.current = null;
      interrupted.current = null; setSaveFailed(false);
      undoStack.current = []; redoStack.current = []; countHistory();
      uploadAbort.current?.abort(); uploadAbort.current = null;
      imported.current = new WeakMap(); setPreview(null); setUploading(null); setUploaded([]); setSelectedId(null);
    }
    if (saving.current || unsaved.current || data.clipRevision <= revision.current) return;
    if (revision.current >= 0) { undoStack.current = []; redoStack.current = []; countHistory(); }
    revision.current = data.clipRevision; show(data.clips);
  }, [data, show]);
  useEffect(() => () => uploadAbort.current?.abort(), []);
  useEffect(() => { setRender(data?.clipRender ?? null); }, [data?.clipRender]);

  const flush = useCallback((): Promise<boolean> => {
    if (saving.current) return saving.current;
    const project = projectId.current;
    const save = async () => {
      let sent = interrupted.current;
      try {
        if (sent) {
          // The response could have been lost after commit. Reconcile only
          // our own write; keep the worker's revision guard for other tabs.
          const remote = await api<AppState>('/api/state');
          if (projectId.current !== project) return false;
          if (remote.project?.id !== project) throw new ConnectionError('프로젝트가 달라졌습니다.');
          if (remote.clipRevision === revision.current + 1 && sameClips(sent, remote.clips)) {
            revision.current = remote.clipRevision;
            if (sameClips(current.current, remote.clips)) unsaved.current = null;
          }
          interrupted.current = null;
        }
        while (unsaved.current) {
          const clips = unsaved.current; unsaved.current = null;
          sent = clips;
          const saved = await api<{ clipRevision: number }>('/api/clips', 'PUT', { clips, revision: revision.current });
          if (projectId.current !== project) return false;
          revision.current = saved.clipRevision;
        }
        setSaveFailed(false);
        return true;
      } catch (error) {
        if (projectId.current !== project) return false;
        if (sent && error instanceof ConnectionError) {
          interrupted.current = sent;
          unsaved.current = current.current;
          setSaveFailed(true);
          return false;
        }
        interrupted.current = null; setSaveFailed(false);
        // The saved list on the server becomes the truth again, including edits made in another window.
        unsaved.current = null; revision.current = -1; saving.current = null;
        undoStack.current = []; redoStack.current = []; countHistory();
        latest.current.onError(`얹은 클립을 저장하지 못했습니다. ${(error as Error).message}`);
        await latest.current.reload().catch(() => {});
        return false;
      }
    };
    const task = save().finally(() => {
      if (saving.current === task) saving.current = null;
      if (unsaved.current && !saving.current && !interrupted.current) void flush();
    });
    return saving.current = task;
  }, []);

  const commit = useCallback((next: TimelineClip[]) => {
    undoStack.current = [...undoStack.current.slice(1 - HISTORY_LIMIT), { list: current.current, at: Date.now() }]; redoStack.current = [];
    countHistory(true); show(next); unsaved.current = next; void flush();
  }, [flush, show]);
  const step = useCallback((from: typeof undoStack, to: typeof undoStack) => {
    const next = from.current.pop();
    if (!next) return;
    to.current.push({ list: current.current, at: Date.now() });
    countHistory(); show(next.list); unsaved.current = next.list; void flush();
    setSelectedId(id => next.list.some(item => item.id === id) ? id : null);
  }, [flush, show]);

  /** Runs an edit rule; an impossible value is reported instead of being applied. */
  const edit = useCallback((change: (list: TimelineClip[]) => TimelineClip[] | null) => {
    try { const next = change(current.current); if (next) commit(next); return Boolean(next); }
    catch (error) { latest.current.onError((error as Error).message); return false; }
  }, [commit]);

  /** The list as it plays right now, before React has rendered the last edit. */
  const situation = useCallback((target: Version) => {
    const resolved = resolveClips(current.current, latest.current.media, latest.current.data?.versions ?? [], target);
    return { resolved, sequence: clipSequence(target.durationFrames, resolved) };
  }, []);
  const checkRoom = () => { if (current.current.length >= CLIP_LIMIT) throw new Error(`클립은 최대 ${CLIP_LIMIT}개까지 얹을 수 있습니다.`); };

  const place = useCallback((file: ClipMedia, target: Version, { patch, beside }: ClipChange, id = newId()) => {
    checkRoom();
    const placement = createClipPlacement({ mediaId: file.id, versionId: target.id, ...patch }, file, target);
    const clip = { id, ...placement, createdAt: new Date().toISOString() };
    commit(placeClip([...current.current, clip], id, {}, beside));
    setSelectedId(id);
    return id;
  }, [commit]);

  const placeMedia = useCallback((id: string, position: number, mode: ClipMode, limit?: number) => {
    const { version, media, onError } = latest.current;
    const item = media.find(file => file.id === id);
    if (!version || !item) return;
    try { place(item, version, clipAddition(item, situation(version).sequence, position, mode, limit)); }
    catch (error) { onError((error as Error).message); }
  }, [place, situation]);

  const addFiles = useCallback(async (files: File[], position: number, mode: ClipMode, limit?: number, cue?: (id: string) => void) => {
    const target = latest.current.version;
    if (!files.length || !target) return;
    if (uploadAbort.current) { latest.current.onError('먼저 추가 중인 파일이 끝난 뒤 다시 추가해 주세요.'); return; }
    const controller = uploadAbort.current = new AbortController();
    const { sequence: before } = situation(target);
    const cut = insertPlace(before, position), anchor = anchorInSequence(before, Math.min(position, before.frames - 1));
    // Multiple files of the same kind follow one another. Keep the original anchor
    // even if the user moves the playhead while a large file is being copied.
    const previous: Partial<Record<ClipMedia['kind'], string>> = {};
    let added = 0, skipped = 0;
    try {
      for (const [index, file] of files.entries()) {
        checkRoom();
        const id = newId(), base = { name: file.name, index, count: files.length };
        cue?.(id);
        let item = imported.current.get(file);
        if (!item) {
          if (files.length === 1) setPreview(previewFile(file, id, target.id, before, Math.min(position, before.frames - 1), mode, limit));
          setUploading({ ...base, stage: 'sending', progress: 0 });
          item = await upload<ClipMedia>('/api/clip-media', file, file.name, undefined, {
            signal: controller.signal,
            onProgress: (sent, total) => {
              if (!controller.signal.aborted) setUploading({ ...base, stage: sent >= total ? 'preparing' : 'sending', progress: total ? sent / total : 0 });
            },
          });
          controller.signal.throwIfAborted();
          const saved = item;
          imported.current.set(file, saved);
          setUploaded(list => [...list.filter(item => item.id !== saved.id), saved]);
          latest.current.media = [...latest.current.media.filter(item => item.id !== saved.id), saved];
        }
        const { resolved, sequence } = situation(target);
        const follows = resolved.find(clip => clip.id === previous[item.kind]);
        if (mode === 'insert' && item.kind === 'video') {
          const beside = follows ? { id: follows.id, side: 'after' as const } : cut.beside;
          previous.video = place(item, target, { patch: { insert: true, startFrame: cut.startFrame }, beside }, id);
        } else {
          const at = follows?.frameOut ?? anchorToSequence(sequence, anchor.startFrame, anchor.into);
          if (at >= sequence.frames) { skipped++; continue; }
          previous[item.kind] = place(item, target, clipAddition(item, sequence, at, mode, limit), id);
        }
        added++;
      }
      if (skipped) latest.current.onNotice(`${added}개 추가 · 영상 끝을 넘는 ${skipped}개는 제외했습니다.`);
      else if (added > 1) latest.current.onNotice(`${time(anchor.startFrame)}에 클립 ${added}개를 이어서 놓았습니다.`);
    } catch (error) {
      if (!isAbortError(error)) latest.current.onError(`파일을 얹지 못했습니다. ${(error as Error).message}`);
    } finally {
      if (uploadAbort.current === controller) {
        uploadAbort.current = null; setUploading(null); setPreview(null);
      }
    }
  }, [place, situation]);

  const change = useCallback((id: string, patch: ClipPatch, beside: ClipChange['beside'] = null) => {
    edit(list => {
      const clip = list.find(item => item.id === id);
      if (!clip) return null;
      const moved = placeClip(list, id, patch, beside), { versionId, startFrame } = moved.find(item => item.id === id)!;
      const placement = patchClipPlacement(clip, patch.startFrame === undefined ? patch : { ...patch, versionId, startFrame }, latest.current.media.find(item => item.id === clip.mediaId), latest.current.data?.versions ?? []);
      const next = moved.map(item => item.id === id ? { id, ...placement, createdAt: clip.createdAt } : item);
      return sameClips(list, next) ? null : next;
    });
  }, [edit]);
  const toggleInsert = useCallback((id: string) => {
    const target = latest.current.version;
    if (!target) return;
    const { resolved, sequence } = situation(target), clip = resolved.find(item => item.id === id);
    if (!clip || clip.kind !== 'video') return;
    const { patch, beside } = insertChange(clip, sequence);
    change(id, { ...patch, versionId: target.id }, beside);
  }, [change, situation]);
  const remove = useCallback((id: string) => {
    if (edit(list => list.some(item => item.id === id) ? list.filter(item => item.id !== id) : null)) setSelectedId(selected => selected === id ? null : selected);
  }, [edit]);
  const split = useCallback((id: string, position: number) => {
    const target = latest.current.version;
    if (!target) return;
    const { resolved, sequence } = situation(target), clip = resolved.find(item => item.id === id);
    if (!clip) return;
    let rightId = '';
    const done = edit(list => {
      checkRoom();
      const index = list.findIndex(item => item.id === id), parts = splitClip(list[index], clip, target.id, position, sequence);
      if (!parts) throw new Error('재생 위치를 클립 안쪽으로 옮긴 뒤 나눠 주세요.');
      // Both halves keep the original's place in the stacking order.
      return [...list.slice(0, index), parts.left, { ...parts.right, id: rightId = newId(), createdAt: new Date().toISOString() }, ...list.slice(index + 1)];
    });
    if (done) setSelectedId(rightId);
  }, [edit, situation]);
  const duplicate = useCallback((id: string, position: number) => {
    const target = latest.current.version;
    if (!target) return;
    const copyId = newId(), { resolved, sequence } = situation(target), source = resolved.find(item => item.id === id);
    if (edit(list => {
      checkRoom();
      const clip = list.find(item => item.id === id);
      if (!clip) return null;
      const copy = { ...clip, id: copyId, createdAt: new Date().toISOString() };
      // A copied insert plays right after the original; a laid clip is copied to the playhead.
      if (source && isInsert(source)) return placeClip([...list, copy], copyId, {}, { id, side: 'after' });
      const { into: _, ...rest } = copy, { startFrame, into } = anchorInSequence(sequence, Math.min(position, sequence.frames - 1));
      return [...list, { ...rest, versionId: target.id, startFrame, ...(into === null ? {} : { into }) }];
    })) setSelectedId(copyId);
  }, [edit, situation]);

  const versions = data?.versions;
  const signature = useMemo(() => versions && version
    ? clipSignature(version.id, resolveClips(items, media, versions, version)) : '', [items, media, versions, version]);
  const latestSignature = useRef(signature);
  latestSignature.current = signature;
  const startRender = useCallback(async () => {
    const target = latest.current.version;
    if (!target || uploadAbort.current || startingRender || interrupted.current) return;
    setStartingRender(true);
    try {
      if (saving.current && !await saving.current) return;
      if (target.id !== latest.current.version?.id || revision.current < 0 || uploadAbort.current || saving.current) return;
      const record = await api<ClipRender>('/api/clip-render', 'POST', { versionId: target.id, revision: revision.current });
      if (latest.current.data?.versions.some(version => version.id === target.id)) setRender(record);
    } catch (error) { latest.current.onError((error as Error).message); }
    finally { setStartingRender(false); }
  }, [startingRender]);
  const cancelRender = useCallback(() => { void api('/api/clip-render', 'DELETE').catch(error => latest.current.onError((error as Error).message)); }, []);

  useEffect(() => {
    if (render?.status !== 'running') return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async () => {
      try {
        const sent = performance.now();
        const next = await api<ClipRender | null>(`/api/clip-render?watch=${render.id}`, 'GET', undefined, controller.signal);
        if (controller.signal.aborted) return;
        setRender(next);
        if (next?.status === 'running' && next.id === render.id) {
          // Older workers return immediately. Bound their request rate without
          // delaying the completion event from a worker that supports waiting.
          retry = window.setTimeout(watch, Math.max(0, 250 - (performance.now() - sent)));
        }
        if (next?.status === 'completed') {
          latest.current.onNotice(next.signature === latestSignature.current && !uploadAbort.current
            ? 'MP4가 준비됐습니다. 위쪽의 MP4 받기를 누르세요.'
            : 'MP4를 만드는 동안 편집이 바뀌었습니다. 최신 내용을 받으려면 다시 만들어 주세요.');
        }
        if (next?.status === 'failed') latest.current.onError(next.error || 'MP4를 만들지 못했습니다.');
      } catch {
        if (!controller.signal.aborted) retry = window.setTimeout(watch, 1000);
      }
    };
    void watch();
    return () => { controller.abort(); window.clearTimeout(retry); };
  }, [render?.id, render?.status]);

  const undo = useCallback(() => step(undoStack, redoStack), [step]), redo = useCallback(() => step(redoStack, undoStack), [step]);
  return useMemo<ClipWorkspace>(() => ({
    items, media, selectedId, uploading, preview, render, startingRender, renderStale: Boolean(render && render.signature !== signature),
    onSelect: setSelectedId, onAddFiles: (files, position, mode = 'mix', limit) => void addFiles(files, position, mode, limit), onPlaceMedia: placeMedia,
    onAddEffect: (file, position, cue) => void addFiles([file], position, 'mix', undefined, cue),
    onCancelUpload: () => uploadAbort.current?.abort(),
    retrySave: saveFailed ? () => void flush() : undefined,
    onChange: change, onToggleInsert: toggleInsert, onRemove: remove, onSplit: split, onDuplicate: duplicate,
    history: { undo: history.undo === null ? null : { at: history.undo, run: undo }, redo: history.redo === null ? null : { at: history.redo, run: redo }, changedAt: history.changedAt },
    onRender: () => void startRender(), onCancelRender: cancelRender,
  }), [items, media, selectedId, uploading, preview, render, startingRender, signature, history, addFiles, placeMedia, change, toggleInsert, remove, split, duplicate, undo, redo, startRender, cancelRender, saveFailed, flush]);
}
