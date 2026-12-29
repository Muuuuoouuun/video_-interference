import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Asset, DraftEdit, EditChange, EditInput, SourceRange, Version } from '../../../../packages/core/types';
import { mapToSource, timelineJoints, type TimelineJoint } from '../../../../packages/core/live-version.mjs';
import { editBars, jointEdit, layoutEditLanes, restoreJoint, stretchBeside, trimJoint, type JointEdge } from '../../../../packages/core/edit-timeline.mjs';
import { shortcutKey } from '../../../../packages/core/shortcut-key.mjs';
import { CAPTION_FRAMES } from '../editLabels';
import type { DraftWorkspace } from '../useDrafts';
import { useVideoScan } from '../useVideoScan';
import { useCaptionEditor, type CaptionEditor } from './useCaptionEditor';
import { usePauses, type PauseTool } from './usePauses';

export interface EditUndo { onUndo?: () => void; onRedo?: () => void }
export interface QuickEdit extends EditUndo {
  disabled: boolean;
  /** Why the tools are off, in the words to show. */
  blocked: string;
  /** The chosen stretch; null while the tools work from the playhead or on the whole video. */
  range: SourceRange | null;
  /** What the quick cuts would take out at the playhead. */
  before: SourceRange | null;
  after: SourceRange | null;
  /** Speed and level in effect where a change would go; null when they differ along it. */
  speed: number | null;
  volume: number | null;
  selected: DraftEdit | null;
  /** The one place that was pressed of an edit that takes out several. */
  place: TimelineJoint | null;
  caption: CaptionEditor;
  /** Loudness of the original per frame; null without sound, undefined until it is known. */
  levels: number[] | null | undefined;
  pauses: PauseTool;
  /** Goes up when the caption's text should take the keyboard. */
  captionFocus: number;
  lanes: ReturnType<typeof layoutEditLanes>;
  joints: { joint: TimelineJoint; edit?: DraftEdit }[];
  /** Version frames where the timeline is parted: joints and inserted videos. */
  parts: number[];
  onCut: () => void;
  onKeep: () => void;
  onCutBefore: () => void;
  onCutAfter: () => void;
  onCaption: () => void;
  onEditCaption: () => void;
  onSpeed: (factor: number) => void;
  onVolume: (volume: number) => void;
  onSelect: (key: string | null, joint?: TimelineJoint) => void;
  onChange: (edit: DraftEdit, values: Omit<EditChange, 'id'>) => void;
  onRemove: (edit: DraftEdit) => void;
  /** Brings back what is missing at one joint and leaves the rest of the edit. */
  onRestore: (edit: DraftEdit, joint: TimelineJoint) => void;
  onMove: (edit: DraftEdit, span: SourceRange) => void;
  /** Answers whether it was applied. */
  onTrim: (edit: DraftEdit, joint: TimelineJoint, edge: JointEdge, frames: number) => Promise<boolean>;
}

interface Options {
  drafts: DraftWorkspace | undefined;
  history: EditUndo | undefined;
  version: Version;
  asset: Asset;
  frame: number;
  range: SourceRange | null;
  /** The range belongs to a saved comment. Its edits remember that, and Delete stays with the comment. */
  commentId: string | null;
  /** Version frames where videos were inserted. */
  inserts: number[];
  locked: boolean;
  /** Whether the timeline shows the sound, so it is worth measuring. */
  showsSound: boolean;
  /** Pauses and answers with the exact frame on screen. */
  readFrame: () => number;
}

const NO_EDITS: DraftEdit[] = [];
/** The shortest stretch of a caption started right before the end. */
const CAPTION_ROOM = 30;

