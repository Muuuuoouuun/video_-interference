import { useEffect, useRef, useState } from 'react';
import { Ellipsis, PencilLine, Plus, Trash2 } from 'lucide-react';
import type { Version } from '../../../../packages/core/types';
import { isSameVersion } from '../../../../packages/core/drafts.mjs';
import { useActions } from '../actions/registry';
import { versionName } from '../editLabels';
import { time } from '../format';
import { HeaderMenu } from '../ui/HeaderMenu';
import type { DraftWorkspace } from '../useDrafts';
import './DraftTabs.css';

interface Props {
  drafts: DraftWorkspace;
  version: Version;
  disabled: boolean;
  onOpen: (version: Version) => void;
}

const TAB_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** The original and every take side by side. Switching renders nothing and stays at the same scene, so takes compare quickly. */
export function DraftTabs({ drafts, version, disabled, onOpen }: Props) {
  const { list, draft } = drafts, tabs = useRef<HTMLDivElement>(null), [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => { tabs.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [version.draftId ?? version.id, list.length]);
  useActions('app', TAB_KEYS.map((key, index) => ({ id: `draft.show${key}`, group: 'edit', label: list[index] ? `${versionName(list[index])} 보기` : `${key}번째 시안 보기`, row: '시안 탭 바꾸기 (같은 장면에서 이어 보기)', keys: [key], when: () => !disabled && Boolean(list[index]), run: () => onOpen(list[index]) })));
  const rename = (id: string, label: string) => {
    setRenaming(null);
    if (label.trim() && label.trim() !== drafts.drafts.find(item => item.id === id)?.label) void drafts.onPatch(id, { label: label.trim() });
  };
  return <nav className="draft-tabs" aria-label="원본과 시안">
    <div className="draft-tab-list" ref={tabs}>{list.map((item, index) => {
      const active = isSameVersion(item, version), source = drafts.drafts.find(candidate => candidate.id === item.draftId), name = versionName(item);
      if (item.draftId && renaming === item.draftId) return <input key={item.draftId} className="draft-tab-name" aria-label="시안 이름" maxLength={40} defaultValue={name} autoFocus onFocus={event => event.currentTarget.select()}
        onBlur={event => rename(item.draftId!, event.currentTarget.value)}
        onKeyDown={event => { if (event.nativeEvent.isComposing) return; if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = ''; event.currentTarget.blur(); } }}/>;
      return <button key={item.draftId ?? item.id} type="button" className="draft-tab" aria-current={active} disabled={disabled && !active} onClick={() => onOpen(item)} onDoubleClick={() => { if (source && !drafts.blocked) setRenaming(source.id); }}
        title={`${name} · ${time(item.durationFrames)}${source ? ` · 편집 ${item.edits?.length ?? 0}개 · 렌더 없이 재생` : ''}${index < 9 ? ` (${index + 1})` : ''}`}><span>{name}</span>{source?.proposal && !source.proposal.acceptedAt ? <small>제안</small> : null}</button>;
    })}</div>
    <button type="button" className="draft-tab-new" disabled={disabled || Boolean(drafts.blocked)} aria-label="새 시안" title={drafts.blocked || '지금 화면을 복사해 새 시안을 시작합니다. 지금 버전은 그대로 남습니다.'} onClick={() => void drafts.onNew()}><Plus size={15}/></button>
    {draft ? <HeaderMenu label="" ariaLabel={`‘${draft.label}’ 시안 메뉴`} icon={<Ellipsis size={16}/>}>
      <button className="quiet" disabled={Boolean(drafts.blocked)} onClick={() => setRenaming(draft.id)}><PencilLine size={14}/>이름 바꾸기</button>
      <button className="quiet" disabled={Boolean(drafts.blocked)} onClick={() => void drafts.onPatch(draft.id, { deleted: true })}><Trash2 size={14}/>시안 지우기</button>
    </HeaderMenu> : null}
  </nav>;
}
