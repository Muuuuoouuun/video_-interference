import assert from 'node:assert/strict';
import test from 'node:test';
import { SOUND_EFFECTS, makeEffect, waveFile } from '../packages/core/sound-effects.mjs';
import { RATE, loudness, smallSpeaker } from '../packages/core/sound-synth.mjs';

const sounds = new Map(SOUND_EFFECTS.map(effect => [effect.id, makeEffect(effect.id)]));
const loudestAround = (sound, seconds, reach = 0.06) => {
  const energy = (from, to) => { let sum = 0; for (let index = Math.max(0, Math.round(from * RATE)); index < Math.min(sound.left.length, Math.round(to * RATE)); index++) sum += sound.left[index] ** 2 + sound.right[index] ** 2; return sum / Math.max(1e-9, to - from); };
  let most = 0; for (let start = 0; start < sound.left.length / RATE - 0.03; start += 0.01) most = Math.max(most, energy(start, start + 0.03));
  let near = 0; for (let start = Math.max(0, seconds - reach); start <= seconds + reach; start += 0.01) near = Math.max(near, energy(start, start + 0.03));
  return near / most;
};

test('every effect has its own name, words to find it and a group', () => {
  assert.equal(new Set(SOUND_EFFECTS.map(effect => effect.id)).size, SOUND_EFFECTS.length);
  assert.equal(new Set(SOUND_EFFECTS.map(effect => effect.name)).size, SOUND_EFFECTS.length);
  for (const { id, name, words, group, accent } of SOUND_EFFECTS) {
    assert.match(id, /^[a-z]+(-[a-z]+)*$/); assert.ok(name && group && /[가-힣]/.test(words) && /[a-z]/.test(words), id); assert.ok(accent >= 0, id);
  }
});

test('effects are clean: no broken samples, no overload, silent at the end, equally loud', () => {
  for (const [id, sound] of sounds) {
    let peak = 0;
    for (const channel of [sound.left, sound.right]) for (const value of channel) { assert.ok(Number.isFinite(value), id); peak = Math.max(peak, Math.abs(value)); }
    assert.ok(peak > 0.15 && peak <= 0.9, `${id} peak ${peak}`);
    assert.ok(Math.abs(sound.left.at(-1)) < 1e-6 && Math.abs(sound.right.at(-1)) < 1e-6, `${id} ends with a click`);
    assert.ok(loudness(sound) > -15.5 && loudness(sound) < -9.5, `${id} ${loudness(sound)}`);
    assert.ok(smallSpeaker(sound) > -20.5, `${id} is hardly heard on a phone: ${smallSpeaker(sound)}`);
  }
});

test('the accent of an effect is where it is strong, so it can be put on the picture', () => {
  for (const { id, accent } of SOUND_EFFECTS) {
    const sound = sounds.get(id);
    assert.ok(accent < sound.left.length / RATE, id);
    // One that simply begins is heard at once; one with a moment of its own is at its strongest there.
    assert.ok(loudestAround(sound, accent) > (accent ? 0.3 : 0.05), `${id}: ${loudestAround(sound, accent).toFixed(3)} of its strongest moment at the accent`);
  }
});

test('the same effect always has the same samples', () => {
  for (const id of ['swish', 'applause', 'glitch']) assert.deepEqual(makeEffect(id), sounds.get(id));
  assert.equal(makeEffect('unknown'), null);
});

test('a wave file states its size, rate and channels', () => {
  const file = waveFile(sounds.get('click')), view = new DataView(file.buffer), text = (from, length) => String.fromCharCode(...file.subarray(from, from + length));
  assert.equal(text(0, 4) + text(8, 8) + text(36, 4), 'RIFFWAVEfmt data');
  assert.equal(view.getUint32(4, true), file.length - 8); assert.equal(view.getUint32(40, true), file.length - 44);
  assert.equal(view.getUint16(22, true), 2); assert.equal(view.getUint32(24, true), RATE); assert.equal(view.getUint16(34, true), 16);
  assert.equal(file.length - 44, sounds.get('click').left.length * 4);
});
