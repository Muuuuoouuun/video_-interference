import type { Dispatch, SetStateAction } from 'react';
import type { projectComment } from '../../../../packages/core/comment-projection.mjs';
import type { Attachment, Comment, EditOp, FeedbackCategory, Version } from '../../../../packages/core/types';

export interface PreparedContextBundle { manifestUrl: string; archiveUrl?: string; sceneCount: number; drawingSceneCount: number; attachmentCount: number }
export interface CommentDraft { text: string; sceneDescription: string; originalText: string; originalSceneDescription: string; category: FeedbackCategory; originalCategory: FeedbackCategory }
export function isChangedDraft(draft: CommentDraft) { return draft.text !== draft.originalText || draft.sceneDescription !== draft.originalSceneDescription || draft.category !== draft.originalCategory; }

type CommentProjection = ReturnType<typeof projectComment>;
type Setter<T> = Dispatch<SetStateAction<T>>;
/** Everything a card reads besides its own comment and selection. Event handlers here have a fixed identity. */
export interface CardShared {
  opsByComment: Map<string, EditOp[]>; versionsById: Map<string, Version>; projections: Map<string, CommentProjection>;
  drawingStates: Map<string, { scenes: number; deleted: number; unavailable: number }>; bundleRevisions: Map<string, string>;
  numberById: Map<string, number>; attachmentsByComment: Map<string, Attachment[]>;
  contextBundles: Record<string, { revision: string; result: PreparedContextBundle }>;
  commentDrafts: Record<string, CommentDraft>; supplementDrafts: Record<string, string>;
  versions: Version[]; currentVersion: Version; editingMode: boolean; busy: boolean;
  savingSupplementId: string | null; savingCommentId: string | null; deletingCommentId: string | null; editingCommentId: string | null;
  failedCommentId: string | null; failedSupplementId: string | null; supplementing: string | null; preparingBundleId: string | null;
  editing: string | null; editValue: string; positioning: string | null; previewOpId?: string | null; transcribingId?: string | null;
  setSupplementing: Setter<string | null>; setFailedSupplementId: Setter<string | null>; setResumeSupplementId: Setter<string | null>;
  setCommentDrafts: Setter<Record<string, CommentDraft>>; setFailedCommentId: Setter<string | null>; setEditValue: Setter<string>;
  setPositioning: Setter<string | null>; setSupplementDrafts: Setter<Record<string, string>>;
  selectFromList: (comment: Comment) => void; startCommentEdit: (comment: Comment) => void; deleteComment: (comment: Comment) => Promise<void>;
  saveCommentEdit: (comment: Comment) => Promise<void>; cancelCommentEdit: (id: string) => void; onSelectAuthored: (comment: Comment) => void;
  saveEdit: (op: EditOp) => Promise<void>; startEdit: (op: EditOp) => void; onOp: (id: string, patch: Record<string, unknown>) => Promise<boolean>;
  onPreviewOverlay: (id: string) => void; operationBlocked: (op: EditOp) => boolean; prepareContext: (comment: Comment) => Promise<void>;
  onInterpret: (id: string) => Promise<void>; saveSupplement: (comment: Comment, applied: boolean) => Promise<void>; cancelSupplement: (id: string) => void;
  onTranscribe?: (id: string) => Promise<void>;
}

/**
 * Bring a card or one of its fields into the list's view, at once.
 * Cards outside the view are laid out lazily from an estimated height, and the browser applies their real
 * heights a frame or two after a far jump. The target is therefore re-checked for a few frames and brought
 * back whenever that late layout moved it.
 */
export function settleIntoView(target: () => Element | null, frames = 8) {
  const element = target();
  if (!element) return;
  const view = element.closest('.request-list')?.getBoundingClientRect(), box = element.getBoundingClientRect();
  const landed = view ? box.height <= view.height ? box.top >= view.top - 1 && box.bottom <= view.bottom + 1 : box.bottom > view.top + 1 && box.top < view.bottom - 1 : false;
  if (!landed) element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  if (frames > 1) requestAnimationFrame(() => settleIntoView(target, frames - 1));
}
