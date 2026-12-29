let context: AudioContext | null = null;

/** The browser's mixer, one for the whole app. It counts at the exporter's rate, so a sample here is a sample there. */
export function mixer() { return context ??= new AudioContext({ sampleRate: 48_000 }); }

/** The mixer's time of what is heard right now. Its clock runs ahead of the loudspeaker. */
export function mixerHeard() {
  const now = mixer(), stamp = now.getOutputTimestamp?.();
  if (stamp?.performanceTime && stamp.contextTime) return stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000;
  return now.currentTime - (now.outputLatency || now.baseLatency || 0);
}

// Browsers let nothing be heard before a click or a key. Playback begins with one, so the mixer is awake in time.
if (typeof window !== 'undefined') {
  const wake = () => { if (context && context.state !== 'running') void context.resume(); };
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, wake, { capture: true, passive: true });
}
