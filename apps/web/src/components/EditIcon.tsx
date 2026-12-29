import { Captions, Gauge, Image, ScanLine, Scissors, Volume2, VolumeX } from 'lucide-react';
import type { DraftEdit } from '../../../../packages/core/types';

export function EditIcon({ edit, size = 13 }: { edit: Pick<DraftEdit, 'type' | 'params'>; size?: number }) {
  const Icon = edit.type === 'cut' ? Scissors : edit.type === 'trim' ? ScanLine : edit.type === 'speed' ? Gauge : edit.type === 'audio' ? edit.params.volume === 0 ? VolumeX : Volume2 : edit.type === 'subtitle' || edit.params.kind === 'text' ? Captions : Image;
  return <Icon size={size} aria-hidden="true"/>;
}
