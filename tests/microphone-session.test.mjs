import test from 'node:test';
import assert from 'node:assert/strict';
import { acquireMicrophone, stopMicrophone } from '../packages/core/microphone-session.mjs';

const fakeStream = () => {
  let stopped = 0;
  return { stream: { getTracks: () => [{ stop: () => stopped++ }, { stop: () => stopped++ }] }, count: () => stopped };
};
test('a microphone permission response after closing the draft immediately stops all tracks', async () => {
  const control = new AbortController(), media = fakeStream();
  let resolveMedia;
  const pending = acquireMicrophone(() => new Promise(resolve => { resolveMedia = resolve; }), control.signal);
  control.abort(); resolveMedia(media.stream);
  assert.equal(await pending, null);
  assert.equal(media.count(), 2);
});
test('active recording receives its stream; stopping releases every track', async () => {
  const control = new AbortController(), media = fakeStream();
  assert.equal(await acquireMicrophone(async constraints => { assert.deepEqual(constraints, { audio: true }); return media.stream; }, control.signal), media.stream);
  assert.equal(media.count(), 0);
  stopMicrophone(media.stream);
  assert.equal(media.count(), 2);
});
test('a canceled recording does not open a microphone permission request', async () => {
  const control = new AbortController(); control.abort();
  let requested = false;
  assert.equal(await acquireMicrophone(async () => { requested = true; }, control.signal), null);
  assert.equal(requested, false);
});
test('cancelling a stalled browser prompt unlocks input before a decision, with no live tracks left behind', async () => {
  const control = new AbortController(), media = fakeStream();
  let grant;
  const pending = acquireMicrophone(() => new Promise(resolve => { grant = resolve; }), control.signal);
  control.abort();
  assert.equal(await pending, null);
  grant(media.stream);
  await Promise.resolve();
  assert.equal(media.count(), 2);
});
test('a rejected microphone request can be retried', async () => {
  const control = new AbortController();
  await assert.rejects(acquireMicrophone(async () => { throw new Error('denied'); }, control.signal), /denied/);
  const media = fakeStream();
  assert.equal(await acquireMicrophone(async () => media.stream, control.signal), media.stream);
  stopMicrophone(media.stream);
  assert.equal(media.count(), 2);
});
