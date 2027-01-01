import type { ComposerDraft } from './composer-draft.mjs';
export interface FeedbackPosts {
  post(draft: ComposerDraft, send: () => Promise<void>): Promise<void>;
  remove(draft: ComposerDraft): void;
  snapshot(): readonly { draft: ComposerDraft; error?: string }[];
  subscribe(listener: () => void): () => void;
}
export function createFeedbackPosts(versionId: string, frames?: number, storage?: Storage): FeedbackPosts;
