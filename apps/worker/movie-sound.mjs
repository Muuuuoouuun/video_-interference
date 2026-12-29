import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { ffmpegPath, run } from './media-process.mjs';

/**
 * FFmpeg's encoder looks for its level from where it is told to begin. From this one it is there after a moment; from
 * its own it needed up to ten seconds with music, and a movie of pieces has many beginnings.
 */
export const MOVIE_SOUND = ['-c:a', 'aac', '-b:a', '192k', '-global_quality:a', '10'];
/** Samples as they come from the mixer: 48 kHz, two channels of 32 bit. */
const RAW = ['-f', 'f32le', '-ar', '48000', '-ac', '2'], BYTES = 8;
/** AAC packs 1024 samples at a time. */
const PACKET = 1024;
/** Fifteen seconds. Shorter pieces would spend more on their run-in, longer ones encode more than what changed. */
const PIECE = 703;
/**
 * An encoder hears two seconds in front of its piece. From then on it is as close to the original as one that began
 * with the movie (measured with voice, music and both: 1 dB closer on average, 3 dB further off at worst).
 */
const RUN_IN = 96;
/** It looks a little ahead, so a piece gets some packets of the next one that are thrown away again. */
const AHEAD = 3;
/** The mixer may be this much shorter than the pictures; the rest is silence. */
const MISSING = 4800;

export const isKept = async path => { try { const now = new Date(); await utimes(path, now, now); return true; } catch { return false; } };

/**
 * Pieces of `samples` samples, as packets `from`–`to` of the whole. The first packet of a sound only starts the
 * decoder, so there is one more than the samples fill. Edges stay where they are when the end moves.
 */
export function soundPieces(samples) {
  const packets = Math.ceil(samples / PACKET) + 1, count = Math.max(1, Math.ceil(packets / PIECE - 1 / 3));
  return Array.from({ length: count }, (_, index) => {
    const from = index * PIECE, to = index === count - 1 ? packets : from + PIECE, first = Math.max(0, from - RUN_IN);
    return { from, to, first, start: first * PACKET, end: Math.min(samples, (to + AHEAD) * PACKET) };
  });
}

const listOf = ({ key, directory }) => join(directory, `${key}.json`);
/** The pieces as `joinMovie` takes them, and the names of the files in use. */
const answer = (list, { key, directory }) => ({ sound: list.map(({ name, from, to }) => ({ path: join(directory, name), from, to })), names: [`${key}.json`, ...list.map(piece => piece.name)] });

/** A sound with this key when all of it was made before, or null. */
export async function keptSound({ key, directory }) {
  const path = listOf({ key, directory }), list = await isKept(path) && await readFile(path, 'utf8').then(JSON.parse, () => null);
  return list && (await Promise.all(list.map(piece => isKept(join(directory, piece.name))))).every(Boolean) ? answer(list, { key, directory }) : null;
}

/**
 * Mixes a sound once and encodes it in pieces side by side. A piece is named after the very samples it was made from,
 * so after a change only what sounds different is encoded again. `key` names everything the mix depends on: with the
 * same key nothing is even mixed. `tool` is the FFmpeg in use, whose streams may not join with those of another one.
 */
export async function writeSound({ args, filters, label, samples, key, tool, directory, atOnce = availableParallelism(), quiet = true, onStart, onProgress, signal }) {
  const known = await keptSound({ key, directory });
  if (known) return { ...known, encoded: 0 };

  const pieces = soundPieces(samples), listPath = listOf({ key, directory }), encoding = new Set(), controller = new AbortController();
  const stop = () => controller.abort(signal.reason);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  let position = 0, done = 0, encoded = 0;
  const finish = piece => {
    const task = encode(piece).then(() => { done++; onProgress?.(done / pieces.length); }).finally(() => encoding.delete(task));
    // The first failure stops the mixer and the other encoders; it is thrown once all of them have ended.
    task.catch(error => controller.abort(error)); encoding.add(task);
  };
  const encode = async piece => {
    const input = piece.samples, name = `${createHash('sha256').update(JSON.stringify([tool, MOVIE_SOUND, RAW])).update(input).digest('hex')}.m4a`, path = join(directory, name);
    piece.samples = null; piece.name = name;
    if (await isKept(path)) return;
    const partial = `${path}.${randomUUID()}.tmp`;
    try {
      await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...RAW, '-i', 'pipe:0', ...MOVIE_SOUND, '-f', 'mp4', partial], { input, onStart, quiet, signal: controller.signal });
      await rename(partial, path); encoded++;
    } catch (error) { await rm(partial, { force: true }); throw error; }
  };
  const take = chunk => {
    const start = position, end = position += chunk.length;
    for (const piece of pieces) {
      const from = piece.start * BYTES, to = piece.end * BYTES;
      if (to <= start || piece.full) continue; if (from >= end) break;
      piece.samples ??= Buffer.alloc(to - from);
      chunk.copy(piece.samples, Math.max(0, start - from), Math.max(0, from - start), Math.min(chunk.length, to - start));
      if (to <= end) { piece.full = true; finish(piece); }
    }
    // The mixer is much quicker than the encoders and waits for them, so ten minutes are never in memory at once.
    return encoding.size >= atOnce ? Promise.race(encoding).catch(() => {}) : undefined;
  };
  try {
    await run(ffmpegPath, ['-hide_banner', '-loglevel', 'error', ...args, '-filter_complex', filters.join(';'), '-map', `[${label}]`, '-vn', ...RAW, 'pipe:1'], { onOutput: take, onStart, quiet, signal: controller.signal });
    if (position < (samples - MISSING) * BYTES) throw new Error(`소리의 길이가 맞지 않습니다: 예상 ${samples}, 실제 ${position / BYTES}`);
    for (const piece of pieces) if (!piece.full) { piece.samples ??= Buffer.alloc((piece.end - piece.start) * BYTES); piece.full = true; finish(piece); }
    await Promise.all(encoding); controller.signal.throwIfAborted();
  } catch (error) {
    controller.abort(error); await Promise.allSettled(encoding);
    throw signal?.aborted ? error : controller.signal.reason ?? error;
  } finally { signal?.removeEventListener('abort', stop); }
  // Packets are counted from the start of the piece's own file.
  const list = pieces.map(({ name, first, from, to }) => ({ name, from: from - first, to: to - first })), partial = `${listPath}.${randomUUID()}.tmp`;
  await writeFile(partial, JSON.stringify(list)); await rename(partial, listPath);
  return { ...answer(list, { key, directory }), encoded };
}
