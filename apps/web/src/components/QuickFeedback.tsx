import { memo } from 'react';
import { Zap } from 'lucide-react';
import type { FeedbackCategory } from '../../../../packages/core/types';
import { ALT } from '../platform';
import { useQuickShortcut } from './useQuickShortcut';
import './QuickFeedback.css';

export interface FeedbackPreset { category: FeedbackCategory; label: string; text: string }
const PRESETS: FeedbackPreset[] = [
  { category: 'video', label: '컷 단축', text: '이 부분을 더 짧게 잘라 주세요.' },
  { category: 'subtitle', label: '자막 수정', text: '이 부분 자막을 수정해 주세요.' },
  { category: 'audio', label: '소리 줄임', text: '이 부분 소리를 줄여 주세요.' },
  { category: 'effect', label: '효과음', text: '여기에 효과음을 넣어 주세요.' },
];

interface Props {
  disabled: boolean;
  range: boolean;
  onSave: (preset: FeedbackPreset) => void;
}

export const QuickFeedback = memo(function QuickFeedback({ disabled, range, onSave }: Props) {
  useQuickShortcut(disabled, key => {
    const preset = PRESETS[Number(key) - 1];
    if (!preset) return false;
    onSave(preset);
    return true;
  });

  const where = range ? '선택 구간' : '현재 시점';
  return <div className="quick-feedback" role="group" aria-label={`${where}에 피드백 바로 저장`}>
    <span><Zap size={13} aria-hidden="true"/>바로 저장 <kbd>{ALT}</kbd></span>
    {PRESETS.map((preset, index) => <button key={preset.category} type="button" disabled={disabled}
      aria-label={`${preset.label} 피드백 바로 저장`} aria-keyshortcuts={`Alt+${index + 1}`}
      title={`${where}에 저장 (${ALT} + ${index + 1}) · ${preset.text}`}
      onClick={event => { event.currentTarget.blur(); onSave(preset); }}>
      <kbd aria-hidden="true">{index + 1}</kbd>{preset.label}
    </button>)}
  </div>;
});
