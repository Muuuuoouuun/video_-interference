import { decodeComposerDraft } from './composer-draft.mjs';

// The worker assigns IDs. An exact new match is useful evidence after a
// dropped reply, but it could also be a second tab. Never delete either copy.
export function hasMatchingFeedback(draft, comments) {
  const { anchor, kind } = draft;
  const since = Date.parse(draft.savedAt);
  return Number.isFinite(since) && comments.some(c =>
    !c.deletedAt && c.versionId === draft.versionId && Date.parse(c.createdAt) >= since &&
    c.frameIn === anchor.in && c.frameOut === anchor.out && (c.contextFrame ?? c.frameIn) === anchor.contextFrame &&
    (c.kind ?? 'request') === kind && (kind === 'note' || c.category === draft.category) &&
    c.text === draft.text.trim() && (c.sceneDescription ?? '') === draft.sceneDescription.trim() &&
    !c.voiceAssetId && !c.drawings?.length && !c.attachmentIds?.length);
}

// Keep independent queues for each version. Send in order and keep the
// original time with each message, even if the next sentence is already in
// the editor. A lost response does not imply the POST failed, so never
// replay unconfirmed writes automatically on reconnect.
export function createFeedbackPosts(versionId, frames, storage) {
  const key = 'vi.unconfirmed.' + versionId;
  const listeners = new Set();
  let entries = [], tail = Promise.resolve();
  try {
    const saved = JSON.parse(storage?.getItem(key) || '[]');
    if (Array.isArray(saved)) entries = saved.flatMap(value => {
      const draft = decodeComposerDraft(JSON.stringify(value), versionId, frames);
      return draft ? [{ draft, error: '저장 응답을 받기 전에 화면이 닫혔습니다.' }] : [];
    });
  } catch { /* Browser storage may be disabled. */ }

  function replace(next) {
    entries = next;
    try {
      if (next.length) storage?.setItem(key, JSON.stringify(next.map(entry => entry.draft)));
      else storage?.removeItem(key);
    } catch { /* Leave the in-memory draft available. */ }
    for (const listener of listeners) listener();
  }
  function remove(draft) {
    replace(entries.filter(entry => entry.draft !== draft));
  }
  function post(draft, send) {
    replace([...entries, { draft }]);
    tail = tail.then(async () => {
      try { await send(); remove(draft); }
      catch (reason) {
        const error = reason instanceof Error ? reason.message : '저장 여부를 확인할 수 없습니다.';
        replace(entries.map(entry => entry.draft === draft ? { draft, error } : entry));
      }
    });
    return tail;
  }
  return {
    post, remove, snapshot: () => entries,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}
