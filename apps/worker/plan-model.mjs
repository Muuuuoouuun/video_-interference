import { interpreterMode } from './interpreter.mjs';
import { requestClaude } from './claude.mjs';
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
  if (interpreterMode() !== 'anthropic') throw new Error('연결된 AI 모델이 없습니다.');
  return requestClaude({ content: text, maxTokens: ANSWER_TOKENS, timeout: TIMEOUT, signal, failure: FAILURE }, dependencies);
}
