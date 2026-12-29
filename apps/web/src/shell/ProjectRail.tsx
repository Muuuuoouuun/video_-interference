import { Film, Layers, Package, PanelLeftClose, PanelLeftOpen, ShieldCheck, Trash2 } from 'lucide-react';
import type { AppState, Version } from '../../../../packages/core/types';
import { isSameVersion } from '../../../../packages/core/drafts.mjs';
import { versionName } from '../editLabels';
import { time } from '../format';
import type { AppCommands } from './commands';

interface Props { state: AppState; version: Version; versions: Version[]; open: boolean; disabled: boolean; command: AppCommands }

export function ProjectRail({ state: data, version, versions, open: projectPanelOpen, disabled, command }: Props) {
  return <aside className="version-rail" aria-label="프로젝트 패널">
    <div className="rail-collapse-heading"><button type="button" className="rail-collapse-toggle" aria-label={projectPanelOpen ? '프로젝트 패널 접기' : '프로젝트 패널 펼치기'} aria-expanded={projectPanelOpen} aria-controls="project-panel-content" title={projectPanelOpen ? '프로젝트 접기' : '프로젝트 펼치기'} onClick={command.toggleProjectPanel}>{projectPanelOpen ? <PanelLeftClose size={19}/> : <PanelLeftOpen size={19}/>}</button>{projectPanelOpen ? <span>프로젝트</span> : null}</div>
    {!projectPanelOpen ? <nav className="collapsed-project-tools" aria-label="프로젝트 빠른 메뉴"><button type="button" title="버전 기록" aria-label="버전 기록 펼치기" onClick={command.toggleProjectPanel}><Layers size={18}/></button><button type="button" title="첨부 보관함" aria-label="첨부 보관함" onClick={command.openAssets}><Package size={18}/></button><button type="button" title="휴지통" aria-label="피드백 휴지통" onClick={command.openTrash}><Trash2 size={18}/></button></nav> : null}
    <div id="project-panel-content" className="version-rail-content" hidden={!projectPanelOpen}><div className="project-selected"><Film size={18}/><span>{data.project.name}</span></div><div className="rail-heading version-heading"><Layers size={18}/><span>버전 기록</span></div><div className="version-list">{versions.map(v => <button key={v.draftId ?? v.id} className={`version-card ${isSameVersion(v, version) ? 'active' : ''}`} onClick={() => command.openVersion(v)} disabled={disabled}><div><strong>{versionName(v)}</strong><span>{time(v.durationFrames).split('.')[0]}</span></div><img src={v.thumbnailUrl} alt={`${versionName(v)} 미리보기`}/><small>{v.number === 1 ? '원본 보존' : v.live ? `편집 ${v.edits?.length ?? 0}개 · 렌더 없이 재생` : v.appliedOpIds ? `이번 변경 ${v.appliedOpIds.length}개` : `편집 ${v.opIds.length}개`}</small></button>)}</div><button className="rail-link" onClick={command.openAssets}><Package size={17}/>에셋<span>{data.attachments.length || ''}</span></button><button className="rail-link" onClick={command.openTrash}><Trash2 size={17}/>휴지통<span>{data.deletedComments?.length || ''}</span></button><div className="rail-bottom"><ShieldCheck size={15}/><span>로컬 프로젝트</span></div></div></aside>;
}
