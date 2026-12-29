import { availableParallelism } from 'node:os';
import { checkCancellation, ffmpegPath, run } from './media-process.mjs';

let tool;
/** Streams written with a different FFmpeg version need not join cleanly. */
export function toolVersion() {
  return tool ??= run(ffmpegPath, ['-version'], { timeout: 30_000 })
    .then(text => text.split('\n')[0], error => { tool = undefined; throw error; });
}

export const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p'];
export const NVENC = ['-c:v', 'h264_nvenc', '-preset', 'p2', '-rc', 'vbr', '-cq', '24', '-b:v', '0', '-bf', '2', '-pix_fmt', 'yuv420p'];
export const AAC = ['-c:a', 'aac', '-b:a', '192k'];
const FULL_HD = 1920 * 1080;

/** Hardware is opt-in. Small pictures rarely recover the cost of starting a GPU session. */
export function videoEncoder({ width, height }, preference = process.env.VI_VIDEO_ENCODER) {
  return preference === 'nvenc' && width * height >= 1280 * 720 ? NVENC : X264;
}

export function encodingBudget(asset, encoder, mostAtOnce) {
  const cores = availableParallelism(), hardware = encoder === NVENC;
  const bySize = Math.round(6 / Math.max(1, asset.width * asset.height / FULL_HD));
  const limit = Math.min(hardware ? 6 : 3, Math.ceil(cores / 2), bySize);
  const parallel = Math.max(1, mostAtOnce ?? limit);
  return {
    parallel,
    decode: Math.max(1, Math.min(hardware ? 3 : 5, Math.ceil(cores / parallel))),
    filters: hardware ? 1 : 2,
    encode: hardware ? 1 : cores,
  };
}

export function audioEncoder() {
  return process.platform === 'win32' && process.env.VI_AUDIO_ENCODER === 'aac_mf' ? 'aac_mf' : 'aac';
}

/** Keep the MP4 index at the front. For substantial 30 fps exports, reserve
 * room for the video and AAC sample tables to avoid shifting the entire file.
 * An unusual packet layout can outgrow the estimate. Only then retry. */
export async function writeIndexedMp4({ asset, durationFrames, signal }, write) {
  const standard = ['-movflags', '+faststart'];
  if (asset.width * asset.height < 1280 * 720 || durationFrames < 600 || durationFrames > 18_000) {
    return write(standard);
  }
  try {
    return await write(['-moov_size', String(16_384 + durationFrames * 40)]);
  } catch (error) {
    checkCancellation(signal);
    if (!/moov atom|moov_size/i.test(error.message)) throw error;
    return write(standard);
  }
}

/** Media Foundation outputs whole 1024-sample AAC packets. Supply one silent
 * priming packet, start it before zero, and give the last packet its actual
 * duration. Otherwise the first attack or the tail of a short effect is lost. */
export function audioOutput(label, frames, codec) {
  if (codec !== 'aac_mf') return { filters: [], args: ['-map', `[${label}]`, '-t', String(frames / 30), ...AAC] };
  const samples = frames * 1600, padded = Math.ceil(samples / 1024) * 1024;
  // concat and amix can leave different time bases. Recount samples so the
  // priming offset is exactly one packet for a mixed soundtrack as well.
  const filter = `[${label}]aresample=48000,apad=whole_len=${padded},atrim=end_sample=${padded},adelay=1024S:all=1,asettb=1/48000,asetpts=N-1024[aacout]`;
  return {
    filters: [filter],
    args: ['-map', '[aacout]', '-c:a', codec, '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-bsf:a', `setts=duration=min(1024\\,${samples}-PTS)`, '-movie_timescale', '48000'],
  };
}

/** Retry an unavailable local encoder without making cancellation start more work. */
export async function withFallback(preferred, standard, signal, write) {
  checkCancellation(signal);
  try { return await write(preferred); }
  catch (error) {
    checkCancellation(signal);
    if (preferred === standard || error.name === 'AbortError' || ['EACCES', 'ENOENT', 'ENOSPC', 'EROFS'].includes(error.code)) throw error;
    return write(standard);
  }
}
