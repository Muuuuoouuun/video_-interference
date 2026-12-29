import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { clipGraph, clipPlace, openSequence, shownDuring } from './clip-graph.mjs';
import { checkCancellation, checkLength, ffmpegPath, ffprobePath, run, verifyWrittenFrames } from './media-process.mjs';
import { audioEncoder, audioOutput, encodingBudget, toolVersion, videoEncoder, withFallback, writeIndexedMp4, X264 } from './encoding.mjs';
import { cachedRead, identity, publish, rememberMovie, reuseMovie } from './media-cache.mjs';
import { originalGainRanges } from '../../packages/core/timeline-clips.mjs';
import { movieParts, withinPart } from './movie-parts.mjs';
import { canCopyPart, copyReviewPart, reviewForParts, splitForReview } from './review-stream.mjs';
import { mapLimit } from './parallel.mjs';

const FPS = 30, RENDERER = 'movie-parts-v2', MIXER = 'audio-v3';
const PORTABLE = { video: X264, audio: 'aac' };
/** Parts of earlier exports are kept up to this size, the latest first. */
const KEPT_BYTES = 2_000_000_000;
/** Reading starts this many seconds early. The picture shown at a frame may have begun a little before it. */
const LEAD = 0.2;
/** Up to here, reading a file from its start is as quick as looking for the place. */
const NEAR_START = 60;

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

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
function openPictures(path, { unit }, zero, from, to, input, threads) {
  const seek = from > NEAR_START ? ['-seek_timestamp', '1', '-noaccurate_seek', '-ss', (zero * unit + from / FPS - LEAD).toFixed(6)] : [];
  return { args: [...seek, '-threads', String(threads), '-i', path], filter: `[${input}:v:0]setpts=PTS-(${zero}),fps=${FPS},trim=start_pts=${from}:end_pts=${to}` };
}

/** One scene of a part. Every picture of a sped scene gets the step it is shown at; the newest one of a step stays. */
function sceneTiming(scene, isLast) {
  if (scene.speed === 1) return `setpts=PTS-${scene.from}${isLast ? `,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${scene.frames}` : ''}`;
  return `setpts='max(0,trunc((PTS-${scene.origin})/${scene.speed})-${scene.step})',fps=${FPS},tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${scene.frames}`;
}

/** Everything that decides how a part looks, and nothing about where it stands in the video. */
function partRecipe(part, { asset, source, graphics, clips, encoder }) {
  return {
    renderer: RENDERER, encoder, size: [asset.width, asset.height], frames: part.frames,
    source: source.identity, scenes: part.scenes, review: part.reviewStamp,
    graphics: part.graphics.map(({ graphic, ranges }) => [graphics[graphic].key, graphics[graphic].x, graphics[graphic].y, ranges]),
    clips: part.clips.map(({ clip, from, range }) => [clips[clip].identity, clips[clip].region, from, range, ...(clips[clip].fit ? [clips[clip].fit] : [])]),
  };
}

async function encodePart(part, { asset, source, graphics, clips, encoder, budget }, signal, onProgress) {
  const { frames, scenes, gap } = part, size = `scale=${asset.width}:${asset.height},setsar=1`, filters = [];
  const from = gap ? 0 : Math.min(...scenes.map(scene => scene.from)), to = gap ? 1 : Math.max(...scenes.map(scene => scene.to));
  const opened = openPictures(source.path, source.clock, source.clock.first, from, to, 0, budget.decode), args = [...opened.args];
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
    const { path: video, clock, region, fit } = clips[clip], length = range.frameOut - range.frameIn, next = `v${input}`;
    const { scale, position } = clipPlace(region, asset, fit), laid = openPictures(video, clock, clock.begins, first, first + length, input, budget.decode);
    args.push(...laid.args);
    filters.push(`${laid.filter},setpts=PTS-${first},${scale},tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${length},setpts=PTS+${range.frameIn}[c${input}]`);
    filters.push(`[${picture}][c${input}]overlay=${position}:enable='${shownDuring(range)}':eof_action=pass[${next}]`);
    picture = next; input++;
  }
  await publish(part.path, signal, async partial => {
    const report = await run(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error', '-copyts', '-filter_complex_threads', String(budget.filters),
      ...args, '-filter_complex', filters.join(';'), '-map', `[${picture}]`, '-an', '-frames:v', String(frames),
      ...encoder, '-threads', String(budget.encode), '-progress', 'pipe:1', '-nostats', '-f', 'mp4', partial,
    ], { durationSeconds: frames / FPS, onProgress, quiet: true, signal });
    verifyWrittenFrames(report, frames);
  });
}

