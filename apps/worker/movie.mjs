import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { clipGraph, clipPlace, openSequence, shownDuring } from './clip-graph.mjs';
import { ffmpegPath, ffprobePath, run } from './media-process.mjs';
import { movieParts, withinPart } from './movie-parts.mjs';
import { mapLimit } from './parallel.mjs';

const FPS = 30, RENDERER = 'movie-parts-v1';
export const MOVIE_ENCODER = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p'];
export const MOVIE_SOUND = ['-c:a', 'aac', '-b:a', '192k'];
/** Parts of earlier exports are kept up to this size, the latest first. */
const KEPT_BYTES = 2_000_000_000;
/** Reading starts this many seconds early. The picture shown at a frame may have begun a little before it. */
const LEAD = 0.2;
/** Up to here, reading a file from its start is as quick as looking for the place. */
const NEAR_START = 60;
/** One encoder needs about 400 MB for pictures of this size. Larger ones take more, so fewer run side by side. */
const FULL_HD = 1920 * 1080;

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identity = async path => { const { size, mtimeMs } = await stat(path); return [path, size, mtimeMs]; };

/** An FFmpeg of another version may write a stream that does not join with older parts. */
let tool;
const toolVersion = () => tool ??= run(ffmpegPath, ['-version'], { timeout: 30_000 }).then(text => text.split('\n')[0], error => { tool = undefined; throw error; });

/**
 * The time units of a file's picture track and where its first picture stands in them. With it a picture has the same
 * number wherever reading begins. Null when the container has no index that leads exactly to a time.
 */
