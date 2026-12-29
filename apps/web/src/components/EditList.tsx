import { memo, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Check, RotateCcw, Trash2 } from 'lucide-react';
import type { DraftEdit } from '../../../../packages/core/types';
import { editName, editSummary } from '../editLabels';
import { time } from '../format';
import type { DraftWorkspace } from '../useDrafts';
import { EditIcon } from './EditIcon';
import './EditList.css';

interface Props {
  heading: ReactNode;
  headerActions?: ReactNode;
  drafts: DraftWorkspace;
  disabled: boolean;
  /** Number shown on the feedback an edit came from. */
  feedbackNumber: (commentId: string) => number | null;
  onOpen: (edit: DraftEdit) => void;
  onOpenFeedback: (commentId: string) => void;
}
const removes = (edit: DraftEdit) => edit.type === 'cut' || edit.type === 'trim';
function where(edit: DraftEdit) {
  if (removes(edit)) return time(edit.at);
  return edit.ranges.length ? `${time(edit.ranges[0].frameIn)}–${time(edit.ranges.at(-1)!.frameOut)}` : '보이지 않음';
}

/** Every edit of the draft in the order it plays, with the reason it was made. Each one can be taken back by itself. */
export const EditList = memo(function EditList({ heading, headerActions, drafts, disabled, feedbackNumber, onOpen, onOpenFeedback }: Props) {
  const { draft, edits, selected } = drafts, proposal = draft?.proposal && !draft.proposal.acceptedAt ? draft.proposal : null, locked = disabled || Boolean(drafts.blocked);
  const sorted = useMemo(() => [...edits].sort((left, right) => left.at - right.at), [edits]);
  return <section className="request-panel edit-list" aria-label="편집 목록">
    <div className="rq-list-toolbar"><div className="panel-heading rq-panel-heading"><div className="rq-heading-title">{heading}</div>{headerActions ? <div className="rq-header-actions">{headerActions}</div> : null}</div></div>
    {proposal && draft ? <div className="edit-proposal" role="group" aria-label="편집안 검토">
      <strong>{proposal.title}</strong>
      <p>재생해 보고 필요 없는 편집은 빼세요. 쓰기로 하면 MP4로 만들 수 있습니다.</p>
      <div><button type="button" className="secondary" disabled={locked} onClick={() => void drafts.onPatch(draft.id, { deleted: true })}>버리기</button><button type="button" className="primary" disabled={locked} onClick={() => void drafts.onPatch(draft.id, { accepted: true })}><Check size={15}/>이대로 쓰기</button></div>
    </div> : null}
    <ol className="edit-rows">{sorted.map(edit => {
      const number = edit.commentId ? feedbackNumber(edit.commentId) : null, active = edit.key === selected?.key;
      return <li key={edit.key} data-selected={active}>
        <button type="button" className="edit-row" aria-pressed={active} onClick={() => onOpen(edit)}>
          <span className="edit-row-icon" data-kind={edit.type}><EditIcon edit={edit} size={13}/></span>
          <span className="edit-row-text"><strong>{editSummary(edit)}</strong><small>{where(edit)}{edit.type === 'subtitle' ? ` · ${editName(edit.type)}` : ''}</small>{edit.why ? <em>{edit.why}</em> : null}</span>
        </button>
        {number ? <button type="button" className="edit-row-feedback" title={`피드백 ${number}에서 나온 편집`} aria-label={`피드백 ${number} 보기`} onClick={() => onOpenFeedback(edit.commentId!)}>{number}</button> : null}
        <button type="button" className="edit-row-remove" disabled={locked} aria-label={`${editSummary(edit)} ${removes(edit) ? '되살리기' : '지우기'}`} title={removes(edit) ? '삭제한 장면 되살리기' : '이 편집 지우기'} onClick={() => void drafts.onEdit({ remove: [edit.id] }, { keepRange: true })}>{removes(edit) ? <RotateCcw size={14}/> : <Trash2 size={14}/>}</button>
      </li>;
    })}</ol>
    {sorted.length ? null : <p className="edit-empty">아직 편집이 없습니다. 재생 위치에서 <kbd>Q</kbd>·<kbd>W</kbd>로 앞뒤를 자르거나, <kbd>I</kbd>·<kbd>O</kbd>로 구간을 잡아 <kbd>Delete</kbd>로 지워 보세요.</p>}
  </section>;
});