/** Keeping the whole soundtrack on one sample clock avoids clicks between scenes. */
async function encodeSound({ sound, timelineMap, sequence, clips }, path, codec, signal) {
  const opened = openSequence(sequence, { video: null, audio: 'outa' });
  const graph = clipGraph(clips, { durationFrames: sequence.frames, firstInput: 1, video: null, audio: opened.audio });
  const output = audioOutput(graph.audio, sequence.frames, codec);
  const filters = [...sound.filters(timelineMap), ...opened.filters, ...graph.filters, ...output.filters];
  await publish(path, signal, partial => run(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error', ...sound.input, ...graph.args,
    '-filter_complex', filters.join(';'), '-vn', ...output.args, '-f', 'mp4', partial,
  ], { quiet: true, signal }));
}

const isKept = async path => { try { const now = new Date(); await utimes(path, now, now); return true; } catch { return false; } };

/** Removes the parts that were not used for the longest time, and what an interrupted export left behind. */
async function tidy(directory, used) {
  const files = await mapLimit(await readdir(directory), 12, async name => {
    try {
      const { size, mtimeMs } = await stat(join(directory, name));
      return { name, size, age: Date.now() - mtimeMs };
    } catch { return null; }
  });
  let room = KEPT_BYTES;
  for (const file of files.filter(Boolean).sort((left, right) => left.age - right.age)) {
    const isPart = /^[0-9a-f]{64}\.(mp4|m4a)$/.test(file.name);
    if (used.has(file.name)) room -= file.size;
    else if (isPart ? (room -= file.size) < 0 : file.age > 3_600_000) await rm(join(directory, file.name), { force: true });
  }
}

/** The thumbnail and the first export both need the original's first few
 * frames. Read the clock alongside the thumbnail and recheck identity on use. */
export async function pictureInput(path, signal) {
  const stamp = await identity(path);
  const clock = await cachedRead(`clock:${stamp}`, () => pictureClock(path, { signal }));
  return { path, identity: stamp, clock };
}

/** Read each distinct input once. Audio-only clips never need a picture probe. */
async function movieInputs({ sourcePath, clips, signal }) {
  const shown = clips.filter(item => item.kind === 'video');
  const videos = new Set([sourcePath, ...shown.map(item => item.path)]);
  const paths = [...new Set([...videos, ...clips.map(item => item.path)])];
  const files = await mapLimit(paths, 3, async (path, _, taskSignal) => {
    const input = videos.has(path) ? await pictureInput(path, taskSignal) : { path, identity: await identity(path) };
    return [path, input];
  }, signal);
  const inputs = new Map(files);
  if ([...videos].some(path => !inputs.get(path).clock)) return null;
  return {
    source: inputs.get(sourcePath),
    clips: shown.map(clip => ({ ...clip, ...inputs.get(clip.path) })),
    soundSources: clips.filter(clip => clip.hasAudio && clip.volume > 0).map(clip => [
      inputs.get(clip.path).identity, clip.trimIn, clip.frameIn, clip.frameOut, clip.volume, clip.fadeIn, clip.fadeOut, clip.channels,
    ]),
  };
}

// A volume edit splits the timeline without changing the picture. Coalesce
// adjacent, unretimed pictures before hashing and encoding the part.
function pictureScenes(scenes) {
  if (scenes.length < 2) return scenes;
  const joined = [];
  for (const scene of scenes) {
    const last = joined.at(-1);
    if (scene.speed === 1 && last?.speed === 1 && last.to === scene.from) {
      last.to = scene.to;
      last.frames += scene.frames;
    } else joined.push({ ...scene });
  }
  return joined;
}

function placePart(part, context) {
  const { start, frames, frameIn } = part;
  const graphics = part.gap ? [] : context.graphics.flatMap(({ ranges }, graphic) => {
    const inside = ranges.map(range => withinPart(range, frameIn, frames)).filter(Boolean);
    return inside.length ? [{ graphic, ranges: inside }] : [];
  });
  const clips = context.clips.flatMap((clip, index) => {
    const range = withinPart(clip, start, frames);
    return range ? [{ clip: index, from: clip.trimIn + Math.max(0, start - clip.frameIn), range }] : [];
  });
  const placed = { ...part, scenes: pictureScenes(part.scenes), graphics, clips };
  if (canCopyPart(placed, context.review)) placed.reviewStamp = context.review.stamp;
  const name = `${digest([context.version, partRecipe(placed, context)])}.mp4`;
  return { ...placed, name, path: join(context.directory, name) };
}

function soundtrackName(plan, context, codec) {
  const { sequence, timelineMap, clips, audioOffsetSeconds, asset } = plan;
  // Muted overlays only affect audio when they turn the original down. Moving
  // or trimming a silent picture must not invalidate an identical soundtrack.
  return digest([
    context.version, MIXER, codec, sequence.frames, asset.hasAudio ? context.source.identity : null,
    audioOffsetSeconds, timelineMap, sequence.gaps.map(({ start, length }) => [start, length]),
    originalGainRanges(clips), context.soundSources,
  ]) + '.m4a';
}