/** Everything the timeline needs for quick edits. Each one is applied at once, plays at once and can be undone. */
export function useQuickEdit({ drafts, history, version, asset, frame, range, commentId, inserts, locked, showsSound, readFrame }: Options): QuickEdit {
  const caption = useCaptionEditor(drafts), [captionFocus, setCaptionFocus] = useState(0), { durationFrames, timelineMap } = version;
  const edits = drafts?.edits ?? NO_EDITS, disabled = !drafts || locked || Boolean(drafts.blocked), insertKey = inserts.join();
  const joints = useMemo(() => timelineJoints(timelineMap, asset.durationFrames).map(joint => ({ joint, edit: jointEdit(joint, edits) })), [timelineMap, asset.durationFrames, edits]);
  const parts = useMemo(() => [...joints.map(item => item.joint.at), ...inserts], [joints, insertKey]);
  const lanes = useMemo(() => layoutEditLanes(editBars(edits)), [edits]);
  const inScope = useMemo(() => timelineMap.filter(segment => !range || segment.outputIn < range.frameOut && segment.outputOut > range.frameIn), [timelineMap, range?.frameIn, range?.frameOut]);
  const shared = (key: 'speed' | 'volume') => inScope.every(segment => segment[key] === inScope[0]?.[key]) ? inScope[0]?.[key] ?? null : null;

  const [placeAt, setPlaceAt] = useState<number | null>(null), place = joints.find(item => item.joint.sourceIn === placeAt && item.edit && item.edit.key === drafts?.selected?.key)?.joint ?? null;
  const measured = useVideoScan(asset, showsSound), levels = asset.hasAudio ? measured.scan?.levels : null;

  const add = (edit: EditInput, frame?: number, keepRange = false) => { void drafts?.onEdit({ add: [{ ...edit, ...(commentId ? { commentId } : {}) }] }, { frame, keepRange }); };
  const beside = (side: 'before' | 'after') => stretchBeside(readFrame(), parts, durationFrames, side);
  const scope = () => range ?? { frameIn: 0, frameOut: durationFrames };
  const actions = {
    onCut: () => { if (range) { readFrame(); add({ type: 'cut', ranges: [range] }, range.frameIn); } },
    onKeep: () => { if (range) { readFrame(); add({ type: 'trim', ranges: [range] }); } },
    onCutBefore: () => { const span = beside('before'); if (span) add({ type: 'cut', ranges: [span] }, span.frameIn); },
    onCutAfter: () => { const span = beside('after'); if (span) add({ type: 'cut', ranges: [span] }, span.frameIn); },
    onCaption: () => {
      pauses.onClose();
      const at = Math.min(readFrame(), Math.max(0, durationFrames - CAPTION_ROOM));
      caption.onWrite(range ?? { frameIn: at, frameOut: Math.min(durationFrames, at + CAPTION_FRAMES) }, commentId ?? undefined); setCaptionFocus(token => token + 1);
    },
    onEditCaption: () => setCaptionFocus(token => token + 1),
    onSpeed: (factor: number) => { readFrame(); add({ type: 'speed', ranges: [scope()], factor }, undefined, true); },
    onVolume: (volume: number) => { readFrame(); add({ type: 'audio', ranges: [scope()], volume }, undefined, true); },
    onSelect: (key: string | null, joint?: TimelineJoint) => { if (key) pauses.onClose(); setPlaceAt(joint?.sourceIn ?? null); drafts?.onSelect(key); },
    onChange: (edit: DraftEdit, values: Omit<EditChange, 'id'>) => { readFrame(); void drafts?.onEdit({ change: [{ id: edit.id, ...values }] }, { keepRange: true }); },
    onRemove: (edit: DraftEdit) => { readFrame(); drafts?.onSelect(null); void drafts?.onEdit({ remove: [edit.id] }, { keepRange: true }); },
    onRestore: (edit: DraftEdit, joint: TimelineJoint) => {
      const sourceRanges = restoreJoint(joint, edit, asset.durationFrames);
      setPlaceAt(null);
      void drafts?.onEdit(sourceRanges.length ? { change: [{ id: edit.id, sourceRanges }] } : { remove: [edit.id] }, { frame: joint.at, keepRange: true });
    },
    onMove: (edit: DraftEdit, span: SourceRange) => {
      const ranges = mapToSource(timelineMap, span.frameIn, span.frameOut), shown = edit.ranges[0], length = edit.sourceRanges.reduce((sum, item) => sum + item.frameOut - item.frameIn, 0);
      // A moved speed change keeps the length of the original it covers, not the length it had while it was fast.
      const moved = edit.type === 'speed' && ranges.length && shown && span.frameOut - span.frameIn === shown.frameOut - shown.frameIn;
      void drafts?.onEdit({ change: [{ id: edit.id, sourceRanges: moved ? [{ frameIn: ranges[0].frameIn, frameOut: Math.min(asset.durationFrames, ranges[0].frameIn + length) }] : ranges }] }, { keepRange: true });
    },
    onTrim: async (edit: DraftEdit, joint: TimelineJoint, edge: JointEdge, frames: number) => {
      const sourceRanges = trimJoint(joint, edit, edge, frames, version);
      if (!sourceRanges || !drafts) return false;
      // Afterwards the picture at the moved side is on screen: the last of the scene in front, or the first of the one behind.
      return drafts.onEdit(sourceRanges.length ? { change: [{ id: edit.id, sourceRanges }] } : { remove: [edit.id] }, { frame: Math.max(0, edge === 'start' ? joint.at + frames - 1 : joint.at), keepRange: true });
    },
  };
  const latest = useRef(actions);
  latest.current = actions;
  // One identity for the bars and marks on the timeline, which are drawn again only when their own values change.
  const [stable] = useState(() => Object.fromEntries((Object.keys(actions) as (keyof typeof actions)[]).map(name => [name, (...values: never[]) => (latest.current[name] as (...args: never[]) => unknown)(...values)])) as unknown as typeof actions);

  const pauses = usePauses({ timelineMap, levels, error: measured.error, onRetry: measured.onRetry, range, onApply: ranges => { readFrame(); add({ type: 'cut', ranges, why: '무음' }, range?.frameIn); } });
  useEffect(() => { if (disabled) pauses.onClose(); }, [disabled]);

  const quick: QuickEdit = {
    disabled, blocked: drafts?.blocked ?? '', range, caption, captionFocus, lanes, joints, parts,
    before: stretchBeside(frame, parts, durationFrames, 'before'), after: stretchBeside(frame, parts, durationFrames, 'after'),
    speed: shared('speed'), volume: shared('volume'), selected: drafts?.selected ?? null, place, levels, pauses, ...stable, onUndo: history?.onUndo, onRedo: history?.onRedo,
  };
  useShortcuts(quick, Boolean(commentId));
  return quick;
}

