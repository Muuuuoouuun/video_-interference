import { useState, useSyncExternalStore } from 'react';
import { createFeedbackPosts, type FeedbackPosts } from '../../../../packages/core/feedback-posts.mjs';

export function useTextPosts(versionId = '', frames?: number) {
  const [queues] = useState(() => new Map<string, FeedbackPosts>());
  let queue = queues.get(versionId);
  if (!queue) {
    let storage: Storage | undefined;
    try { storage = window.sessionStorage; } catch { /* In-memory recovery still works. */ }
    queue = createFeedbackPosts(versionId, frames, storage);
    queues.set(versionId, queue);
  }
  const entries = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
  return { post: queue.post, remove: queue.remove, pending: entries.length, failed: entries.find(entry => entry.error) };
}
