import type { Feature } from './types';
import { commands } from './commands';
import { feedback } from './feedback';
import { overlay } from './overlay';
import { shorts } from './shorts';
import { sound } from './sound';
import { zoom } from './zoom';

/** Every feature has its own folder and is listed here once, so adding to one never touches this list or the workspace. */
export const features: readonly Feature[] = [sound, overlay, shorts, zoom, feedback, commands];
