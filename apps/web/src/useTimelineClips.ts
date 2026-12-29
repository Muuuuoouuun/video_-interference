import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AppState, ClipMedia, ClipRender, TimelineClip, Version } from '../../../packages/core/types';
import { CLIP_LIMIT, clipSequence, clipSignature, createClipPlacement, insertChange, isInsert, patchClipPlacement, placeClip, resolveClips, splitClip, type ClipChange, type ClipPatch } from '../../../packages/core/timeline-clips.mjs';
import { anchorInSequence, anchorToSequence, insertPlace } from '../../../packages/core/clip-sequence.mjs';
import { effectMedia, effectPlacement } from '../../../packages/core/sound-effects.mjs';
import { api, isAbortError, upload } from './api';
import { time } from './format';
import type { EditHistory } from './useDrafts';

const HISTORY_LIMIT = 50;
/** Adding at the very end would leave nothing to see or hear, so the clip starts at the beginning instead. */
const MIN_ROOM_FRAMES = 15;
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
  render: ClipRender | null;
  /** The combined file no longer matches the clips on screen. */
  renderStale: boolean;
  onSelect: (id: string | null) => void;
  /** With `insert`, videos open the timeline there and push the rest back; sound is always laid over. */
  onAddFiles: (files: File[], position: number, insert?: boolean) => void;
  onCancelUpload: () => void;
  /** Puts a built-in sound effect where its accent falls on `position`. Heard at once: there is no file to send. */
  onAddEffect: (effect: string, position: number) => void;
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
  const [render, setRender] = useState<ClipRender | null>(null);
  const [history, setHistory] = useState<{ undo: number | null; redo: number | null; changedAt: number }>({ undo: null, redo: null, changedAt: 0 });
  const current = useRef(items), revision = useRef(-1), projectId = useRef<string | null>(null);
  const unsaved = useRef<TimelineClip[] | null>(null), saving = useRef<Promise<void> | null>(null);
  const undoStack = useRef<{ list: TimelineClip[]; at: number }[]>([]), redoStack = useRef<{ list: TimelineClip[]; at: number }[]>([]);
  const uploadAbort = useRef<AbortController | null>(null);

  const media = useMemo(() => {
    const known = data?.clipMedia ?? [], ids = new Set(known.map(item => item.id));
    return [...known, ...uploaded.filter(item => !ids.has(item.id))];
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

  const place = useCallback((file: ClipMedia, target: Version, patch: ClipPatch, beside: ClipChange['beside'] = null) => {
    const clip = { id: newId(), ...createClipPlacement({ mediaId: file.id, versionId: target.id, ...patch }, file, target), createdAt: new Date().toISOString() };
    checkRoom();
    commit(placeClip([...current.current, clip], clip.id, {}, beside)); setSelectedId(clip.id);
    return clip.id;
  }, [commit]);

  const remember = (item: ClipMedia) => { if (latest.current.media.some(file => file.id === item.id)) return; setUploaded(list => [...list, item]); latest.current.media = [...latest.current.media, item]; };
  const addEffect = useCallback((effect: string, position: number) => {
    const target = latest.current.version, file = effectMedia(effect), placement = effectPlacement(effect, position);
    if (!target || !file || !placement) return;
    const { sequence } = situation(target), { mediaId: _, startFrame, ...sound } = placement;
    try { remember(file); place(file, target, { ...sound, ...anchorInSequence(sequence, Math.min(startFrame, sequence.frames - 1)) }); }
    catch (error) { latest.current.onError((error as Error).message); }
  }, [place, situation]);

  const addFiles = useCallback(async (files: File[], position: number, insert: boolean) => {
    const target = latest.current.version;
    if (!files.length || !target) return;
    if (uploadAbort.current) { latest.current.onError('먼저 추가 중인 파일이 끝난 뒤 다시 추가해 주세요.'); return; }
    const controller = uploadAbort.current = new AbortController(), { sequence: before } = situation(target);
    // Kept as places in the version, so edits made while the files load do not move where they land.
    const cut = insertPlace(before, position), anchor = anchorInSequence(before, before.frames - position < MIN_ROOM_FRAMES ? 0 : position);
    // Several files of one kind follow each other instead of piling up on one spot.
    const previous: Partial<Record<ClipMedia['kind'], string>> = {};
    let laid = 0, inserted = 0, last = '', skipped = 0, pictures = false;
    try {
      for (const [index, file] of files.entries()) {
        const base = { name: file.name, index, count: files.length };
        setUploading({ ...base, stage: 'sending', progress: 0 });
        const item = await upload<ClipMedia>('/api/clip-media', file, file.name, undefined, { signal: controller.signal, onProgress: (sent, total) => setUploading({ ...base, stage: sent >= total ? 'preparing' : 'sending', progress: total ? sent / total : 0 }) });
        remember(item);
        const { resolved, sequence } = situation(target), follows = resolved.find(clip => clip.id === previous[item.kind]);
        if (insert && item.kind === 'video') {
          previous.video = place(item, target, { insert: true, startFrame: cut.startFrame }, follows ? { id: follows.id, side: 'after' } : cut.beside); inserted++;
        } else {
          const at = follows ? follows.frameOut : anchorToSequence(sequence, anchor.startFrame, anchor.into);
          if (at >= sequence.frames) { skipped++; continue; }
          previous[item.kind] = place(item, target, anchorInSequence(sequence, at)); laid++; pictures ||= item.kind === 'video';
        }
        last = `${file.name} · ${time(insert && item.kind === 'video' ? cut.startFrame : anchor.startFrame)}`;
      }
      const left = skipped ? ` 영상 끝을 넘는 ${skipped}개는 얹지 않았습니다.` : '', where = laid + inserted > 1 ? `${laid + inserted}개를 이어서` : `${last}에`;
      if (inserted) latest.current.onNotice(`${where} ${laid ? '넣었습니다' : '끼워 넣었습니다'}. 뒤 장면이 그만큼 밀려나며, 렌더 없이 바로 이어서 재생됩니다.${left}`);
      else if (laid) latest.current.onNotice(`${where} 얹었습니다. 렌더 없이 재생하면 바로 들리고 보입니다.${pictures ? ' 아래 ‘끼워 넣기’를 누르면 장면 사이로 들어가 뒤 장면을 밀어냅니다.' : ''}${left}`);
      else if (skipped) latest.current.onError('영상 끝을 넘어 얹을 자리가 없습니다. 재생 위치를 앞으로 옮겨 다시 추가해 주세요.');
    } catch (error) {
      if (!isAbortError(error)) latest.current.onError(`파일을 얹지 못했습니다. ${(error as Error).message}`);
    } finally { if (uploadAbort.current === controller) uploadAbort.current = null; setUploading(null); }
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
        if (next?.status === 'completed') latest.current.onNotice('MP4가 준비됐습니다. 위쪽의 MP4 받기를 누르세요.');
        if (next?.status === 'failed') latest.current.onError(next.error || 'MP4를 만들지 못했습니다.');
      }).catch(() => { /* The next poll retries. */ });
    }, 500);
    return () => { stopped = true; clearInterval(timer); };
  }, [render?.id, render?.status]);

  const signature = useMemo(() => data && version ? clipSignature(version.id, resolveClips(items, media, data.versions, version)) : '', [items, media, data, version]);
  const undo = useCallback(() => step(undoStack, redoStack), [step]), redo = useCallback(() => step(redoStack, undoStack), [step]);
  return useMemo<ClipWorkspace>(() => ({
    items, media, selectedId, uploading, render, renderStale: Boolean(render && render.signature !== signature),
    onSelect: setSelectedId, onAddFiles: (files, position, insert = false) => void addFiles(files, position, insert), onCancelUpload: () => uploadAbort.current?.abort(), onAddEffect: addEffect,
    onChange: change, onToggleInsert: toggleInsert, onRemove: remove, onSplit: split, onDuplicate: duplicate,
    history: { undo: history.undo === null ? null : { at: history.undo, run: undo }, redo: history.redo === null ? null : { at: history.redo, run: redo }, changedAt: history.changedAt },
    onRender: () => void startRender(), onCancelRender: cancelRender,
  }), [items, media, selectedId, uploading, render, signature, history, addFiles, addEffect, change, toggleInsert, remove, split, duplicate, undo, redo, startRender, cancelRender]);
}
