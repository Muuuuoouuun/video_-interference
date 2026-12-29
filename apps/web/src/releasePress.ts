import type { MouseEvent } from 'react';

/**
 * After a press with the mouse the keyboard goes back to the editor: Space plays instead of pressing the same button
 * again, and Enter goes on. Buttons reached with the keyboard keep it, and so do those that open something.
 */
export function releasePress(event: MouseEvent) {
  const button = event.detail > 0 && event.target instanceof Element ? event.target.closest('button') : null;
  if (button && button === document.activeElement && !button.hasAttribute('aria-expanded') && !button.hasAttribute('aria-haspopup')) button.blur();
}
