// Short, non-musical transients. Each file spans a whole number of 30 fps frames.
// Generate the same PCM for the audition, the live timeline and the local WAV file.
export const EFFECTS = Object.freeze([
  { id: 'click', label: '딸깍', frames: 5 },
  { id: 'pop', label: '팝', frames: 8 },
  { id: 'swish', label: '휙', frames: 14 },
  { id: 'hit', label: '쿵', frames: 18 },
]);

const RATE = 48_000;
const TAU = 2 * Math.PI;

function waveform(id) {
  let seed = 72, slow = 0, fast = 0;
  return (t, phase) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    slow += 0.04 * (noise - slow);
    fast += (0.12 + phase * 0.4) * (noise - fast);
    switch (id) {
      case 'click':
        return (0.42 * Math.sin(TAU * 1640 * t) + 0.3 * noise) * Math.exp(-105 * t)
          + (t > 0.029 ? 0.29 * Math.sin(TAU * 980 * (t - 0.029)) * Math.exp(-140 * (t - 0.029)) : 0);
      case 'pop':
        return 0.58 * Math.sin(TAU * (330 * t + 19 * (1 - Math.exp(-38 * t)))) * Math.exp(-22 * t);
      case 'swish':
        return (fast - slow) * 0.95 * Math.sin(Math.PI * phase) ** 2;
      case 'hit':
        return (0.55 * Math.sin(TAU * (65 * t + 4 * (1 - Math.exp(-48 * t)))) + slow) * Math.exp(-11 * t)
          + 0.28 * noise * Math.exp(-100 * t);
    }
  };
}

export function soundEffectWav(id) {
  const effect = EFFECTS.find(item => item.id === id);
  if (!effect) throw new Error('알 수 없는 효과음입니다.');
  const samples = effect.frames * (RATE / 30), bytes = samples * 2;
  const buffer = new ArrayBuffer(44 + bytes), view = new DataView(buffer);
  const tag = (at, text) => new Uint8Array(buffer, at, text.length).set(new TextEncoder().encode(text));
  const word = (at, value) => view.setUint16(at, value, true);
  const dword = (at, value) => view.setUint32(at, value, true);
  tag(0, 'RIFF'); dword(4, bytes + 36); tag(8, 'WAVEfmt '); dword(16, 16);
  word(20, 1); word(22, 1); dword(24, RATE); dword(28, RATE * 2); word(32, 2); word(34, 16);
  tag(36, 'data'); dword(40, bytes);
  const sample = waveform(id);
  for (let i = 0; i < samples; i++) {
    const fade = Math.min(1, i / 32, (samples - 1 - i) / 256);
    const value = Math.tanh(sample(i / RATE, i / samples)) * fade;
    view.setInt16(44 + 2 * i, Math.round(value * 32767), true);
  }
  return buffer;
}
