import { useRef } from 'react';
import { AudioLines, ChevronDown, Clapperboard, FolderOpen, Image as ImageIcon, ListChecks, LoaderCircle, MoreHorizontal, Package, Sparkles } from 'lucide-react';
import type { AppState, Version } from '../../../../packages/core/types';
import { DraftTabs } from '../components/DraftTabs';
import { VideoExport } from '../components/VideoExport';
import { HeaderMenu } from '../ui/HeaderMenu';
import type { DraftWorkspace } from '../useDrafts';
import type { ClipWorkspace } from '../useTimelineClips';
import type { AppCommands } from './commands';

interface Props {
  state: AppState; version: Version; drafts: DraftWorkspace; clips: ClipWorkspace; command: AppCommands;
  /** A save is running or a video is loading; `working` also while something is being recorded or drawn. */
  busy: boolean; working: boolean; loadingFile: boolean;
  /** Feedback or graphics that are not saved yet. */
  unsaved: boolean;
  /** The draft on screen is an AI's proposal that nobody accepted yet. */
  proposing: boolean;
  /** Requests are interpreted and approved here, and this many are. */
  editingMode: boolean; approvedCount: number;
}

export function AppHeader({ state: data, version, drafts, clips, command, busy, working, loadingFile, unsaved, proposing, editingMode, approvedCount }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  return <header className="app-header">
    <div className="brand-block"><span className="wordmark">INTERFERENCE</span></div>
    <div className="header-title"><span className="project-name" title={`${data.project.name} · ${data.asset.width} × ${data.asset.height} · 30 fps`}>{data.project.name}</span><DraftTabs drafts={drafts} version={version} disabled={busy} onOpen={command.openVersion}/><button type="button" className="plan-trigger" onClick={command.openPlan} title="AI에게 피드백을 글로 보내고, 받은 답을 시안으로 엽니다. 답을 복사한 뒤 화면에 바로 붙여넣어도 됩니다."><Sparkles size={14}/>AI 편집안</button></div>
    <div className="header-actions">
      <HeaderMenu label="AI 생성" ariaLabel="AI 생성 메뉴" trailing={<ChevronDown size={14}/>}>
        <button className="quiet" onClick={() => command.generate('image')} title="Vertex AI로 이미지를 생성합니다. 실행할 때만 모델을 호출합니다."><ImageIcon size={15}/>이미지 생성</button>
        <button className="quiet" onClick={() => command.generate('audio')} title="Vertex AI로 음성을 생성합니다. 실행할 때만 모델을 호출합니다."><AudioLines size={15}/>음성 생성</button>
        <button className="quiet" onClick={() => command.generate('video')} title="Vertex AI로 영상을 생성합니다. 실행할 때만 모델을 호출합니다."><Clapperboard size={15}/>영상 생성</button>
      </HeaderMenu>
      <input type="file" accept="video/*" hidden ref={fileRef} onChange={e => { const file = e.target.files?.[0]; if (file) command.importFile(file); e.target.value = ''; }}/>
      <HeaderMenu label="더 보기" ariaLabel="추가 작업 옵션" icon={<MoreHorizontal size={18}/>}><button className="quiet" aria-pressed={editingMode} disabled={working} onClick={command.toggleEditingMode} title="피드백 문장을 편집 명령으로 해석하고 승인하는 기능을 표시합니다.">{editingMode ? '요청 해석·승인 닫기' : '요청 해석·승인'}</button><button className="quiet" disabled={working || unsaved} onClick={command.exportPremiere} title="영상 없이 댓글·시간·투명 마크업을 Premiere로 전달">Premiere 연동</button></HeaderMenu>
      <button className="secondary" onClick={() => fileRef.current?.click()} disabled={working || unsaved}>{loadingFile ? <LoaderCircle size={16} className="spinning"/> : <FolderOpen size={16}/>}영상 열기</button>
      {editingMode && approvedCount ? <button className="secondary" disabled={working || Boolean(drafts.blocked)} onClick={command.applyApproved} title={drafts.blocked || '승인한 요청을 시안에 바로 적용합니다. 렌더 없이 재생됩니다.'}><ListChecks size={16}/>승인한 요청 적용<span className="button-count">{approvedCount}</span></button> : null}
      <VideoExport version={version} clips={clips} disabled={working} blocked={proposing ? '편집안을 ‘이대로 쓰기’로 정하면 MP4로 만들 수 있습니다.' : undefined}/>
      <button className="primary" disabled={!data.comments.length || working || unsaved} onClick={command.exportFeedback} title={unsaved ? '작성 중인 피드백을 먼저 저장하세요.' : '저장한 피드백 전체를 타임코드·스틸·그림과 묶습니다. 영상 파일은 포함하지 않습니다.'}><Package size={16}/>피드백 내보내기</button>
    </div>
  </header>;
}
