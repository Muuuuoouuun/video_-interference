import { interpreterMode } from './interpreter.mjs';
import { requestVertex } from './vertex-interpreter.mjs';

const ANSWER_TOKENS = 8192, TIMEOUT = 90_000, FAILURE = 'AI가 편집안을 끝까지 쓰지 못했습니다. 다시 요청하거나 글을 복사해 다른 AI에 보내 주세요.';

/** What to call the connected model, or undefined while none is connected. */
export const planModelName = () => ({ vertex: 'Vertex AI', anthropic: 'Claude' })[interpreterMode()];

/**
 * Sends one text to the connected model: exactly the one the person can read and copy, only when they press the button.
 * The answer comes back word for word and goes through the same check as one that was pasted.
 */
export async function askForPlan(text, { signal } = {}, dependencies) {
  if (interpreterMode() === 'vertex') return requestVertex({ parts: [{ text }], signal, timeout: TIMEOUT, failure: FAILURE, generation: { maxOutputTokens: ANSWER_TOKENS } }, dependencies);
  const deadline = AbortSignal.timeout(TIMEOUT), response = await (dependencies?.fetchImpl ?? fetch)('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: signal ? AbortSignal.any([signal, deadline]) : deadline, headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL, max_tokens: ANSWER_TOKENS, messages: [{ role: 'user', content: text }] }),
  });
  if (!response.ok) throw new Error(`AI 편집안 요청 실패 (${response.status}). ANTHROPIC_MODEL 설정과 API 사용 가능 여부를 확인해 주세요.`);
  const payload = await response.json();
  if (payload.stop_reason === 'max_tokens') throw new Error(FAILURE);
  return payload.content.filter(item => item.type === 'text').map(item => item.text).join('');
}
