import { useRef, useState } from 'react';
import type { CaptionLook, DraftEdit, Region, SourceRange } from '../../../../packages/core/types';
import { CAPTION_LOOKS, CAPTION_REGION, CAPTION_SIZE_MAX, CAPTION_SIZE_MIN } from '../../../../packages/core/caption.mjs';
import type { DraftWorkspace } from '../useDrafts';

export interface CaptionValues { text: string; size: number; look: CaptionLook; color: string; region: Region }
export interface OpenCaption extends CaptionValues {
  /** The saved edit; null while a new caption is being written. */
  id: string | null;
  ranges: SourceRange[];
  /** Something on screen is not saved yet. */
  changed: boolean;
}
export interface CaptionEditor {
  /** The caption being written or changed, with everything typed so far. */
  open: OpenCaption | null;
  onWrite: (span: SourceRange, commentId?: string) => void;
  /** Shows a value on the video without saving it. */
  onInput: (values: Partial<CaptionValues>) => void;
  /** Saves what is on screen. A new caption without text is dropped, a saved one is removed. */
  onSave: (values?: Partial<CaptionValues>) => void;
  /** Drops what was typed since the last save and closes. */
  onClose: () => void;
}

const STYLE_KEY = 'interference.caption-style.v1', FIELDS = ['text', 'size', 'look', 'color', 'region'] as const;
type Style = Omit<CaptionValues, 'text'>;
const PLAIN: Style = { size: 1, look: 'box', color: '#FFFFFF', region: CAPTION_REGION };
const isRegion = (value: Partial<Region> | undefined): value is Region => Boolean(value && [value.x, value.y, value.w, value.h].every(item => typeof item === 'number' && item >= 0 && item <= 1) && value.w && value.h && value.x! + value.w <= 1.001 && value.y! + value.h <= 1.001);
/** The next caption looks like the last one, so a style is chosen once. */
function readStyle(): Style {
  try {
    const { size, look, color, region } = JSON.parse(window.localStorage.getItem(STYLE_KEY) ?? '{}') as Partial<Style>;
    return { size: typeof size === 'number' && size >= CAPTION_SIZE_MIN && size <= CAPTION_SIZE_MAX ? size : PLAIN.size, look: look && CAPTION_LOOKS.includes(look) ? look : PLAIN.look, color: color && /^#[a-f\d]{6}$/i.test(color) ? color : PLAIN.color, region: isRegion(region) ? region : PLAIN.region };
  } catch { return PLAIN; }
}
function saveStyle({ size, look, color, region }: CaptionValues) {
  try { window.localStorage.setItem(STYLE_KEY, JSON.stringify({ size, look, color, region })); } catch { /* Captions work without a remembered style. */ }
}
const valuesOf = ({ params, region }: DraftEdit): CaptionValues => ({ text: params.text ?? '', size: params.size ?? PLAIN.size, look: params.look ?? PLAIN.look, color: params.color ?? PLAIN.color, region: region ?? CAPTION_REGION });
const same = (left: CaptionValues, right: CaptionValues) => FIELDS.every(key => JSON.stringify(left[key]) === JSON.stringify(right[key]));

interface Typed { key: string | null; values: Partial<CaptionValues>; span?: SourceRange; commentId?: string }

/** One caption at a time: the chosen one, or a new one that is saved with its first text. */
export function useCaptionEditor(drafts: DraftWorkspace | undefined): CaptionEditor {
  const [typed, setTyped] = useState<Typed | null>(null);
  const saved = drafts?.selected?.type === 'subtitle' ? drafts.selected : null, isNew = typed?.key === null;
  const mine = isNew || typed?.key === saved?.key ? typed : null;
  const before = saved && !isNew ? valuesOf(saved) : null;
  const open: OpenCaption | null = isNew ? { text: '', ...PLAIN, ...typed.values, id: null, ranges: [typed.span!], changed: true }
    : before && saved ? { ...before, ...mine?.values, id: saved.id, ranges: saved.ranges, changed: Boolean(mine && !same(before, { ...before, ...mine.values })) } : null;

  const key = isNew ? null : saved?.key ?? null;
  const input = (values: Partial<CaptionValues>) => { if (open) setTyped(current => current && current.key === key ? { ...current, values: { ...current.values, ...values } } : { key, values }); };
  const save = (values: Partial<CaptionValues> = {}) => {
    if (!open || !drafts) return;
    const next = { ...open, ...values }, text = next.text.trim(), style = { size: next.size, look: next.look, color: next.color, region: next.region };
    // Stays on screen until the draft shows it, so nothing blinks.
    const settle = (request: Promise<boolean>, kept: Typed) => { setTyped(kept); void request.then(done => { if (done) setTyped(current => current === kept ? null : current); }); };
    if (open.id === null) {
      if (!text) { setTyped(null); return; }
      saveStyle(next);
      settle(drafts.onEdit({ add: [{ type: 'subtitle', ranges: open.ranges, text, ...style, ...(typed?.commentId ? { commentId: typed.commentId } : {}) }] }, { keepRange: true }), { ...typed!, values: { ...typed!.values, ...values } });
      return;
    }
    if (!text) { setTyped(null); void drafts.onEdit({ remove: [open.id] }, { keepRange: true }); return; }
    if (same(before!, { ...next, text })) { setTyped(null); return; }
    saveStyle(next);
    settle(drafts.onEdit({ change: [{ id: open.id, text, ...style }] }, { keepRange: true }), { key, values: { ...mine?.values, ...values } });
  };
  const latest = useRef({ input, save });
  latest.current = { input, save };
  const [handlers] = useState(() => ({
    onInput: (values: Partial<CaptionValues>) => latest.current.input(values),
    onSave: (values?: Partial<CaptionValues>) => latest.current.save(values),
  }));
  return {
    open, ...handlers,
    onWrite: (span, commentId) => { drafts?.onSelect(null); setTyped({ key: null, values: readStyle(), span, commentId }); },
    onClose: () => { setTyped(null); drafts?.onSelect(null); },
  };
}
