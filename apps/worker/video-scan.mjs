import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { SILENT } from '../../packages/core/silence.mjs';
import { ffmpegPath, run } from './engine.mjs';
import { storedSceneCuts } from './overview.mjs';

/** 16 kHz keeps the hiss at the end of words, which a lower rate would take for silence. */
const RATE = 16_000, FPS = 30, METHOD = 'rms-highpass-100hz-16khz-v1';

/** Decodes the sound once and keeps one loudness per frame, in whole decibels below full scale. */
export async function measureSoundLevels(videoPath, durationFrames, { signal } = {}) {
  const levels = new Array(durationFrames).fill(SILENT), edge = frame => Math.round(frame * RATE / FPS);
  let frame = 0, sample = 0, sum = 0, spare = null;
  const close = () => { if (frame < durationFrames) levels[frame] = Math.max(SILENT, Math.round(10 * Math.log10(sum / (edge(frame + 1) - edge(frame)) || 1e-12))); frame++; sum = 0; };
  await run(ffmpegPath, ['-hide_banner', '-loglevel', 'error', '-i', videoPath, '-map', '0:a:0', '-af', 'highpass=f=100', '-ac', '1', '-ar', String(RATE), '-t', String(durationFrames / FPS), '-f', 's16le', '-'], {
    signal, timeout: 120_000, onOutput: chunk => {
      // A chunk can end in the middle of a sample.
      const bytes = spare ? Buffer.concat([spare, chunk]) : chunk, whole = bytes.length - bytes.length % 2;
      for (let at = 0; at < whole; at += 2) { const value = bytes.readInt16LE(at) / 32768; sum += value * value; if (++sample === edge(frame + 1)) close(); }
      spare = whole < bytes.length ? bytes.subarray(whole) : null;
    },
  });
  if (sum > 0) close();
  return levels;
}

/** Levels of one unchanged file are measured once and kept beside the project; a reader that may not write there says so with `keep`. */
export async function soundLevels({ videoPath, durationFrames, directory, signal, keep = true }) {
  const source = await stat(videoPath), key = createHash('sha256').update(JSON.stringify({ method: METHOD, durationFrames, path: resolve(videoPath), size: source.size, modified: source.mtimeMs, changed: source.ctimeMs })).digest('hex'), path = join(directory, `${key}.json`);
  try { const levels = JSON.parse(await readFile(path, 'utf8')); if (Array.isArray(levels) && levels.length === durationFrames) return levels; } catch { /* Not measured yet. */ }
  const levels = await measureSoundLevels(videoPath, durationFrames, { signal }), partial = `${path}.${randomUUID()}`;
  if (!keep) return levels;
  await mkdir(directory, { recursive: true });
  try { await writeFile(partial, JSON.stringify(levels)); await rename(partial, path); } finally { await rm(partial, { force: true }); }
  return levels;
}

/** What can be told about the original by measuring it here: how loud each frame is, and where the picture changes. */
export async function scanVideo({ data, storage, keep }) {
  const { asset } = data.state, { durationFrames } = asset, videoPath = data.files[asset.mediaUrl.split('/').at(-1)]?.path;
  if (!videoPath) throw Object.assign(new Error('이 영상의 파일을 찾지 못했습니다.'), { status: 404 });
  const [levels, cuts] = await Promise.all([asset.hasAudio ? soundLevels({ videoPath, durationFrames, directory: join(storage, 'sound'), keep }) : null, storedSceneCuts({ videoPath, durationFrames, directory: join(storage, 'overviews') })]);
  return { assetId: asset.id, durationFrames, fps: 30, levels, cuts };
}