async function encodeMissing(plan, context, parts, soundPath, codec) {
  const unique = [...new Map(parts.map(part => [part.name, part])).values()];
  const kept = await mapLimit(unique, 12, part => isKept(part.path), plan.signal);
  // Put the longest encodes first so short passthrough copies can finish
  // while those encoders run. Output order still follows the original plan.
  const cost = part => part.reviewStamp ? 0 : part.frames;
  const missing = unique.filter((_, i) => !kept[i]).sort((a, b) => cost(b) - cost(a));
  const totalFrames = missing.reduce((sum, part) => sum + part.frames, 0);
  let completed = 0, copiedFrames = 0, copiedParts = 0;
  const pictures = signal => mapLimit(missing, context.budget.parallel, async (part, _, partSignal) => {
    let previous = 0;
    function report(share) {
      if (share <= previous) return;
      completed += (share - previous) * part.frames;
      previous = share;
      plan.onProgress?.(0.97 * completed / totalFrames);
    }
    if (part.reviewStamp) {
      await copyReviewPart(part, context.review, partSignal);
      copiedFrames += part.frames;
      copiedParts++;
    } else await encodePart(part, context, partSignal, report);
    report(1);
  }, signal);
  const audio = async signal => {
    if (!await isKept(soundPath)) await encodeSound(plan, soundPath, codec, signal);
  };
  // The first failure cancels both queues and waits for their native processes.
  await mapLimit([pictures, audio], 2, (task, _, signal) => task(signal), plan.signal);
  return { encodedParts: missing.length - copiedParts, encodedFrames: totalFrames - copiedFrames, copiedParts, copiedFrames };
}

async function joinMovie(plan, parts, soundPath) {
  const { directory, outputPath, signal } = plan;
  const list = join(directory, `${randomUUID()}.txt`);
  try {
    const lines = parts.flatMap(part => [`file ${part.name}`, `duration ${(part.frames / FPS).toFixed(6)}`]);
    await writeFile(list, ['ffconcat version 1.0', ...lines, ''].join('\n'));
    // One-frame parts have a different reorder delay. Keep presentation order
    // but give all packets one continuous decode clock, including at joins.
    const tick = `(TB*${FPS})`;
    const timestamps = `setts=pts=round(PTS*${tick})/${tick}:dts=(N-2)/${tick}:duration=1/${tick}`;
    await writeIndexedMp4(plan, index => run(ffmpegPath, [
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-i', list, '-i', soundPath,
      '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-bsf:v', timestamps,
      '-movie_timescale', '48000', ...index, '-f', 'mp4', outputPath,
    ], { signal }));
  } finally { await rm(list, { force: true }); }
}

async function assemble(plan, inputs, version, { video, audio }) {
  const { asset, directory, outputPath, signal, graphics, timelineMap, sequence } = plan;
  const budget = encodingBudget(asset, video, plan.mostAtOnce);
  const review = await reviewForParts(plan.file, inputs.source.identity, asset, version, video);
  const context = { ...inputs, asset, graphics, version, directory, encoder: video, budget, review };
  const parts = movieParts(timelineMap, sequence).flatMap(part => {
    const placed = placePart(part, context), split = splitForReview(placed, review);
    return split ? split.map(piece => placePart(piece, context)) : [placed];
  });
  const soundName = soundtrackName(plan, context, audio), soundPath = join(directory, soundName);
  const names = [...parts.map(part => part.name), soundName], key = digest([directory, names]);
  const reusedMovie = await reuseMovie(key, outputPath, signal);
  let work = { encodedParts: 0, encodedFrames: 0, copiedParts: 0, copiedFrames: 0 };
  if (!reusedMovie) {
    work = await encodeMissing(plan, context, parts, soundPath, audio);
    await joinMovie(plan, parts, soundPath);
    await checkLength(plan);
    checkCancellation(signal);
    await rememberMovie(key, outputPath);
  }
  plan.onProgress?.(0.99);
  await tidy(directory, new Set(names)).catch(() => {});
  return { parts: parts.length, ...work, reusedMovie, videoEncoder: video[1], audioEncoder: audio };
}

/** A job always uses one video codec and profile across its parts. Unsupported
 * hardware retries as a complete software plan, never a mixture of streams. */
export async function writeMovie(plan) {
  const [inputs, version] = await Promise.all([movieInputs(plan), toolVersion()]);
  if (!inputs) return null;
  await mkdir(plan.directory, { recursive: true });
  const video = videoEncoder(plan.asset), audio = audioEncoder();
  const profile = video === X264 && audio === 'aac' ? PORTABLE : { video, audio };
  return withFallback(profile, PORTABLE, plan.signal, choice => assemble(plan, inputs, version, choice));
}
