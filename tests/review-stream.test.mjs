import test from 'node:test';
import assert from 'node:assert/strict';
import { canCopyPart, closedGroups, splitForReview } from '../apps/worker/review-stream.mjs';
import { withFallback, videoEncoder, writeIndexedMp4, X264, NVENC } from '../apps/worker/encoding.mjs';
import { verifyWrittenFrames } from '../apps/worker/media-process.mjs';

test('closed groups require a complete clock and cannot reference the other side of a cut', () => {
  const packet = (frame, index) => `pts=${frame * 512}|duration=512|flags=${index % 15 ? '___' : 'K__'}`;
  const order = [0, 3, 1, 2, 6, 4, 5, 9, 7, 8, 12, 10, 11, 14, 13, 15, 16];
  const text = order.map(packet).join('\n');
  assert.equal(closedGroups(text, 17, 512), true);
  assert.equal(closedGroups(text.replace('pts=512|', 'pts=0|'), 17, 512), false);
  assert.equal(closedGroups(text.replace('flags=K', 'flags=_'), 17, 512), false);
  assert.equal(closedGroups(text.replace('duration=512', 'duration=256'), 17, 512), false);
  assert.equal(closedGroups(text, 18, 512), false);
  [order[2], order[16]] = [order[16], order[2]];
  assert.equal(closedGroups(order.map(packet).join('\n'), 17, 512), false);
});

const review = { frames: 497 };
const part = (from = 0, to = 240) => ({
  start: 95, frameIn: 35, frames: to - from,
  scenes: [{ from, to, frames: to - from, speed: 1 }], graphics: [], clips: [],
});

test('copy and encode verify the final frame count even with CRLF and earlier progress reports', () => {
  const output = 'frame=1\r\nprogress=continue\r\nframe=  24\r\nprogress=end\r\n';
  verifyWrittenFrames(output, 24);
  assert.throws(() => verifyWrittenFrames(output, 1), /길이/);
  assert.throws(() => verifyWrittenFrames('drop_frame=24\n', 24), /길이/);
});

test('an aligned cut reuses both sides and keeps the joined and version clocks distinct', () => {
  const scenes = [part(0, 90).scenes[0], part(150, 240).scenes[0]];
  const cut = { ...part(), frames: 180, scenes };
  const spans = splitForReview(cut, review);
  assert.deepEqual(spans.map(piece => [piece.start, piece.frameIn, piece.frames]), [[95, 35, 90], [185, 125, 90]]);
  assert.ok(spans.every(piece => canCopyPart(piece, review)));
  assert.equal(splitForReview({ ...cut, graphics: [{}] }, review), null);
  assert.equal(splitForReview({ ...cut, clips: [{}] }, review), null);
  const slow = { from: 150, to: 195, frames: 90, speed: 0.5, origin: 150, step: 0 };
  const mixed = splitForReview({ ...cut, scenes: [scenes[0], slow] }, review);
  assert.deepEqual(mixed.map(piece => canCopyPart(piece, review)), [true, false]);
  assert.deepEqual(mixed[1].scenes[0], slow);
  assert.equal(splitForReview({ ...cut, scenes: [part(0, 89).scenes[0], slow] }, review), null);
});

test('only whole unchanged groups with a verified source can be copied, including a short final group', () => {
  assert.ok(canCopyPart(part(), review));
  assert.ok(canCopyPart(part(480, 497), review));
  assert.ok(!canCopyPart(part(), null));
  for (const item of [part(1), part(0, 239), part(480, 510), { ...part(), gap: true },
    { ...part(), clips: [{}] }, { ...part(), graphics: [{}] },
    { ...part(), scenes: [{ from: 0, to: 240, frames: 240, speed: 2 }] }]) {
    assert.equal(canCopyPart(item, review), false);
  }
});

test('a partially covered cell preserves both timeline origins and rounds outward to full groups', () => {
  const picture = { ...part(240, 480), clips: [{ range: { frameIn: 61, frameOut: 119 } }],
    graphics: [{ ranges: [{ frameIn: 120, frameOut: 121 }] }] };
  const spans = splitForReview(picture, review);
  assert.deepEqual(spans.map(item => [item.start, item.frameIn, item.frames, item.scenes[0].from, item.scenes[0].to]), [
    [95, 35, 60, 240, 300], [155, 95, 75, 300, 375], [230, 170, 105, 375, 480],
  ]);
  assert.equal(splitForReview(picture, null), null);
  assert.equal(splitForReview({ ...picture, gap: true }, review), null);
  assert.equal(splitForReview({ ...part(), clips: [{ range: { frameIn: 25, frameOut: 225 } }] }, review), null);
});

test('one second before and after a caption can be copied without opening more encoders', () => {
  const caption = { ...part(0, 180), graphics: [{ ranges: [{ frameIn: 36, frameOut: 144 }] }] };
  const runs = splitForReview(caption, review);
  assert.deepEqual(runs.map(run => [run.start, run.frames]), [[95, 30], [125, 120], [245, 30]]);
  caption.graphics[0].ranges = [{ frameIn: 0, frameOut: 75 }, { frameIn: 105, frameOut: 180 }];
  assert.equal(splitForReview(caption, review), null);
});

test('large MP4s reserve an index and retry just an undersized index', async () => {
  const asset = { width: 1080, height: 1920 };
  const plan = { asset, durationFrames: 1800 };
  const standard = ['-movflags', '+faststart'];
  const flags = [];
  await writeIndexedMp4(plan, async args => {
    flags.push(args);
    if (args[0] === '-moov_size') throw new Error('reserved_moov_size is too small');
  });
  assert.equal(flags[0][0], '-moov_size');
  assert.deepEqual(flags.slice(1), [standard]);
  for (const change of [{ durationFrames: 300 }, { durationFrames: 18_001 }, { asset: { width: 320, height: 180 } }]) {
    assert.deepEqual(await writeIndexedMp4({ ...plan, ...change }, args => args), standard);
  }
  let attempts = 0;
  await assert.rejects(writeIndexedMp4(plan, () => { attempts++; throw new Error('disk full'); }), /disk full/);
  assert.equal(attempts, 1);
  const controller = new AbortController();
  await assert.rejects(writeIndexedMp4({ ...plan, signal: controller.signal }, () => {
    controller.abort();
    throw new Error('moov atom too large');
  }), { name: 'AbortError' });
});

test('a missing hardware encoder retries in software, while cancellation and disk errors stop immediately', async () => {
  assert.equal(videoEncoder({ width: 320, height: 180 }, 'nvenc'), X264);
  assert.equal(videoEncoder({ width: 1080, height: 1920 }, 'nvenc'), NVENC);
  assert.equal(videoEncoder({ width: 1080, height: 1920 }, 'unsupported'), X264);
  const tried = [];
  await withFallback(NVENC, X264, undefined, async choice => {
    tried.push(choice[1]);
    if (choice === NVENC) throw new Error('driver unavailable');
  });
  assert.deepEqual(tried, ['h264_nvenc', 'libx264']);
  for (const failure of [Object.assign(new Error('out of space'), { code: 'ENOSPC' }), new DOMException('stop', 'AbortError')]) {
    let attempts = 0;
    await assert.rejects(withFallback(NVENC, X264, undefined, () => { attempts++; throw failure; }), error => error === failure);
    assert.equal(attempts, 1);
  }
});
