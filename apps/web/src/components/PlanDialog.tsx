import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleAlert, Copy, LoaderCircle, Sparkles, Undo2, X } from 'lucide-react';
import type { AppState, EditInput, Version } from '../../../../packages/core/types';
import { planBase, planProblems, readEditPlan } from '../../../../packages/core/edit-plan.mjs';
import { planBrief, REVISION_LIMIT } from '../../../../packages/core/plan-brief.mjs';
import { api } from '../api';
import { editName, speedLabel, versionName, volumeLabel } from '../editLabels';
import { time } from '../format';
import { useVideoScan } from '../useVideoScan';
import './WorkspaceDialogs.css';
import './PlanDialog.css';

interface Props {
  open: boolean;
  state: AppState;
  version: Version;
  selectedId?: string | null;
  shorts?: boolean;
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

const suggestions = [
  { name: '쇼츠로 압축', text: '30초 안의 쇼츠로 만들어 줘. 피드백과 장면 전환을 참고해 핵심은 남기고 반복이나 긴 무음만 줄여 줘. 근거가 없는 장면은 임의로 삭제하지 마.' },
  { name: '무음 줄이기', text: '말이 멈춘 구간 중 1초 이상인 곳만 짧게 줄여 줘. 앞뒤 말이 잘리지 않도록 여유를 남겨 줘.' },
  { name: '자막 넣기', text: '피드백에 명시한 자막 문구와 시점을 지켜 자막을 넣어 줘. 문구가 없으면 먼저 물어봐 줘.' },
];

function EditPreview({ edits }: { edits: EditInput[] }) {
  const rows = edits.flatMap(edit => edit.ranges.map(range => ({ edit, ...range })))
    .sort((a, b) => a.frameIn - b.frameIn || a.frameOut - b.frameOut);
  return <ol className="plan-edits" aria-label="제안된 편집 목록">{rows.map(({ edit, frameIn, frameOut }, index) =>
    <li key={index}>
      <time>{time(frameIn)} – {time(frameOut)}</time>
      <strong>{editName(edit.type)}</strong>
      <span>{[edit.type === 'speed' ? speedLabel(edit.factor) : edit.type === 'audio' ? volumeLabel(edit.volume) : edit.text, edit.why].filter(Boolean).join(' · ')}</span>
    </li>)}</ol>;
}

/**
 * The way in for any AI: copy the project as text, paste the whole answer, look at the draft. Nothing is sent from
 * here unless a model is connected and its button is pressed.
 */
export function PlanDialog({ open, state, version, pasted, blocked, selectedId, shorts, onClose, onOpenPlan }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), answerRef = useRef<HTMLTextAreaElement>(null), briefRef = useRef<HTMLTextAreaElement>(null);
  const wishRef = useRef<HTMLTextAreaElement>(null), request = useRef<AbortController | null>(null);
  const [wish, setWish] = useState(''), [voice, setVoice] = useState(false), [answer, setAnswer] = useState('');
  const [focusOne, setFocusOne] = useState(false), [revise, setRevise] = useState(false), [previous, setPrevious] = useState('');
  const [showText, setShowText] = useState(false);
  const [copied, setCopied] = useState<Copied>(null), [busy, setBusy] = useState<'open' | 'ask' | null>(null), [failure, setFailure] = useState('');
  const { scan } = useVideoScan(state.asset, open);
  const feedbackId = focusOne && selectedId ? selectedId : undefined;
  const revision = revise ? answer : '';
  const brief = useMemo(() => open ? planBrief(state, version, { wish, voice, scan, feedbackId, revision }) : null,
    [open, state, version, wish, voice, scan, feedbackId, revision]);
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
  useEffect(() => {
    if (open) {
      setCopied(null); setFailure('');
      if (pasted) { setAnswer(pasted); setShowText(false); setRevise(false); setPrevious(''); }
    } else setBusy(null);
    return () => { request.current?.abort(); request.current = null; };
  }, [open, pasted]);
  useEffect(() => { setFocusOne(false); setRevise(false); }, [selectedId, version.id]);
  useEffect(() => { setCopied(null); }, [brief?.text]);

