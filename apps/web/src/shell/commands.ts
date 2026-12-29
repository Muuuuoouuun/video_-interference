import type { Version } from '../../../../packages/core/types';

/** What the frame around the workspace can do. The same functions for as long as the app is open. */
export interface AppCommands {
  openVersion: (version: Version) => void;
  openPlan: () => void;
  openHelp: () => void;
  openAssets: () => void;
  openTrash: () => void;
  toggleProjectPanel: () => void;
  toggleEditingMode: () => void;
  generate: (kind: 'image' | 'audio' | 'video') => void;
  importFile: (file: File) => void;
  exportFeedback: () => void;
  exportPremiere: () => void;
  applyApproved: () => void;
}
