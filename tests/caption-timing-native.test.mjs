import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileTimeline, ffmpegPath, renderVideo, run } from '../apps/worker/engine.mjs';
import { captionLayout } from '../packages/core/caption.mjs';
import { mapToOutput } from '../packages/core/live-version.mjs';

const WIDTH = 320, HEIGHT = 180, FRAMES = 390;
const joined = ranges => ranges.reduce((list, { frameIn, frameOut }) => { if (list.at(-1)?.[1] === frameIn) list.at(-1)[1] = frameOut; else list.push([frameIn, frameOut]); return list; }, []);

test('captions and laid videos start and end on the right frame after cuts and speed changes', { timeout: 240_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'video-interference-captions-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const make = (name, ...args) => run(ffmpegPath, ['-y', '-v', 'error', ...args, join(directory, name)]);
  // A clip that is white on its first picture and grey afterwards shows whether that first picture is on time.
  await Promise.all([
    make('source.mp4', '-f', 'lavfi', '-i', `color=c=0x808080:size=${WIDTH}x${HEIGHT}:rate=30:duration=13`, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=13', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac'),
    make('clip.mp4', '-f', 'lavfi', '-i', `color=c=black:size=64x36:rate=30:duration=2`, '-vf', "drawbox=t=fill:c=white:enable='lt(n,1)'", '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p'),
  ]);
  const asset = { durationFrames: FRAMES, width: WIDTH, height: HEIGHT, hasAudio: true };
  const op = (type, frameIn, frameOut, params) => ({ id: `${type}${frameIn}`, type, sourceRanges: [{ frameIn, frameOut }], params, status: 'approved' });
  const caption = (frameIn, frameOut, y) => ({ ...op('subtitle', frameIn, frameOut, { text: '가나다' }), region: { x: 0.5, y, w: 0.4, h: 0.2 } });
  const edits = [op('cut', 60, 120, {}), op('audio', 0, 30, { volume: 0 }), op('speed', 160, 220, { factor: 1.5 }), op('speed', 260, 280, { factor: 0.5 })];
  const captions = [caption(31, 152, 0.1), caption(214, 283, 0.4), caption(300, 390, 0.7)], ops = [...edits, ...captions];
  const map = compileTimeline(FRAMES, ops), total = map.at(-1).outputOut, laid = { kind: 'video', path: join(directory, 'clip.mp4'), trimIn: 0, frameIn: 107, frameOut: 154, region: { x: 0, y: 0, w: 0.2, h: 0.2 }, volume: 0, hasAudio: false, fadeIn: 0, fadeOut: 0, originalVolume: 1 };
  const outputPath = join(directory, 'out.mp4');
  await renderVideo({ asset, sourcePath: join(directory, 'source.mp4'), ops, clips: [laid], outputPath, thumbnailPath: join(directory, 'thumb.jpg'), workingDirectory: join(directory, 'work') });
  await make('out.gray', '-i', outputPath, '-f', 'rawvideo', '-pix_fmt', 'gray');
  const pixels = await readFile(join(directory, 'out.gray')), size = WIDTH * HEIGHT;
  assert.equal(pixels.length / size, total);
  const seen = (x, y, test) => joined(Array.from({ length: total }, (_, frame) => frame).filter(frame => test(pixels[frame * size + y * WIDTH + x])).map(frame => ({ frameIn: frame, frameOut: frame + 1 })));
  for (const item of captions) {
    // Above the text, inside the dark box around it.
    const box = captionLayout({ text: item.params.text, region: item.region }, { width: WIDTH, height: HEIGHT });
    assert.deepEqual(seen(Math.round(box.x + box.w / 2), box.y + 2, value => Math.abs(value - 126) > 25), joined(mapToOutput(map, item.sourceRanges)), item.id);
  }
  assert.deepEqual(seen(20, 18, value => Math.abs(value - 126) > 25), [[107, 154]]);
  assert.deepEqual(seen(20, 18, value => value > 200), [[107, 108]], 'its first picture shows once, on the first frame');
});