export async function pictureClock(path, { signal } = {}) {
  for (const packets of [16, 600]) {
    const { format, streams, frames } = JSON.parse(await run(ffprobePath, ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', `%+#${packets}`, '-show_entries', 'format=format_name,start_time:stream=time_base:frame=best_effort_timestamp', '-of', 'json', path], { timeout: 60_000, signal }));
    const [numerator, denominator] = String(streams?.[0]?.time_base).split('/').map(Number), first = frames?.[0]?.best_effort_timestamp;
    if (!/\b(mov|mp4|matroska|webm)\b/.test(String(format?.format_name)) || !numerator || !denominator) return null;
    if (Number.isSafeInteger(first)) return { first, unit: numerator / denominator, begins: Math.round((Number(format.start_time) || 0) * denominator / numerator) };
  }
  return null;
}

/** Reads canonical pictures `from`–`to`. They come out numbered as if the file was read from its very start. */
function openPictures(path, { unit }, zero, from, to, input) {
  const seek = from > NEAR_START ? ['-seek_timestamp', '1', '-noaccurate_seek', '-ss', (zero * unit + from / FPS - LEAD).toFixed(6)] : [];
  return { args: [...seek, '-i', path], filter: `[${input}:v:0]setpts=PTS-(${zero}),fps=${FPS},trim=start_pts=${from}:end_pts=${to}` };
}

/** One scene of a part. Every picture of a sped scene gets the step it is shown at; the newest one of a step stays. */
function sceneTiming(scene, isLast) {
  if (scene.speed === 1) return `setpts=PTS-${scene.from}${isLast ? `,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${scene.frames}` : ''}`;
  return `setpts='max(0,trunc((PTS-${scene.origin})/${scene.speed})-${scene.step})',fps=${FPS},tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${scene.frames}`;
}

/** Everything that decides how a part looks, and nothing about where it stands in the video. */
function partRecipe(part, { asset, source, graphics, clips }) {
  return {
    renderer: RENDERER, encoder: MOVIE_ENCODER, size: [asset.width, asset.height], frames: part.frames,
    source: source.identity, scenes: part.scenes,
    graphics: part.graphics.map(({ graphic, ranges }) => [graphics[graphic].key, graphics[graphic].x, graphics[graphic].y, ranges]),
    clips: part.clips.map(({ clip, from, range }) => [clips[clip].identity, clips[clip].region, from, range]),
  };
}

async function encodePart(part, { asset, source, graphics, clips, path, threads, signal, onProgress }) {
  const { frames, scenes, gap } = part, size = `scale=${asset.width}:${asset.height},setsar=1`, filters = [];
  const from = gap ? 0 : Math.min(...scenes.map(scene => scene.from)), to = gap ? 1 : Math.max(...scenes.map(scene => scene.to));
  const opened = openPictures(source.path, source.clock, source.clock.first, from, to, 0), args = [...opened.args];
  // Black is painted over a picture of the original, so an inserted stretch has its colour properties too.
  if (gap) filters.push(`${opened.filter},${size},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${frames / FPS + 1},trim=end_frame=${frames},drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill[base]`);
  else {
    filters.push(`${opened.filter},${size}${scenes.length > 1 ? `,split=${scenes.length}` : ''}${scenes.map((_, index) => `[s${index}]`).join('')}`);
    scenes.forEach((scene, index) => filters.push(`[s${index}]trim=start_pts=${scene.from}:end_pts=${scene.to},${sceneTiming(scene, scene.to >= asset.durationFrames - 1)}[p${index}]`));
    filters.push(scenes.length > 1 ? `${scenes.map((_, index) => `[p${index}]`).join('')}concat=n=${scenes.length}:v=1:a=0,settb=1/${FPS}[base]` : `[p0]settb=1/${FPS}[base]`);
  }
  let input = 1, picture = 'base';
  for (const { graphic, ranges } of part.graphics) {
    const { path: image, x, y } = graphics[graphic], next = `v${input}`;
    args.push('-threads', '1', '-i', image);
    filters.push(`[${picture}][${input}:v:0]overlay=x=${x}:y=${y}:enable='${ranges.map(shownDuring).join('+')}':eof_action=repeat[${next}]`);
    picture = next; input++;
  }
  for (const { clip, from: first, range } of part.clips) {
    const { path: video, clock, region } = clips[clip], length = range.frameOut - range.frameIn, next = `v${input}`;
    const { scale, position } = clipPlace(region, asset), laid = openPictures(video, clock, clock.begins, first, first + length, input);
    args.push(...laid.args);
    filters.push(`${laid.filter},setpts=PTS-${first},${scale},tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${length},setpts=PTS+${range.frameIn}[c${input}]`);
    filters.push(`[${picture}][c${input}]overlay=${position}:enable='${shownDuring(range)}':eof_action=pass[${next}]`);
    picture = next; input++;
  }
  const partial = `${path}.${randomUUID()}.tmp`;
  try {
    const report = await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-copyts', ...args, '-filter_complex', filters.join(';'), '-map', `[${picture}]`, '-an', '-frames:v', String(frames), ...MOVIE_ENCODER, '-threads', String(threads), '-progress', 'pipe:1', '-nostats', '-f', 'mp4', partial], { durationSeconds: frames / FPS, onProgress, quiet: true, signal });
    const written = Number(report.match(/frame=\s*(\d+)(?![\s\S]*frame=)/)?.[1]);
    if (written !== frames) throw new Error(`영상 조각의 길이가 맞지 않습니다: 예상 ${frames}, 실제 ${written}`);
    await rename(partial, path);
  } catch (error) { await rm(partial, { force: true }); throw error; }
}

/** The whole sound in one go. It takes seconds, and scenes of any length join without a click. */
async function encodeSound({ sound, timelineMap, sequence, clips, frames, path, signal }) {
  const opened = openSequence(sequence, { video: null, audio: 'outa' }), graph = clipGraph(clips, { durationFrames: frames, firstInput: 1, video: null, audio: opened.audio });
  const partial = `${path}.${randomUUID()}.tmp`, filters = [...sound.filters(timelineMap), ...opened.filters, ...graph.filters];
  try {
    await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...sound.input, ...graph.args, '-filter_complex', filters.join(';'), '-map', `[${graph.audio}]`, '-vn', '-t', String(frames / FPS), ...MOVIE_SOUND, '-f', 'mp4', partial], { quiet: true, signal });
    await rename(partial, path);
  } catch (error) { await rm(partial, { force: true }); throw error; }
}

const isKept = async path => { try { const now = new Date(); await utimes(path, now, now); return true; } catch { return false; } };

/** Removes the parts that were not used for the longest time, and what an interrupted export left behind. */
async function tidy(directory, used) {
  const files = await Promise.all((await readdir(directory)).map(async name => { try { const { size, mtimeMs } = await stat(join(directory, name)); return { name, size, age: Date.now() - mtimeMs }; } catch { return null; } }));
  let room = KEPT_BYTES;
  for (const file of files.filter(Boolean).sort((left, right) => left.age - right.age)) {
    const isPart = /^[0-9a-f]{64}\.(mp4|m4a)$/.test(file.name);
    if (used.has(file.name)) room -= file.size;
    else if (isPart ? (room -= file.size) < 0 : file.age > 3_600_000) await rm(join(directory, file.name), { force: true });
  }
}

/**
 * Writes the finished MP4 from parts, several at a time. A part that was encoded before is used again as it is, so an
 * export after a small change only encodes what changed. Answers null when the original has to be read from its start.
 * `mostAtOnce` sets how many parts are encoded side by side; by default the number of cores decides.
 */
