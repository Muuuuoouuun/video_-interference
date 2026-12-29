import test from 'node:test';
import assert from 'node:assert/strict';
import { EFFECTS, soundEffectWav } from '../packages/core/sound-effects.mjs';
import { buildSequence } from '../packages/core/clip-sequence.mjs';
import { clipAddition, clipSignature, createClipPlacement, patchClipPlacement, resolveClips, originalGain } from '../packages/core/timeline-clips.mjs';

test('each local effect is a distinct, bounded, frame-aligned mono WAV with no abrupt endpoints', () => {
  const files = new Set();
  for (const { id, frames } of EFFECTS) {
    const bytes = Buffer.from(soundEffectWav(id)), samples = frames * 1600;
    assert.deepEqual(bytes, Buffer.from(soundEffectWav(id)));
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ');
    assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
    assert.equal(bytes.readUInt16LE(20), 1);
    assert.equal(bytes.readUInt16LE(22), 1);
    assert.equal(bytes.readUInt32LE(24), 48000);
    assert.equal(bytes.readUInt16LE(34), 16);
    assert.equal(bytes.readUInt32LE(40), samples * 2);
    assert.equal(bytes.length, samples * 2 + 44);
    assert.equal(bytes.readInt16LE(44), 0);
    assert.equal(bytes.readInt16LE(bytes.length - 2), 0);
    let peak = 0;
    for (let i = 44; i < bytes.length; i += 2) peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
    assert.ok(peak > 1000 && peak < 32767);
    files.add(bytes.subarray(44, 172).toString('hex'));
  }
  assert.equal(files.size, EFFECTS.length);
  assert.throws(() => soundEffectWav('unknown'));
});

const video = { kind: 'video', id: 'v', hasAudio: true, durationFrames: 150 };
const audio = { kind: 'audio', id: 's', hasAudio: true, durationFrames: 8 };
const version = { id: 'version', status: 'ready', durationFrames: 300 };
const sequence = buildSequence(version.durationFrames);
function placed(file, position, mode, limit) {
  const { patch } = clipAddition(file, sequence, position, mode, limit);
  const placement = createClipPlacement(patch, file, version);
  return resolveClips([{ id: 'a', ...placement }], [file], [version], version)[0];
}

test('screen, sound and ripple modes have different timing and mixing rules', () => {
  const cover = placed(video, 60, 'cover', 30), replace = placed(video, 60, 'replace', 30);
  assert.deepEqual([cover.frameIn, cover.frameOut, cover.volume, cover.originalVolume], [60, 90, 0, 1]);
  assert.deepEqual([replace.frameIn, replace.frameOut, replace.volume, replace.originalVolume], [60, 90, 1, 0]);
  assert.deepEqual([59, 60, 89, 90].map(frame => originalGain([replace], frame / 30)), [1, 0, 0, 1]);
  assert.equal(placed({ ...video, hasAudio: false }, 60, 'replace').originalVolume, 1);
  assert.equal(placed(video, 60, 'mix').originalVolume, 1);
  assert.equal(placed(video, 60, 'mix').volume, 1);
  assert.equal(placed(video, 60, 'cover', 250).frameOut, 210);
  assert.equal(placed(video, 60, 'insert', 30).insertAt, 60);
  assert.equal(placed(video, 60, 'insert', 30).frameOut, 210);
  assert.equal(placed(audio, 60, 'insert').insertAt, undefined);
});

test('new screen replacements fill the canvas while old placements and mixing keep the whole picture', () => {
  const cover = placed(video, 60, 'cover');
  assert.equal(cover.fit, 'cover');
  assert.equal(placed(video, 60, 'replace').fit, 'cover');
  const old = createClipPlacement({ startFrame: 60 }, video, version);
  assert.equal(old.fit, undefined);
  assert.equal(placed(video, 60, 'mix').fit, undefined);
  const fill = patchClipPlacement(old, { fit: 'cover' }, video, [version]);
  assert.deepEqual(patchClipPlacement(fill, { fit: 'contain' }, video, [version]), old);
  assert.throws(() => patchClipPlacement(old, { fit: 'stretch' }, video, [version]), /맞춤/);
  assert.throws(() => createClipPlacement({ startFrame: 10, fit: 'cover' }, audio, version), /맞춤/);
  const signature = fit => clipSignature(version.id, [{ ...cover, fit }]);
  assert.notEqual(signature('cover'), signature('contain'));
  assert.equal(signature('contain'), signature(undefined));
});

test('an effect at the end stays at the playhead, including inside a previously inserted clip', () => {
  const last = placed(audio, 299, 'mix');
  assert.deepEqual([last.frameIn, last.frameOut], [299, 300]);
  const joined = buildSequence(300, [{ id: 'insert', at: 100, length: 15 }]);
  assert.deepEqual(clipAddition(audio, joined, 110).patch, { startFrame: 100, into: 10 });
});
