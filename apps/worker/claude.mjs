import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// A shared key file may hold unrelated credentials. Never load it into process.env
// (it is inherited by the media tools), nor fall back to another project's key.
export function videoApiKey(path) {
  try { return parseEnv(readFileSync(path, 'utf8')).ANTHROPIC_API_KEY_VIDEO?.trim(); }
  catch { return undefined; }
}
const keyFile = process.env.VI_LOCAL_ONLY === '1' ? undefined : process.env.VI_ANTHROPIC_ENV_FILE;
const videoKey = keyFile ? videoApiKey(keyFile) : undefined;
const apiKey = () => keyFile ? videoKey : process.env.ANTHROPIC_API_KEY?.trim();
export const claudeReady = () => process.env.VI_LOCAL_ONLY !== '1' && Boolean(apiKey() && process.env.ANTHROPIC_MODEL?.trim());

const hints = {
  400: '모델 설정과 보낼 글의 길이를 확인해 주세요.',
  401: '영상용 API 키를 확인하고 작업 서버를 다시 시작해 주세요.',
  403: '이 API 키에 모델 사용 권한이 있는지 확인해 주세요.',
  404: 'ANTHROPIC_MODEL에 사용 가능한 모델 이름을 지정해 주세요.',
  413: '보낼 글이나 첨부 자료의 크기를 줄여 주세요.',
  429: '요청 한도에 도달했습니다. 잠시 후 다시 요청해 주세요.',
  529: 'Claude가 혼잡합니다. 잠시 후 다시 요청해 주세요.',
};

/** One explicit request. Never pass provider error bodies, prompts or keys to the browser. */
export async function requestClaude({ content, system, maxTokens, timeout, signal, failure }, { fetchImpl = fetch } = {}) {
  signal?.throwIfAborted();
  if (!claudeReady()) throw new Error('Claude API 키와 모델을 설정해 주세요.');
  const deadline = AbortSignal.timeout(timeout);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let response, payload;
  try {
    response = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal: requestSignal, redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey(), 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL.trim(), max_tokens: maxTokens, system, messages: [{ role: 'user', content }] }),
    });
    if (response.ok || response.status === 400) payload = await response.json().catch(() => null);
    requestSignal.throwIfAborted();
  } catch {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new Error('Claude 응답 시간이 초과됐습니다. 요청 범위를 줄여 다시 시도해 주세요.');
    throw new Error('Claude 응답을 받지 못했습니다. 네트워크 연결을 확인하고 다시 시도해 주세요.');
  }
  if (response.status === 400 && /credit balance is too low/i.test(payload?.error?.message)) {
    throw new Error('Claude API 잔액이 부족합니다. Anthropic 콘솔에서 충전하거나 글을 복사해 대화창에서 편집안을 받아 주세요.');
  }
  if (!response.ok) throw new Error(`Claude 요청 실패 (${response.status}). ${hints[response.status] ?? '잠시 후 다시 요청해 주세요.'}`);
  if (payload?.stop_reason === 'refusal') throw new Error('Claude가 이 요청에 답하지 않았습니다. 편집 지시를 확인해 주세요.');
  if (payload?.stop_reason && !['end_turn', 'stop_sequence'].includes(payload.stop_reason)) throw new Error(failure);
  const text = Array.isArray(payload?.content) && payload.content.filter(item => item?.type === 'text' && typeof item.text === 'string').map(item => item.text).join('');
  if (!text || !text.trim()) throw new Error(failure);
  return text;
}