  async function copy(text: string, what: 'brief' | 'problems') {
    try { await navigator.clipboard.writeText(text); setCopied(what); if (what === 'brief') { setShowText(true); requestAnimationFrame(() => { answerRef.current?.focus(); answerRef.current?.select(); }); } }
    catch { setCopied('failed'); requestAnimationFrame(() => { briefRef.current?.focus(); briefRef.current?.select(); }); }
  }
  async function openPlan() {
    if (!read?.plan || busy || blocked) return;
    setBusy('open'); setFailure('');
    if (await onOpenPlan(answer, read.target.id)) { setAnswer(''); setWish(''); setPrevious(''); setRevise(false); setShowText(false); }
    setBusy(null);
  }
  async function ask() {
    if (busy || !brief || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy('ask'); setFailure('');
    try {
      const input = { versionId: version.id, wish, voice, scan: Boolean(scan), feedbackId, revision, preview: brief.text };
      const result = await api<{ answer: string }>('/api/edit-plans/ask', 'POST', input, controller.signal);
      if (controller.signal.aborted) return;
      setPrevious(answer); setAnswer(result.answer); setShowText(false); setRevise(false);
    } catch (error) { if (!controller.signal.aborted) setFailure((error as Error).message); }
    finally { if (request.current === controller) { request.current = null; setBusy(null); } }
  }
  const model = state.capabilities.planModel, problems = read?.errors ?? [];
  const badScope = Boolean(feedbackId && !brief?.feedback), tooLong = revision.length > REVISION_LIMIT;
  const wrongBase = Boolean(revision && planBase(revision) && planBase(revision) !== version.id);
  const unavailable = !!busy || !brief || badScope || tooLong || wrongBase;
  const intro = model ? `${model}에 편집을 요청하거나 다른 AI의 답을 붙여넣으세요. 시안을 먼저 재생해 보고 적용할 수 있습니다.` : 'AI의 답을 붙여넣으면 렌더 없이 재생되는 시안으로 열립니다. 원본과 다른 시안은 그대로 남습니다.';
  return <dialog ref={dialog} className="workspace-dialog plan-dialog" aria-labelledby="plan-dialog-title" onCancel={event => { event.preventDefault(); if (busy !== 'open') onClose(); }} onClose={onClose} onKeyDown={event => event.stopPropagation()}>
    <header><h2 id="plan-dialog-title"><Sparkles size={18}/>AI 편집안</h2><button type="button" className="quiet" aria-label="AI 편집안 닫기" disabled={busy === 'open'} onClick={onClose}><X size={20}/></button></header>
    <p className="workspace-dialog-intro">{intro}</p>
    <section className="plan-step">
      <h3><span>1</span>{revise ? '바꾸고 싶은 부분' : 'AI에게 보낼 글'}</h3>
      <textarea ref={wishRef} className="plan-wish" rows={2} maxLength={1000} value={wish} disabled={!!busy} aria-label="원하는 편집"
        placeholder={revise ? '예: 자막은 그대로 두고 두 번째 컷만 빼 줘' : shorts ? '예: 15초 쇼츠로 줄이고 첫 장면에 제목을 넣어 줘' : '원하는 편집을 적어 주세요. 비워 두면 댓글을 반영합니다.'}
        onChange={event => { setWish(event.target.value); setFailure(''); }}/>
      <div className="plan-prompts">{suggestions.map(({ name, text }) =>
        <button key={name} type="button" className="quiet" title={text} disabled={!!busy || wish.includes(text) || wish.length + text.length + 1 > 1000}
          onClick={() => { setWish([wish.trim(), text].filter(Boolean).join('\n')); wishRef.current?.focus(); }}>{name}</button>)}</div>
      {selectedId ? <label className="plan-voice"><input type="checkbox" checked={focusOne} disabled={!!busy}
        onChange={event => { setFocusOne(event.target.checked); setVoice(false); setRevise(false); }}/>선택한 댓글만 포함</label> : null}
      {answer.trim() ? <label className="plan-voice"><input type="checkbox" checked={revise} disabled={!!busy}
        onChange={event => { setRevise(event.target.checked); if (event.target.checked) { wishRef.current?.focus(); wishRef.current?.select(); } }}/>
        이전 답 전체를 함께 보내 {problems.length ? '오류 수정하기' : '다듬기'}</label> : null}
      <div className="plan-actions">
        <button type="button" className={model ? 'secondary' : 'primary'} disabled={unavailable} onClick={() => void copy(brief!.text, 'brief')}>{copied === 'brief' ? <Check size={15}/> : <Copy size={15}/>}{copied === 'brief' ? '복사했습니다' : '글 복사'}</button>
        {busy === 'ask' ? <button type="button" className="secondary" onClick={() => request.current?.abort()}><LoaderCircle size={15} className="spinning"/>요청 취소</button>
          : model ? <button type="button" className="primary" disabled={unavailable || !wish.trim() && !brief?.feedback && !revision} onClick={() => void ask()} title="보낼 글 보기의 내용만 전송합니다. 영상과 이미지는 보내지 않습니다."><Sparkles size={15}/>{model}{revise ? '에 수정 요청' : '에 바로 요청'}</button> : null}
        <span className="plan-scope">{versionName(version)} {time(version.durationFrames)} · {[`피드백 ${brief?.feedback ?? 0}개`, brief?.pauses ? `말이 멈춘 곳 ${brief.pauses}곳` : '', brief?.changes ? `장면 바뀜 ${brief.changes}곳` : ''].filter(Boolean).join(', ')}의 글과 시간만 담깁니다. 영상·이미지는 없습니다.</span>
      </div>
      {badScope || tooLong || wrongBase ? <p className="plan-hint" role="alert">{badScope ? '선택한 댓글이 이 버전에 없습니다. 댓글을 다시 선택해 주세요.' : tooLong ? '이전 답은 32,000자까지 보낼 수 있습니다.' : '이전 답을 받은 버전으로 돌아가 수정해 주세요.'}</p> : null}
      {brief?.voices ? <label className="plan-voice"><input type="checkbox" checked={voice} disabled={!!busy} onChange={event => setVoice(event.target.checked)}/>음성 메모 {brief.voices}개의 자동 받아쓰기도 함께 보내기</label> : null}
      {copied === 'brief' ? <p className="plan-hint" role="status">ChatGPT·Claude·Gemini 대화창에 붙여넣고, 받은 답을 아래에 넣어 주세요.</p> : null}
      {copied === 'failed' ? <p className="plan-hint" role="status">자동으로 복사하지 못했습니다. 아래 글을 직접 복사해 주세요.</p> : null}
      <details className="plan-preview" open={copied === 'failed' || undefined}><summary>보낼 글 보기</summary><textarea ref={briefRef} readOnly rows={10} aria-label="AI에게 보낼 글" value={brief?.text ?? ''}/></details>
      {state.capabilities.planTool ? <PlanTool tool={state.capabilities.planTool}/> : null}
    </section>
    <section className="plan-step">
      <h3><span>2</span>AI의 답
        {previous ? <button type="button" className="quiet" disabled={!!busy} onClick={() => { setAnswer(previous); setPrevious(answer); setFailure(''); setRevise(false); }}><Undo2 size={14}/>이전 답으로</button> : null}
        {read?.plan ? <button type="button" className="quiet" disabled={!!busy} onClick={() => setShowText(!showText)}>{showText ? '편집 목록 보기' : '원문 보기·수정'}</button> : null}
      </h3>
      {read?.plan && !showText ? <EditPreview edits={read.plan.edits}/> :
        <textarea ref={answerRef} className="plan-answer" rows={5} value={answer} disabled={!!busy} aria-label="AI의 답" aria-invalid={Boolean(problems.length)} aria-describedby="plan-result" spellCheck={false} placeholder="받은 답을 통째로 붙여넣으세요. JSON만 골라낼 필요는 없습니다." onChange={event => { setAnswer(event.target.value); setShowText(true); setFailure(''); if (!event.target.value.trim()) setRevise(false); if (copied === 'problems') setCopied(null); }}/>}
      <div id="plan-result" className="plan-result" role="status">
        {busy === 'ask' ? <p>{model}에서 편집안을 작성하고 있습니다.</p>
          : failure ? <p data-kind="problem"><CircleAlert size={15}/>{failure}</p>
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
  const powershell = /^[A-Za-z]:[\\/]/.test(tool.command);
  const quoted = (value: string) => {
    if (/^[\w./:@-]+$/.test(value)) return value;
    if (powershell) return `'${value.replaceAll("'", "''")}'`;
    return `"${value.replace(/(["\\$`])/g, '\\$1')}"`;
  };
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
