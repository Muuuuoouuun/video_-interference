import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Copy, LoaderCircle, Sparkles, X } from 'lucide-react';
import type { AppState, Version } from '../../../../packages/core/types';
import { planBase, planProblems, readEditPlan } from '../../../../packages/core/edit-plan.mjs';
import { planBrief } from '../../../../packages/core/plan-brief.mjs';
import { api } from '../api';
import { editName, versionName } from '../editLabels';
import { time } from '../format';
import { useVideoScan } from '../useVideoScan';
import './WorkspaceDialogs.css';
import './PlanDialog.css';

interface Props {
  open: boolean;
  state: AppState;
  version: Version;
  /** An answer that was pasted into the app. It is read as soon as the dialog opens. */
  pasted: string;
  /** Why no draft can be opened right now, in the words to show. */
  blocked: string;
  onClose: () => void;
  onOpenPlan: (answer: string, versionId: string) => Promise<boolean>;
}
const SHOWN_PROBLEMS = 5;
type Copied = 'brief' | 'problems' | 'failed' | null;

/** What a plan holds in a few words: "삭제 3 · 자막 2". */
function contents(edits: { type: string }[]) {
  const counts = new Map<string, number>();
  for (const edit of edits) counts.set(edit.type, (counts.get(edit.type) ?? 0) + 1);
  return [...counts].map(([type, count]) => `${editName(type as Parameters<typeof editName>[0])} ${count}`).join(' · ');
}

/**
 * The way in for any AI: copy the project as text, paste the whole answer, look at the draft. Nothing is sent from
 * here unless a model is connected and its button is pressed.
 */
