import { CAPTION_REGION, CAPTION_SIZE_MAX, CAPTION_SIZE_MIN } from './caption.mjs';

/**
 * An edit plan is a short list of edits that anything able to write text can write: an AI chat, an agent or a person.
 * It only proposes. The app turns it into a draft that plays at once, and a person decides whether to keep it.
 * Times are always places in the version the plan was written for, so edits in one plan never shift each other.
 */
export const EDIT_PLAN_KIND = 'video-edit-plan', EDIT_PLAN_VERSION = 1, EDIT_PLAN_LIMIT = 200;
const FPS = 30, END_SLACK = 45, BASE = /^[\w-]{1,64}$/;
const ACTIONS = { cut: [], keep: [], speed: ['rate'], volume: ['gain'], text: ['text', 'position', 'color', 'size'] };
export const TEXT_POSITIONS = Object.freeze({ bottom: CAPTION_REGION, center: { x: 0.1, y: 0.425, w: 0.8, h: 0.15 }, top: { x: 0.1, y: 0.07, w: 0.8, h: 0.15 } });

/** Reads 83.5 and "83.5" as seconds, "1:23.5" as a timecode and "2505f" as a frame number; null when unreadable. */
export function readPlanTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.round(value * FPS) : null;
  if (typeof value !== 'string') return null;
  const text = value.trim(), frames = /^(\d+)f$/i.exec(text), parts = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d+)?)s?$/i.exec(text);
  if (frames) return Number(frames[1]);
  return parts ? Math.round(((Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0)) * 60 + Number(parts[3])) * FPS) : null;
}
export function writePlanTime(frame) {
  const seconds = frame / FPS, minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, '0')}`;
}

const GUIDE_HEAD = '영상 편집안을 JSON으로 작성해 주세요. 영상 파일은 드리지 않습니다.';
const EXAMPLE = { title: '짧은 버전', edits: [
  { do: 'cut', from: '0:12.50', to: '0:15.00', why: '말이 끊기는 부분' }, { do: 'speed', from: '0:20.00', to: '0:26.00', rate: 1.5 },
  { do: 'volume', from: '0:30.00', to: '0:34.00', gain: 0.4 }, { do: 'text', from: '0:02.00', to: '0:05.00', text: '오늘의 주제', position: 'bottom' },
] };
const isExample = value => JSON.stringify(value.edits) === JSON.stringify(EXAMPLE.edits);

/**
 * Finds the plan in an AI's answer, which usually wraps the JSON in sentences or a code block. The last one counts: an
 * answer can correct itself, and a copied conversation starts with the guide and its example.
 */
export function findPlan(text) {
  const source = String(text), blocks = [...source.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map(match => match[1]).reverse();
  const from = source.search(/[[{]/), to = Math.max(source.lastIndexOf('}'), source.lastIndexOf(']'));
  for (const candidate of [source, ...blocks, ...(from >= 0 && to > from ? [source.slice(from, to + 1)] : [])]) {
    try { const value = JSON.parse(candidate); if (value && typeof value === 'object' && !isExample(value)) return value; } catch { /* The next candidate may be the plan. */ }
  }
  return null;
}
/** True for text that carries a plan, so pasting an AI's answer anywhere in the app is enough. */
export function hasPlan(text) {
  if (!/"do"\s*:/.test(String(text))) return false;
  const value = findPlan(text), edits = Array.isArray(value) ? value : value?.edits;
  return Array.isArray(edits) && edits.some(edit => edit && Object.hasOwn(ACTIONS, edit.do));
}
/** Which version a plan was written for, as the guide asked it to repeat. */
export function planBase(input) {
  const value = typeof input === 'string' ? findPlan(input) : input;
  return typeof value?.base === 'string' && BASE.test(value.base) ? value.base : null;
}

/**
 * Checks a plan against the version it is for. Every problem is reported with its place, so whoever wrote the plan can
 * correct all of them in one go. The edits come back in the form the app's own editing uses.
 */
export function readEditPlan(input, { durationFrames, feedbackIds = [] }) {
  const errors = [], problem = (at, message) => { errors.push({ at, message }); return null; };
  const value = typeof input === 'string' ? findPlan(input) : input;
  if (!value || typeof value !== 'object') return { plan: null, errors: [{ at: '', message: typeof input === 'string' && input.includes(GUIDE_HEAD) ? 'AI에게 보낼 글입니다. 이 글을 AI에게 보내고, 받은 답을 넣어 주세요.' : '편집안을 찾지 못했습니다. JSON 형식의 편집안이 들어 있어야 합니다.' }] };
  const plan = Array.isArray(value) ? { edits: value } : value;
  if (plan.kind !== undefined && plan.kind !== EDIT_PLAN_KIND) problem('kind', `"${EDIT_PLAN_KIND}"이어야 합니다.`);
  if (plan.schemaVersion !== undefined && plan.schemaVersion !== EDIT_PLAN_VERSION) problem('schemaVersion', `지원하는 버전은 ${EDIT_PLAN_VERSION}입니다.`);
  if (plan.title !== undefined && (typeof plan.title !== 'string' || plan.title.length > 80)) problem('title', '80자 이하의 글이어야 합니다.');
  if (plan.base !== undefined && planBase(plan) === null) problem('base', '받은 값을 그대로 적거나 빼 주세요.');
  if (!Array.isArray(plan.edits) || !plan.edits.length) return { plan: null, errors: [...errors, { at: 'edits', message: '편집이 하나 이상 있어야 합니다.' }] };
  if (plan.edits.length > EDIT_PLAN_LIMIT) return { plan: null, errors: [...errors, { at: 'edits', message: `편집은 최대 ${EDIT_PLAN_LIMIT}개까지 넣을 수 있습니다.` }] };
  const edits = [], keeps = [];
  plan.edits.forEach((item, index) => {
    const at = `edits[${index}]`, before = errors.length;
    if (!item || typeof item !== 'object' || Array.isArray(item)) { problem(at, '객체여야 합니다.'); return; }
    if (!Object.hasOwn(ACTIONS, item.do)) { problem(`${at}.do`, `${Object.keys(ACTIONS).join(', ')} 중 하나여야 합니다.`); return; }
    const unknown = Object.keys(item).filter(key => !['do', 'from', 'to', 'why', 'feedbackId', ...ACTIONS[item.do]].includes(key));
    if (unknown.length) problem(at, `알 수 없는 항목입니다: ${unknown.join(', ')}`);
    const frameIn = readPlanTime(item.from), end = readPlanTime(item.to);
    if (frameIn === null) problem(`${at}.from`, '시간을 읽지 못했습니다. 83.5(초), "1:23.5", "2505f"(프레임)처럼 적어 주세요.');
    if (end === null) problem(`${at}.to`, '시간을 읽지 못했습니다. 83.5(초), "1:23.5", "2505f"(프레임)처럼 적어 주세요.');
    // Written lengths are often rounded, so a little past the end means the end.
    const frameOut = end !== null && end > durationFrames && end <= durationFrames + END_SLACK ? durationFrames : end;
    if (frameIn !== null && frameOut !== null) {
      if (frameOut > durationFrames || frameIn >= durationFrames) problem(at, `영상 길이(${writePlanTime(durationFrames)})를 벗어났습니다.`);
      else if (frameOut <= frameIn) problem(at, 'to는 from보다 뒤여야 합니다.');
    }
    if (item.do === 'speed' && !(typeof item.rate === 'number' && item.rate >= 0.25 && item.rate <= 4)) problem(`${at}.rate`, '0.25~4 사이의 배율이어야 합니다.');
    if (item.do === 'volume' && !(typeof item.gain === 'number' && item.gain >= 0 && item.gain <= 2)) problem(`${at}.gain`, '0(음소거)~2(200%) 사이여야 합니다.');
    if (item.do === 'text') {
      if (typeof item.text !== 'string' || !item.text.trim() || item.text.length > 300) problem(`${at}.text`, '1~300자의 글이어야 합니다.');
      if (item.position !== undefined && !Object.hasOwn(TEXT_POSITIONS, item.position)) problem(`${at}.position`, `${Object.keys(TEXT_POSITIONS).join(', ')} 중 하나여야 합니다.`);
      if (item.color !== undefined && !/^#[a-f\d]{6}$/i.test(item.color)) problem(`${at}.color`, '"#FFFFFF" 형식이어야 합니다.');
      if (item.size !== undefined && !(typeof item.size === 'number' && item.size >= CAPTION_SIZE_MIN && item.size <= CAPTION_SIZE_MAX)) problem(`${at}.size`, `${CAPTION_SIZE_MIN}~${CAPTION_SIZE_MAX} 사이의 배율이어야 합니다.`);
    }
    if (item.why !== undefined && (typeof item.why !== 'string' || item.why.length > 500)) problem(`${at}.why`, '500자 이하의 글이어야 합니다.');
    if (item.feedbackId !== undefined && !feedbackIds.includes(item.feedbackId)) problem(`${at}.feedbackId`, '이 프로젝트에 없는 피드백입니다.');
    if (errors.length > before) return;
    const range = { frameIn, frameOut }, about = { ...(item.why?.trim() ? { why: item.why.trim() } : {}), ...(item.feedbackId ? { commentId: item.feedbackId } : {}) };
    // Several keeps together say what remains; one after the other they would leave nothing.
    if (item.do === 'keep') { if (!keeps.length) edits.push({ type: 'trim', ranges: keeps, ...about }); keeps.push(range); }
    else if (item.do === 'cut') edits.push({ type: 'cut', ranges: [range], ...about });
    else if (item.do === 'speed') edits.push({ type: 'speed', ranges: [range], factor: item.rate, ...about });
    else if (item.do === 'volume') edits.push({ type: 'audio', ranges: [range], volume: item.gain, ...about });
    else edits.push({ type: 'subtitle', ranges: [range], text: item.text.trim(), region: TEXT_POSITIONS[item.position ?? 'bottom'], ...(item.color ? { color: item.color } : {}), ...(item.size ? { size: item.size } : {}), ...about });
  });
  if (errors.length) return { plan: null, errors };
  keeps.sort((left, right) => left.frameIn - right.frameIn);
  return { plan: { title: plan.title?.trim() || '', base: planBase(plan), edits }, errors: [] };
}

/** The same problems as text to hand back, so whoever wrote the plan can correct it without the app open. */
export const planProblems = errors => ['편집안에 고칠 곳이 있습니다. 아래를 모두 고친 전체 JSON을 다시 주세요.', ...errors.map(error => `- ${error.at ? `${error.at}: ` : ''}${error.message}`)].join('\n');

/**
 * What to hand an AI so it can answer with a plan: the wish, the rules with one example, and this project's feedback as
 * text. Every time in it is a place in the version `base` names, so the answer fits that version whatever is edited since.
 * `tool` names the call an AI tool answers with instead; that call describes the format itself.
 */
export function planGuide({ name, label, base, durationFrames, wish = '', feedback = [], hidden = 0, edits = [], pauses = [], changes = [], tool }) {
  const example = { kind: EDIT_PLAN_KIND, schemaVersion: EDIT_PLAN_VERSION, ...(base ? { base } : {}), ...EXAMPLE };
  const format = [
    '', '## 형식', '```json', `${JSON.stringify({ ...example, edits: '@' }, null, 2).replace('"@"', `[\n${EXAMPLE.edits.map(edit => `    ${JSON.stringify(edit)}`).join(',\n')}\n  ]`)}`, '```', '',
    '- do: cut(삭제), keep(이 구간들만 남기기), speed(rate 0.25~4, 원본 속도 기준 배율), volume(gain 0~2, 0은 음소거), text(자막, position은 bottom·center·top, size는 글자 크기 배율로 1이 보통, color는 "#FFFFFF")',
    '- from·to: "분:초.소수" 또는 초(숫자). 모두 지금 영상의 시간으로 적습니다. 앞에서 삭제해도 뒤 편집의 시간을 바꾸지 마세요.',
    '- why: 편집한 이유(선택). feedbackId: 그 편집이 처리한 피드백의 id(선택).',
    ...(base ? ['- base: 바꾸지 말고 그대로 적어 주세요.'] : []),
  ];
  return [
    ...(tool ? [`이 영상의 편집안을 ${tool}로 보내 주세요. 확실하지 않은 것은 편집에 넣지 말고 사용자에게 물어 주세요.`] : [`${GUIDE_HEAD} 아래 글과 시간만 보고 판단하고, 확실하지 않은 것은 편집에 넣지 말고 JSON 밖의 답변 글에 질문으로 남겨 주세요.`]),
    ...(tool && !wish.trim() ? [] : ['', '## 요청', wish.trim() || (feedback.length ? '아래 피드백을 반영한 편집안을 만들어 주세요.' : '원하는 편집을 여기에 적어 주세요.')]),
    ...(tool ? [] : format),
    '', '## 영상', `- 이름: ${name}`, `- 기준: ${label}${tool && base ? ` (base: ${base})` : ''}`, `- 길이: ${writePlanTime(durationFrames)} (${(durationFrames / FPS).toFixed(2)}초)`,
    ...(edits.length ? ['', `## 이미 들어 있는 편집 ${edits.length}개`, '다시 넣지 마세요. 바꾸거나 지울 것이 있으면 답변 글에 적어 주세요.', ...edits.map(edit => JSON.stringify(edit))] : []),
    '', `## 피드백 ${feedback.length}개`, ...(hidden ? [`지금 영상에서 이미 사라진 장면의 피드백 ${hidden}개는 뺐습니다.`] : []),
    ...(feedback.length ? feedback.map(item => JSON.stringify(item)) : ['없습니다.']),
    ...(pauses.length ? ['', `## 말이 멈춘 곳 ${pauses.length}곳`, '소리 크기로 계산한 값입니다. 앞뒤 말이 잘리지 않게 여유를 두고 잡아서 그대로 cut에 쓸 수 있습니다.', pauses.map(range => `${writePlanTime(range.frameIn)}–${writePlanTime(range.frameOut)}`).join(', ')] : []),
    ...(changes.length ? ['', `## 장면이 바뀌는 곳 ${changes.length}곳`, '화면 변화로 추정한 값입니다.', changes.map(writePlanTime).join(', ')] : []),
  ].join('\n');
}
