import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeedbackPosts } from '../packages/core/feedback-posts.mjs';

function draft(text, frame, versionId = 'v1') {
  return { text, versionId, kind: 'request', category: 'audio', sceneDescription: '', savedAt: null,
    anchor: { mode: 'point', in: frame, out: frame + 1, contextFrame: frame } };
}
const memory = () => {
  const m = new Map();
  return { getItem: k => m.get(k), setItem: (k,v) => m.set(k,v), removeItem: k => m.delete(k) };
};

test('typing through a slow save preserves order, text and separate frames after a lost reply', async () => {
  const storage = memory(), posts = createFeedbackPosts('v1', 300, storage);
  const first = draft('한글 1', 15), second = draft('후속 피드백', 33), order = [];
  let reject, changes = 0;
  const unsub = posts.subscribe(() => changes++);
  const slow = new Promise((_, fail) => { reject = fail; });
  const a = posts.post(first, () => { order.push(1); return slow; });
  const b = posts.post(second, async () => { order.push(2); });
  await Promise.resolve();
  assert.deepEqual(order, [1]);
  assert.deepEqual(posts.snapshot().map(e => e.draft.anchor.in), [15, 33]);
  reject(new Error('offline'));
  await Promise.all([a,b]);
  assert.deepEqual(order, [1,2]);
  assert.deepEqual(posts.snapshot(), [{ draft: first, error: 'offline' }]);
  assert.equal(changes, 4);
  unsub();
  assert.deepEqual(createFeedbackPosts('v2', 300, storage).snapshot(), []);
  const recovered = createFeedbackPosts('v1', 300, storage);
  assert.deepEqual(recovered.snapshot()[0].draft, first);
  assert.ok(recovered.snapshot()[0].error);
  recovered.remove(recovered.snapshot()[0].draft);
  assert.deepEqual(createFeedbackPosts('v1', 300, storage).snapshot(), []);
  assert.deepEqual(order, [1,2], 'recovery never repeats an uncertain POST');
});

test('storage failure does not discard an unsent draft or block later saves', async () => {
  const fail = () => { throw new Error('storage denied'); };
  const posts = createFeedbackPosts('v1', 120, { getItem: fail, setItem: fail, removeItem: fail });
  const first = draft('실패', 2);
  await posts.post(first, async () => { throw new Error('offline'); });
  await posts.post(draft('새 입력', 9), async () => {});
  assert.equal(posts.snapshot()[0].draft, first);
  posts.remove(first);
  assert.equal(posts.snapshot().length, 0);
});