export function PlanDialog({ open, state, version, pasted, blocked, onClose, onOpenPlan }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), answerRef = useRef<HTMLTextAreaElement>(null), briefRef = useRef<HTMLTextAreaElement>(null);
  const [wish, setWish] = useState(''), [voice, setVoice] = useState(false), [answer, setAnswer] = useState('');
  const [copied, setCopied] = useState<Copied>(null), [busy, setBusy] = useState<'open' | 'ask' | null>(null), [failure, setFailure] = useState('');
  const { scan } = useVideoScan(state.asset, open);
  const brief = useMemo(() => open ? planBrief(state, version, { wish, voice, scan }) : null, [open, state, version, wish, voice, scan]);
  const read = useMemo(() => {
    if (!open || !answer.trim()) return null;
    // An answer names the version it was written for, so edits made in the meantime do not shift it.
    const base = planBase(answer), target = base ? state.versions.find(item => item.id === base && item.status === 'ready') : version;
    if (!target) return { plan: null, target: version, errors: [{ at: 'base', message: '이 프로젝트에 없는 버전을 보고 쓴 편집안입니다. 위의 글을 다시 복사해 보내 주세요.' }] };
    return { ...readEditPlan(answer, { durationFrames: target.durationFrames, feedbackIds: state.comments.map(comment => comment.id) }), target };
  }, [open, answer, state.versions, state.comments, version]);
  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  useEffect(() => { if (open) { setCopied(null); setFailure(''); if (pasted) { setAnswer(pasted); answerRef.current?.focus(); } } }, [open, pasted]);

  async function copy(text: string, what: 'brief' | 'problems') {
    try { await navigator.clipboard.writeText(text); setCopied(what); if (what === 'brief') answerRef.current?.focus(); }
    catch { setCopied('failed'); requestAnimationFrame(() => { briefRef.current?.focus(); briefRef.current?.select(); }); }
  }
  async function openPlan() {
    if (!read?.plan || busy || blocked) return;
    setBusy('open'); setFailure('');
    if (await onOpenPlan(answer, read.target.id)) { setAnswer(''); setWish(''); }
    setBusy(null);
  }
  async function ask() {
    if (busy) return;
    setBusy('ask'); setFailure('');
    try { setAnswer((await api<{ answer: string }>('/api/edit-plans/ask', 'POST', { versionId: version.id, wish, voice, scan: Boolean(scan) })).answer); }
    catch (error) { setFailure((error as Error).message); }
    finally { setBusy(null); }
  }
  const model = state.capabilities.planModel, problems = read?.errors ?? [];
  return <dialog ref={dialog} className="workspace-dialog plan-dialog" aria-labelledby="plan-dialog-title" onCancel={event => { event.preventDefault(); if (busy !== 'open') onClose(); }} onClose={onClose} onKeyDown={event => event.stopPropagation()}>
    <header><h2 id="plan-dialog-title"><Sparkles size={18}/>AI 편집안</h2><button type="button" className="quiet" aria-label="AI 편집안 닫기" onClick={onClose}><X size={20}/></button></header>
    <p className="workspace-dialog-intro">AI의 답을 붙여넣으면 렌더 없이 재생되는 시안으로 열립니다. 원본과 다른 시안은 그대로 남습니다.</p>
    <section className="plan-step">
      <h3><span>1</span>AI에게 보낼 글</h3>
      <textarea className="plan-wish" rows={2} maxLength={1000} value={wish} aria-label="원하는 편집" placeholder="원하는 편집 (선택) · 예: 30초 안으로 줄이고, 첫 장면에 제목을 넣어 줘" onChange={event => { setWish(event.target.value); setCopied(null); }}/>
      <div className="plan-actions">
        <button type="button" className={model ? 'secondary' : 'primary'} disabled={!brief} onClick={() => void copy(brief!.text, 'brief')}>{copied === 'brief' ? <Check size={15}/> : <Copy size={15}/>}{copied === 'brief' ? '복사했습니다' : '글 복사'}</button>
        {model ? <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void ask()} title="위의 글만 보냅니다. 영상과 이미지는 보내지 않습니다.">{busy === 'ask' ? <LoaderCircle size={15} className="spinning"/> : <Sparkles size={15}/>}{model}에 바로 요청</button> : null}
        <span className="plan-scope">{versionName(version)} {time(version.durationFrames)} · {[`피드백 ${brief?.feedback ?? 0}개`, brief?.pauses ? `말이 멈춘 곳 ${brief.pauses}곳` : '', brief?.changes ? `장면 바뀜 ${brief.changes}곳` : ''].filter(Boolean).join(', ')}의 글과 시간만 담깁니다. 영상·이미지는 없습니다.</span>
      </div>
      {brief?.voices ? <label className="plan-voice"><input type="checkbox" checked={voice} onChange={event => { setVoice(event.target.checked); setCopied(null); }}/>음성 메모 {brief.voices}개의 자동 받아쓰기도 함께 보내기</label> : null}
      {copied === 'brief' ? <p className="plan-hint" role="status">ChatGPT·Claude·Gemini 대화창에 붙여넣고, 받은 답을 아래에 넣어 주세요.</p> : null}
      {copied === 'failed' ? <p className="plan-hint" role="status">자동으로 복사하지 못했습니다. 아래 글을 직접 복사해 주세요.</p> : null}
      <details className="plan-preview" open={copied === 'failed' || undefined}><summary>보낼 글 보기</summary><textarea ref={briefRef} readOnly rows={10} aria-label="AI에게 보낼 글" value={brief?.text ?? ''}/></details>
      {state.capabilities.planTool ? <PlanTool tool={state.capabilities.planTool}/> : null}
    </section>
    <section className="plan-step">
      <h3><span>2</span>AI의 답</h3>
      <textarea ref={answerRef} className="plan-answer" rows={6} value={answer} aria-label="AI의 답" aria-invalid={Boolean(problems.length)} aria-describedby="plan-result" spellCheck={false} placeholder="받은 답을 통째로 붙여넣으세요. JSON만 골라낼 필요는 없습니다." onChange={event => { setAnswer(event.target.value); setFailure(''); if (copied === 'problems') setCopied(null); }}/>
      <div id="plan-result" className="plan-result" role="status">
        {failure ? <p data-kind="problem"><CircleAlert size={15}/>{failure}</p>
          : read?.plan ? <p data-kind="ready"><Check size={15}/><span><strong>{read.plan.title || '편집안'}</strong> · {contents(read.plan.edits)}{read.target.id === version.id ? '' : ` · ${versionName(read.target)}의 글을 복사한 때를 기준으로 엽니다.`}</span></p>
            : problems.length ? <><ul>{problems.slice(0, SHOWN_PROBLEMS).map((problem, index) => <li key={index}>{problem.at ? <code>{problem.at}</code> : null}{problem.message}</li>)}{problems.length > SHOWN_PROBLEMS ? <li>그 밖에 {problems.length - SHOWN_PROBLEMS}곳</li> : null}</ul>
              {problems[0].at ? <button type="button" className="secondary" onClick={() => void copy(planProblems(problems), 'problems')}>{copied === 'problems' ? <Check size={14}/> : <Copy size={14}/>}{copied === 'problems' ? '복사했습니다' : 'AI에게 보낼 고칠 점 복사'}</button> : null}</> : null}
      </div>
    </section>
    <footer><span>{blocked || '시안을 재생해 보고, 필요 없는 편집만 뺄 수 있습니다.'}</span><button type="button" className="primary" disabled={!read?.plan || Boolean(busy) || Boolean(blocked)} onClick={() => void openPlan()}>{busy === 'open' ? <LoaderCircle size={15} className="spinning"/> : null}시안으로 열기</button></footer>
  </dialog>;
}

/** For AI tools on this computer: once registered they read the feedback and hand in drafts by themselves. */
function PlanTool({ tool }: { tool: { command: string; args: string[] } }) {
  const [copied, setCopied] = useState('');
  const quoted = (value: string) => /^[\w./:@-]+$/.test(value) ? value : `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
  const choices = [
    { name: 'Claude Code 명령', text: `claude mcp add video-interference -- ${[tool.command, ...tool.args].map(quoted).join(' ')}` },
    { name: '다른 도구용 설정(JSON)', text: JSON.stringify({ mcpServers: { 'video-interference': tool } }, null, 2) },
  ];
  const copy = async (name: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(name); } catch { setCopied(''); } };
  return <details className="plan-preview"><summary>복사 없이 AI 도구에서 바로 보내기</summary>
    <p>이 컴퓨터의 AI 도구에 한 번 등록하면(MCP), 도구가 피드백을 읽고 편집안을 시안으로 보냅니다. 앱이 켜져 있어야 합니다. 영상 파일은 넘어가지 않습니다.</p>
    {choices.map(({ name, text }) => <div key={name} className="plan-tool"><div><strong>{name}</strong><button type="button" className="quiet" onClick={() => void copy(name, text)}>{copied === name ? <Check size={14}/> : <Copy size={14}/>}{copied === name ? '복사했습니다' : '복사'}</button></div><pre>{text}</pre></div>)}
  </details>;
}