/** Drawing tools and a selected clip listen first and stop their own keys. */
function useShortcuts(quick: QuickEdit, ofComment: boolean) {
  const latest = useRef({ quick, ofComment });
  latest.current = { quick, ofComment };
  const handle = useCallback((event: KeyboardEvent) => {
    const { quick, ofComment } = latest.current, target = event.target as HTMLElement | null;
    if (event.defaultPrevented || target?.closest?.('input, textarea, select, audio, video, [contenteditable], dialog, [role="dialog"]')) return;
    const key = shortcutKey(event), modifier = event.metaKey || event.ctrlKey, { selected, range, disabled } = quick;
    let action: (() => void) | undefined;
    if (modifier && !event.altKey) action = key === 'z' ? event.shiftKey ? quick.onRedo : quick.onUndo : key === 'y' && !event.shiftKey ? quick.onRedo : undefined;
    else if (modifier || event.altKey || event.shiftKey || event.repeat) return;
    else if (key === 'escape') action = quick.pauses.open ? quick.pauses.onClose : selected || quick.caption.open ? quick.caption.onClose : undefined;
    else if (disabled) return;
    else if (key === 'q') action = quick.onCutBefore;
    else if (key === 'w') action = quick.onCutAfter;
    else if (key === 't') action = quick.onCaption;
    else if (key === 'enter' && quick.pauses.open && !target?.closest?.('button')) action = quick.pauses.onCut;
    else if (key === 'delete' || key === 'backspace') action = selected ? () => quick.place && selected.sourceRanges.length > 1 ? quick.onRestore(selected, quick.place) : quick.onRemove(selected) : range && !ofComment ? quick.onCut : undefined;
    if (!action) return;
    event.preventDefault(); action();
  }, []);
  useEffect(() => { window.addEventListener('keydown', handle); return () => window.removeEventListener('keydown', handle); }, [handle]);
}
