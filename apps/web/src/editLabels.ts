import type { DraftEdit, OpType, Version } from '../../../packages/core/types';
import { duration } from './format';

/** Speeds and levels offered as buttons. Any other value can come from a plan or a request and is shown as it is. */
export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4], VOLUMES = [0, 0.25, 0.5, 0.75, 1, 1.5, 2];
export const CAPTION_COLORS = ['#FFFFFF', '#FFE14D', '#7CE38B', '#7CC7FF', '#FF9BB0', '#101014'];
export const CAPTION_SIZES = [{ value: 0.7, label: '작게' }, { value: 1, label: '보통' }, { value: 1.4, label: '크게' }, { value: 1.9, label: '아주 크게' }];
/** How long a caption written without a range stays. */
export const CAPTION_FRAMES = 90;

export const speedLabel = (factor = 1) => `${Number(factor.toFixed(2))}×`;
export const volumeLabel = (volume = 1) => volume === 0 ? '음소거' : `${Math.round(volume * 100)}%`;
const NAMES: Record<OpType, string> = { cut: '삭제', trim: '이 구간만', speed: '속도', audio: '소리', subtitle: '자막', overlay: '그래픽', note: '메모' };
export const editName = (type: OpType) => NAMES[type];

const removed = (edit: DraftEdit) => edit.sourceRanges.reduce((sum, range) => sum + range.frameOut - range.frameIn, 0);
/** What a version is called wherever one is chosen: the original, a draft by its own name, or a rendered result. */
export const versionName = (version: Pick<Version, 'draftId' | 'label' | 'number'>) => version.draftId ? version.label : version.number === 1 ? '원본' : `v${version.number} 편집본`;

/** An edit in a few words, for lists, bars and tooltips. */
export function editSummary(edit: DraftEdit): string {
  const { params } = edit;
  if (edit.type === 'cut') return `${duration(removed(edit))} 삭제`;
  if (edit.type === 'trim') return `${duration(removed(edit))}만 남김`;
  if (edit.type === 'speed') return `속도 ${speedLabel(params.factor)}`;
  if (edit.type === 'audio') return params.volume === 0 ? '음소거' : `소리 ${volumeLabel(params.volume)}`;
  if (edit.type === 'subtitle' || params.kind === 'text') return params.text ?? '자막';
  return params.kind === 'image' ? '넣은 이미지' : params.kind === 'drawing' ? '넣은 그림' : '강조 상자';
}
