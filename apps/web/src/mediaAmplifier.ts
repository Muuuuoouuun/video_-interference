import type { Amplifier } from '../../../packages/core/timeline-player.mjs';
import { mixer } from './mixer';

/** An element can be connected to the browser's mixer only once, for as long as it exists. */
const gains = new WeakMap<HTMLMediaElement, GainNode>();

/** Media elements stop at 100 %. Only scenes raised above that go through the browser's mixer. */
export const mediaAmplifier: Amplifier = {
  prepare(elements) {
    const context = mixer();
    if (context.state !== 'running') void context.resume();
    for (const element of elements) {
      if (gains.has(element)) continue;
      const gain = context.createGain();
      context.createMediaElementSource(element).connect(gain).connect(context.destination);
      gains.set(element, gain);
    }
  },
  set(element, value) {
    const gain = gains.get(element);
    if (gain && gain.gain.value !== value) gain.gain.value = value;
  },
};
