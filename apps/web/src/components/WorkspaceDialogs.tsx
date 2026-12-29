import { useLayoutEffect, useRef } from 'react';
import { Keyboard, RotateCcw, Trash2, X } from 'lucide-react';
import type { Comment } from '../../../../packages/core/types';
import { time } from '../format';
import { MOD } from '../platform';
import { listActions, type ActionGroup } from '../actions/registry';
import { GROUP_TITLES, helpRows, type HelpRow } from '../actions/help';
import './WorkspaceDialogs.css';

function useModal(open: boolean) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { if (open && !ref.current?.open) ref.current?.showModal(); else if (!open && ref.current?.open) ref.current.close(); }, [open]);
  return ref;
}

/** Moves of the pointer and keys of one control. Everything else comes from the actions themselves. */
const gestures: Partial<Record<ActionGroup, readonly HelpRow[]>> = {
  view: [[`${MOD} + 휠`, '마우스 위치를 중심으로 확대 / 축소'], ['가운데 버튼 드래그', '확대한 영상 임시 이동']],
  feedback: [['Enter', '작성 중인 피드백·수정·추가 지시 저장'], ['Shift + Enter', '줄바꿈'], ['Esc', '입력창 나가기 · 수정 취소 · 미리보기 닫기']],
  edit: [[`${MOD} + V`, 'AI가 준 편집안을 붙여넣어 시안으로 열기']],
  clip: [['드래그 / 양 끝 드래그', '옮기기 / 자르기 (재생 위치·마커·다른 클립에 붙음)'], ['영상을 장면 줄에 놓기', '장면 사이에 끼워 넣기 (뒤 장면이 밀려남)']],
  draw: [['V / B / E', '선택 / 박스 / 원'], ['L / A / P', '선 / 화살표 / 펜'], ['T', '텍스트 연속 입력'], ['Esc', '선택 도구로 전환 · 진행 중인 그리기 취소'], ['도구 다시 클릭', '색상·굵기·채움 팝업'], ['텍스트 두 번 클릭', '내용 수정'], [`${MOD} + D`, '선택한 그림 복제'], ['← ↑ ↓ →', '선택한 그림 1px 이동 (Shift: 10px)'], ['Delete / Backspace', '선택한 그림 삭제'], [`${MOD} + Z / Shift + ${MOD} + Z`, '그림 되돌리기 / 다시 실행']],
};
const controls: readonly (readonly [string, readonly HelpRow[]])[] = [
  ['시간 눈금 선택 시', [['클릭 / 드래그', '시간 눈금·마커 빈 공간·장면에서 이동'], ['PageUp / PageDown', '이전 / 다음 5초'], ['Esc', '진행 중인 탐색 종료']]],
  ['첨부 이미지 미리보기', [['← / →', '이전 / 다음 이미지'], ['Esc', '이미지 닫기']]],
  ['패널·타임라인 경계 선택 시', [['방향키', '경계 10px 이동 (Shift: 40px)'], ['Home / End', '최소 / 최대 크기'], ['Enter / 더블클릭', '기본 크기 복원'], ['Esc', '진행 중인 조절 취소']]],
];
const ORDER: readonly ActionGroup[] = ['play', 'view', 'feedback', 'edit', 'clip', 'draw', 'app'];
/** Read when the help opens, so it always lists what the keys really do. */
function helpGroups() {
  const actions = listActions();
  return [...ORDER.map(group => [GROUP_TITLES[group], [...helpRows(actions, group), ...gestures[group] ?? []]] as const), ...controls].filter(([, rows]) => rows.length);
}

export function ShortcutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useModal(open);
  return <dialog ref={dialog} className="workspace-dialog shortcuts-dialog" aria-labelledby="shortcuts-title" onCancel={event => { event.preventDefault(); onClose(); }} onClose={onClose} onKeyDown={event => event.stopPropagation()}>{open ? <>
    <header><h2 id="shortcuts-title"><Keyboard size={19}/>단축키</h2><button autoFocus className="quiet" aria-label="단축키 닫기" onClick={onClose}><X size={20}/></button></header>
    <p className="workspace-dialog-intro">한글 입력 상태에서도 같은 자리의 키로 작동합니다. 문자를 입력할 때는 영상·그림 단축키가 작동하지 않습니다. 모든 그리기 도구는 연속 모드입니다. V로 선택 도구에 돌아옵니다. 그림 이동·삭제는 그림 영역을 선택한 뒤 사용하세요.</p>
    <div className="shortcut-groups">{helpGroups().map(([title, rows]) => <section key={title}><h3>{title}</h3><dl>{rows.map(([keys, label]) => <div key={`${keys} ${label}`}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl></section>)}</div>
    <footer><span><kbd>?</kbd> 또는 <kbd>{MOD} + /</kbd>로 열기</span><button className="secondary" onClick={onClose}>닫기</button></footer>
  </> : null}</dialog>;
}

export function FeedbackTrashDialog({ open, comments, busy, onClose, onRestore }: { open: boolean; comments: Comment[]; busy: boolean; onClose: () => void; onRestore: (id: string) => Promise<boolean> }) {
  const dialog = useModal(open);
  return <dialog ref={dialog} className="workspace-dialog trash-dialog" aria-labelledby="trash-title" onCancel={event => { event.preventDefault(); onClose(); }} onClose={onClose} onKeyDown={event => event.stopPropagation()}>{open ? <>
    <header><h2 id="trash-title"><Trash2 size={19}/>피드백 휴지통 <span>{comments.length}</span></h2><button className="quiet" autoFocus aria-label="휴지통 닫기" onClick={onClose}><X size={20}/></button></header>
    <p className="workspace-dialog-intro">삭제한 피드백은 전달 자료에서 제외됩니다. 장면·그림·첨부와 함께 복구할 수 있습니다.</p>
    <div className="trash-items">{comments.length ? [...comments].reverse().map(comment => <article key={comment.id}><div><time>{time(comment.frameIn)}{comment.frameOut - comment.frameIn > 1 ? ` – ${time(comment.frameOut)}` : ''}</time><p>{comment.text || comment.sceneDescription || '그림·첨부 피드백'}</p><small>그림 {comment.drawings.length}개 · 첨부 {new Set([...comment.attachmentIds, ...(comment.voiceAssetId ? [comment.voiceAssetId] : [])]).size}개</small></div><button className="secondary" disabled={busy} onClick={() => void onRestore(comment.id)}><RotateCcw size={14}/>복구</button></article>) : <div className="trash-empty"><Trash2 size={27}/><p>삭제한 피드백이 없습니다.</p></div>}</div>
    <footer><span>복구한 요청은 필요한 경우 다시 해석·승인하세요.</span><button className="secondary" onClick={onClose}>닫기</button></footer>
  </> : null}</dialog>;
}