export async function writeMovie({ asset, sourcePath, timelineMap, sequence, graphics, clips, sound, directory, outputPath, mostAtOnce, onProgress, signal }) {
  const shown = clips.filter(clip => clip.kind === 'video');
  const [clock, version, ...laid] = await Promise.all([pictureClock(sourcePath, { signal }), toolVersion(), ...shown.map(clip => pictureClock(clip.path, { signal }))]);
  if (!clock || laid.some(item => !item)) return null;
  await mkdir(directory, { recursive: true });
  const context = {
    asset, graphics, source: { path: sourcePath, clock, identity: await identity(sourcePath) },
    clips: await Promise.all(shown.map(async (clip, index) => ({ ...clip, clock: laid[index], identity: await identity(clip.path) }))),
  };
  const parts = movieParts(timelineMap, sequence).map(part => {
    const { start, frames, frameIn } = part, placed = {
      ...part,
      graphics: part.gap ? [] : graphics.flatMap(({ ranges }, graphic) => { const inside = ranges.map(range => withinPart(range, frameIn, frames)).filter(Boolean); return inside.length ? [{ graphic, ranges: inside }] : []; }),
      clips: context.clips.flatMap((clip, index) => { const range = withinPart(clip, start, frames); return range ? [{ clip: index, from: clip.trimIn + Math.max(0, start - clip.frameIn), range }] : []; }),
    };
    const name = `${digest([version, partRecipe(placed, context)])}.mp4`;
    return { ...placed, name, path: join(directory, name) };
  });
  const frames = sequence.frames, soundName = `${digest([version, RENDERER, MOVIE_SOUND, frames, sound.key, timelineMap, sequence.gaps, await Promise.all(clips.map(async ({ path, trimIn, frameIn, frameOut, volume, originalVolume, fadeIn, fadeOut, hasAudio, channels }) => [await identity(path), trimIn, frameIn, frameOut, volume, originalVolume, fadeIn, fadeOut, hasAudio, channels]))])}.m4a`;

  // Two scenes can look the same, and then one file serves both.
  const missing = [];
  for (const part of new Map(parts.map(item => [item.name, item])).values()) if (!await isKept(part.path)) missing.push(part);
  const work = missing.reduce((sum, part) => sum + part.frames, 0), done = new Map();
  const report = (part, share) => { done.set(part, part.frames * share); onProgress?.(0.97 * [...done.values()].reduce((sum, value) => sum + value, 0) / work); };
  // Every part may use all cores: the last one is alone, and a first export then takes about as long as one run would.
  const cores = availableParallelism(), atOnce = Math.max(1, Math.min(missing.length, mostAtOnce ?? Math.min(Math.round(cores / 2), Math.round(6 / Math.max(1, asset.width * asset.height / FULL_HD)))));
  const controller = new AbortController(), stop = () => controller.abort(signal.reason);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  try {
    const soundPath = join(directory, soundName);
    const tasks = [
      mapLimit(missing, atOnce, async (part, _, partSignal) => { await encodePart(part, { ...context, path: part.path, threads: cores, signal: partSignal, onProgress: share => report(part, share) }); report(part, 1); }, controller.signal),
      isKept(soundPath).then(kept => kept || encodeSound({ sound, timelineMap, sequence, clips, frames, path: soundPath, signal: controller.signal })),
    ];
    // The first failure stops the other side; both have ended before anything is cleaned up.
    for (const task of tasks) task.catch(error => controller.abort(error));
    const failure = (await Promise.allSettled(tasks)).find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
  } finally { signal?.removeEventListener('abort', stop); }

  const list = join(directory, `${randomUUID()}.txt`);
  try {
    // Names without a folder are looked up beside the list, whatever its folder is called.
    await writeFile(list, ['ffconcat version 1.0', ...parts.flatMap(part => [`file ${part.name}`, `duration ${(part.frames / FPS).toFixed(6)}`]), ''].join('\n'));
    // Lengths in the list are rounded to microseconds; every picture goes back onto its exact frame.
    await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-i', list, '-i', join(directory, soundName), '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-bsf:v', `setts=${['pts', 'dts'].map(stamp => `${stamp}=round(${stamp.toUpperCase()}*TB*${FPS})/(TB*${FPS})`).join(':')}`, '-movflags', '+faststart', '-f', 'mp4', outputPath], { signal });
  } finally { await rm(list, { force: true }); }
  onProgress?.(0.99);
  await tidy(directory, new Set([...parts.map(part => part.name), soundName])).catch(() => {});
  return { parts: parts.length, encodedParts: missing.length, encodedFrames: work };
}
