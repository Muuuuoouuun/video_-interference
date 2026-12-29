import type { ComponentType } from 'react';
import type { AppState, Version } from '../../../../packages/core/types';
import type { AppCommands } from '../shell/commands';
import type { WorkspaceView } from '../workspace/view';

/**
 * Places a feature can put something, each with what is around it:
 * - toolbar: after the viewing tools, in the row under the picture
 * - viewer: over the picture, above the drawings; lay it out with view.picture
 * - timeline: over the scenes, inside the time axis; place it with axisLeft and axisSpan
 * - lane: a row under the scenes, inside the time axis; not shown while the timeline is one line
 * - dock: a row under the lanes, such as the settings of what is chosen
 * Lane and dock need room: command.reserveHeight.
 */
export type Seat = 'toolbar' | 'viewer' | 'timeline' | 'lane' | 'dock';
/** What a feature sees of the whole app: `working` while something is saved, loaded or recorded, `unsaved` with feedback that is not saved yet. */
export interface AppView { state: AppState; version: Version; command: AppCommands; working: boolean; unsaved: boolean; editingMode: boolean }
export interface Feature {
  id: string;
  seats: Partial<Record<Seat, ComponentType<{ view: WorkspaceView }>>>;
  /** Dialogs, a palette, notices: beside everything else, on top of the app. */
  app?: ComponentType<AppView>;
}
