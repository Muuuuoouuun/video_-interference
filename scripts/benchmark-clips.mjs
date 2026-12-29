/** Exercise actual export paths on a local, canonical 30 fps clip. No network or sample download. */
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { benchmarkImport } from './benchmark-import.mjs';
import { probe, renderVideo } from '../apps/worker/engine.mjs';
import { mixClipAudio } from '../apps/worker/timeline-clips.mjs';
import { soundEffectWav } from '../packages/core/sound-effects.mjs';

const [file, overlay] = process.argv.slice(2).filter(value => value !== '--ingest');
if (!file || file === '--help') {
  console.log('node --env-file-if-exists=.env.media.local scripts/benchmark-clips.mjs <30fps MP4> [덮을 영상] [--ingest]');
  process.exit(file ? 0 : 1);
}
const sourcePath = resolve(file), info = await probe(sourcePath);
const video = info.streams.find(stream => stream.codec_type === 'video');
const frames = Number(video?.nb_frames);
if (!video || video.avg_frame_rate !== '30/1' || !Number.isInteger(frames) || frames < 300) {
  throw new Error('10초 이상, 고정 30fps, 프레임 수가 기록된 MP4를 지정해 주세요.');
}
const asset = { durationFrames: frames, fps: 30, width: video.width, height: video.height, hasAudio: info.streams.some(stream => stream.codec_type === 'audio') };
const files = {};
let versionPath = sourcePath, importMs;
const coverPath = overlay ? resolve(overlay) : sourcePath;
const picture = (await probe(coverPath)).streams.find(stream => stream.codec_type === 'video');
if (!picture || !(Number(picture.duration) >= 2)) throw new Error('덮을 영상의 길이는 2초 이상이어야 합니다.');

const work = await mkdtemp(join(tmpdir(), 'video-interference-clip-bench-'));
const at = Math.floor(frames / 2), defaults = { trimIn: 0, originalVolume: 1, fadeIn: 0, fadeOut: 0 };
const effect = { ...defaults, kind: 'audio', path: join(work, 'pop.wav'), hasAudio: true, channels: 1, volume: 1, frameIn: at, frameOut: at + 8 };
const cover = { ...defaults, kind: 'video', path: coverPath, fit: 'cover', hasAudio: false, volume: 0, region: { x: 0, y: 0, w: 1, h: 1 }, frameIn: at, frameOut: at + 60 };
const rows = [];
async function measure(name, clips, ops = []) {
  const outputPath = join(work, `out-${rows.length}.mp4`);
  const options = { asset, clips, outputPath, durationFrames: frames }, start = performance.now();
  const result = clips.some(clip => clip.kind === 'video')
    ? await renderVideo({ ...options, ops, sourcePath, files, workingDirectory: join(work, 'jobs', String(rows.length)) })
    : await mixClipAudio({ ...options, versionPath });
  const ms = Math.round(10 * (performance.now() - start)) / 10;
  const { parts, encodedParts, copiedParts, reusedMovie, audioEncoder, videoEncoder } = result?.diagnostics ?? {};
  const streams = (await probe(outputPath)).streams;
  const audio = streams.find(stream => stream.codec_type === 'audio');
  const audioDriftMs = Math.round(1000 * (Number(audio?.duration) - frames / 30));
  if (Number(streams.find(stream => stream.codec_type === 'video')?.nb_frames) !== frames || !(Math.abs(audioDriftMs) <= 34)) {
    throw new Error(`${name} 영상 또는 소리 길이가 원본과 다릅니다.`);
  }
  rows.push({ name, ms, bytes: (await stat(outputPath)).size, audioDriftMs, parts, encodedParts, copiedParts, reusedMovie, audioEncoder, videoEncoder });
}
try {
  if (process.argv.includes('--ingest')) {
    const imported = await benchmarkImport(sourcePath, work);
    if (imported.asset.durationFrames !== frames) throw new Error('30fps 변환 후 길이가 달라졌습니다.');
    importMs = imported.importMs;
    versionPath = imported.previewPath;
    Object.assign(asset, imported.asset);
    Object.assign(files, imported.files);
  }
  await writeFile(effect.path, Buffer.from(soundEffectWav('pop')));
  await measure('효과음만 추가', [effect]);
  await measure('화면 덮기', [cover]);
  await measure('덮은 영상에 효과음 추가', [cover, effect]);
  await measure('덮은 영상 한 프레임 이동', [{ ...cover, frameIn: at + 1, frameOut: at + 61 }, effect]);
  await measure('원본 음량만 수정', [{ ...cover, frameIn: at + 1, frameOut: at + 61 }, effect],
    [{ id: 'volume', type: 'audio', params: { volume: 0.25 }, sourceRanges: [{ frameIn: 15, frameOut: 45 }] }]);
  console.log(JSON.stringify({ frames, size: [asset.width, asset.height], importMs, rows }, null, 2));
} finally { await rm(work, { recursive: true, force: true }); }
