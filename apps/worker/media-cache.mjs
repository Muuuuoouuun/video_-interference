import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, rename, rm, stat } from 'node:fs/promises';
import { checkCancellation } from './media-process.mjs';

const metadata = new Map(), movies = new Map();

function remember(cache, key, value, limit) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete(cache.keys().next().value);
}

export async function identity(path) {
  const { size, mtimeMs, ctimeMs, ino } = await stat(path);
  return JSON.stringify([path, size, mtimeMs, ctimeMs, ino]);
}

/** Only completed reads are shared. Canceling one job must not poison another job's probe. */
export async function cachedRead(key, read) {
  if (metadata.has(key)) return metadata.get(key);
  const result = await read();
  remember(metadata, key, result, 96);
  return result;
}

export async function publish(path, signal, write) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await write(temp);
    checkCancellation(signal);
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/** Remember a verified export without retaining an extra file or linking two snapshots. */
export async function rememberMovie(key, path) {
  remember(movies, key, { path, stamp: await identity(path) }, 24);
}

export async function reuseMovie(key, outputPath, signal) {
  const entry = movies.get(key);
  if (!entry) return false;
  const { path, stamp } = entry;
  try {
    checkCancellation(signal);
    if (await identity(path) !== stamp) { movies.delete(key); return false; }
    if (path === outputPath) return true;
    await publish(outputPath, signal, async temp => {
      await copyFile(path, temp, constants.COPYFILE_FICLONE);
      if (await identity(path) !== stamp) throw new Error('복사 중에 이전 영상 파일이 바뀌었습니다.');
    });
    await rememberMovie(key, outputPath);
    return true;
  } catch {
    checkCancellation(signal);
    movies.delete(key);
    return false;
  }
}
