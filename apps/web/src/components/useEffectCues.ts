import { useEffect, useMemo } from 'react';
import { soundEffectWav, type Effect } from '../../../../packages/core/sound-effects.mjs';

// The first few milliseconds contain the attack. Play it on the gesture, before
// the upload or the timeline decoder can seek past it. Later passes use the file.
function createCues() {
  let context: AudioContext | undefined;
  const sounds = new Map<string, { file: File; pcm: ArrayBuffer; buffer?: AudioBuffer }>();
  const sources = new Map<string, AudioBufferSourceNode>();
  const heard = new Set<string>();
  const asset = (effect: Effect) => {
    const known = sounds.get(effect.id);
    if (known) return known;
    const pcm = soundEffectWav(effect.id);
    const file = new File([pcm], `효과음 · ${effect.label}.wav`, { type: 'audio/wav' });
    sounds.set(effect.id, { file, pcm });
    return sounds.get(effect.id)!;
  };
  function play(effect: Effect, id = 'preview', rate = 1) {
    if (typeof AudioContext === 'undefined') return;
    try {
      context ??= new AudioContext({ latencyHint: 'interactive' });
      const sound = asset(effect);
      if (!sound.buffer) {
        const wav = new DataView(sound.pcm);
        const buffer = context.createBuffer(1, (wav.byteLength - 44) / 2, wav.getUint32(24, true));
        const channel = buffer.getChannelData(0);
        for (let i = 0; i < channel.length; i++) channel[i] = wav.getInt16(44 + i * 2, true) / 32768;
        sound.buffer = buffer;
      }
      sources.get('preview')?.stop();
      const source = context.createBufferSource();
      source.buffer = sound.buffer;
      source.playbackRate.value = rate;
      source.connect(context.destination);
      source.onended = () => {
        source.disconnect();
        if (sources.get(id) === source) sources.delete(id);
      };
      sources.set(id, source);
      source.start();
      if (id !== 'preview') heard.add(id);
      if (context.state === 'suspended') void context.resume().catch(() => { source.stop(); heard.delete(id); });
    } catch { heard.delete(id); } // The normal clip player remains available.
  }
  function stop() {
    for (const node of sources.values()) node.stop();
    sources.clear();
    heard.clear();
  }
  return {
    file: (effect: Effect) => asset(effect).file, play, stop, heard,
    dispose: () => { stop(); void context?.close(); context = undefined; sounds.clear(); },
  };
}

export function useEffectCues(playing: boolean, muted: boolean, version: string) {
  const cues = useMemo(createCues, []);
  useEffect(() => () => cues.stop(), [cues, playing, muted, version]);
  useEffect(() => () => cues.dispose(), [cues]);
  return cues;
}
export type EffectCues = ReturnType<typeof createCues>;
