import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { clipGraph, clipPlace, openSequence, shownDuring } from './clip-graph.mjs';
import { ffmpegPath, ffprobePath, run } from './media-process.mjs';
import { GROUP_FRAMES, movieGroups } from './movie-groups.mjs';
import { movieParts, withinPart } from './movie-parts.mjs';
import { isKept, keptSound, MOVIE_SOUND, writeSound } from './movie-sound.mjs';
import { joinMovie } from './mp4-join.mjs';
import { mapLimit, unlessAborted } from './parallel.mjs';

const FPS = 30, SOUND_RATE = 48_000, RENDERER = 'movie-parts-v2';
/** Closed groups of pictures at fixed places. Each can be taken out of a file on its own, and a player finds any picture quickly. */
export const MOVIE_ENCODER = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-g', String(GROUP_FRAMES), '-keyint_min', String(GROUP_FRAMES), '-sc_threshold', '0'];
/** Parts of earlier exports are kept up to this size, the latest first. */
const KEPT_BYTES = 2_000_000_000;
/** Reading starts this many seconds early. The picture shown at a frame may have begun a little before it. */
const LEAD = 0.2;
/** Up to here, reading a file from its start is as quick as looking for the place. */
const NEAR_START = 60;
/** One encoder needs about 400 MB for pictures of this size. Larger ones take more, so fewer run side by side. */
const FULL_HD = 1920 * 1080;
/** Parts with fewer pictures than this count as short. */
const SHORT = 90;
/** The sound of a picture takes about this share of the time its pixels take. It only matters for the progress shown. */
const SOUND_WORK = 0.04;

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
function partRecipe(part, { asset, source, graphics, clips, captionsOnTop }) {
  return {
    renderer: RENDERER, encoder: MOVIE_ENCODER, size: [asset.width, asset.height], frames: part.frames,
    source: source.identity, scenes: part.scenes,
    graphics: part.graphics.map(({ graphic, ranges }) => [graphics[graphic].key, graphics[graphic].x, graphics[graphic].y, ranges]),
    clips: part.clips.map(({ clip, from, range }) => clips[clip].picture ? [clips[clip].picture.key, clips[clip].picture.x, clips[clip].picture.y, range] : [clips[clip].identity, clips[clip].region, from, range]),
    ...(captionsOnTop && part.graphics.length && part.clips.length ? { captionsOnTop } : {}),
  };
}

async function encodePart(part, { asset, source, graphics, clips, captionsOnTop }, { threads, quiet = true, onStart, signal, onProgress }) {
  const { path, frames, scenes, gap } = part, size = `scale=${asset.width}:${asset.height},setsar=1`, filters = [];
  const from = gap ? 0 : Math.min(...scenes.map(scene => scene.from)), to = gap ? 1 : Math.max(...scenes.map(scene => scene.to));
  const opened = openPictures(source.path, source.clock, source.clock.first, from, to, 0), args = [...opened.args];
  // Black is painted over a picture of the original, so an inserted stretch has its colour properties too.
  if (gap) filters.push(`${opened.filter},${size},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${frames / FPS + 1},trim=end_frame=${frames},drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill[base]`);
  else {
    filters.push(`${opened.filter},${size}${scenes.length > 1 ? `,split=${scenes.length}` : ''}${scenes.map((_, index) => `[s${index}]`).join('')}`);
    scenes.forEach((scene, index) => filters.push(`[s${index}]trim=start_pts=${scene.from}:end_pts=${scene.to},${sceneTiming(scene, scene.to >= asset.durationFrames - 1)}[p${index}]`));
    // Joining takes a scene of a single picture for one that lasts two, and everything laid behind it would come late.
    filters.push(scenes.length > 1 ? `${scenes.map((_, index) => `[p${index}]`).join('')}concat=n=${scenes.length}:v=1:a=0,settb=1/${FPS},setpts=N[base]` : `[p0]settb=1/${FPS}[base]`);
  }
  let input = 1, picture = 'base';
  const layGraphic = ({ graphic, ranges }) => {
    const { path: image, x, y } = graphics[graphic], next = `v${input}`;
    args.push('-threads', '1', '-i', image);
    filters.push(`[${picture}][${input}:v:0]overlay=x=${x}:y=${y}:enable='${ranges.map(shownDuring).join('+')}':eof_action=repeat[${next}]`);
    picture = next; input++;
  };
  const layClip = ({ clip, from: first, range }) => {
    const { path: video, clock, region, picture: image } = clips[clip], length = range.frameOut - range.frameIn, next = `v${input}`;
    if (image) {
      args.push('-threads', '1', '-i', image.path);
      filters.push(`[${picture}][${input}:v:0]overlay=x=${image.x}:y=${image.y}:enable='${shownDuring(range)}':eof_action=repeat[${next}]`);
      picture = next; input++; return;
    }
    const { scale, position } = clipPlace(region, asset), laid = openPictures(video, clock, clock.begins, first, first + length, input);
    args.push(...laid.args);
    filters.push(`${laid.filter},setpts=PTS-${first},${scale},tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${length},setpts=PTS+${range.frameIn}[c${input}]`);
    filters.push(`[${picture}][c${input}]overlay=${position}:enable='${shownDuring(range)}':eof_action=pass[${next}]`);
    picture = next; input++;
  };
  if (captionsOnTop) { part.clips.forEach(layClip); part.graphics.forEach(layGraphic); } else { part.graphics.forEach(layGraphic); part.clips.forEach(layClip); }
  const partial = `${path}.${randomUUID()}.tmp`;
  try {
    const report = await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-copyts', ...args, '-filter_complex', filters.join(';'), '-map', `[${picture}]`, '-an', '-frames:v', String(frames), ...MOVIE_ENCODER, '-threads', String(threads), '-progress', 'pipe:1', '-nostats', '-f', 'mp4', partial], { durationSeconds: frames / FPS, onProgress, onStart, quiet, signal });
    const written = Number(report.match(/frame=\s*(\d+)(?![\s\S]*frame=)/)?.[1]);
    if (written !== frames) throw new Error(`영상 조각의 길이가 맞지 않습니다: 예상 ${frames}, 실제 ${written}`);
    await rename(partial, path);
  } catch (error) { await rm(partial, { force: true }); throw error; }
}

/** Removes the parts that were not used for the longest time, and what an interrupted export left behind. This movie's own parts stay. */
export async function tidyMovie({ parts, mix, directory }) {
  const used = new Set([...parts.map(part => part.name), ...(await keptSound(mix))?.names ?? []]);
  const files = await Promise.all((await readdir(directory)).map(async name => { try { const { size, mtimeMs } = await stat(join(directory, name)); return { name, size, age: Date.now() - mtimeMs }; } catch { return null; } }));
  let room = KEPT_BYTES;
  for (const file of files.filter(Boolean).sort((left, right) => left.age - right.age)) {
    const isPart = /^[0-9a-f]{64}\.(mp4|m4a|json)$/.test(file.name);
    if (used.has(file.name)) room -= file.size;
    else if (isPart ? (room -= file.size) < 0 : file.age > 3_600_000) await rm(join(directory, file.name), { force: true });
  }
}

/**
 * What an MP4 is put together from and where that is kept. Nothing is encoded, so it can be asked after every edit.
 * `copy` is a file with every picture of the original, encoded as MOVIE_ENCODER says: whatever no edit touches is taken
 * from it, so even a first export only encodes what was edited. Null when the original has to be read from its start.
 * `captionsOnTop`: a draft's captions are read over laid videos too; in a finished version they are part of its picture.
 */
export async function planMovie({ asset, sourcePath, copy, timelineMap, sequence, graphics, clips, captionsOnTop = false, sound, directory, signal }) {
  const shown = clips.filter(clip => clip.kind !== 'audio');
  const [clock, version, ...laid] = await Promise.all([pictureClock(sourcePath, { signal }), toolVersion(), ...shown.map(clip => clip.picture ? null : pictureClock(clip.path, { signal }))]);
  if (!clock || laid.some((item, index) => !item && !shown[index].picture)) return null;
  await mkdir(directory, { recursive: true });
  const context = {
    asset, graphics, captionsOnTop, source: { path: sourcePath, clock, identity: await identity(sourcePath) },
    clips: await Promise.all(shown.map(async (clip, index) => ({ ...clip, clock: laid[index], identity: await identity(clip.path) }))),
  };
  const pieces = copy ? movieGroups(timelineMap, sequence, { sourceFrames: asset.durationFrames, graphics: graphics.flatMap(({ ranges }) => ranges), clips: context.clips }) : movieParts(timelineMap, sequence);
  const film = pieces.map(part => {
    if (part.copy) return { ...part, path: copy };
    const { start, frames, frameIn } = part, placed = {
      ...part,
      graphics: part.gap ? [] : graphics.flatMap(({ ranges }, graphic) => { const inside = ranges.map(range => withinPart(range, frameIn, frames)).filter(Boolean); return inside.length ? [{ graphic, ranges: inside }] : []; }),
      clips: context.clips.flatMap((clip, index) => { const range = withinPart(clip, start, frames); return range ? [{ clip: index, from: clip.trimIn + Math.max(0, start - clip.frameIn), range }] : []; }),
    };
    const name = `${digest([version, partRecipe(placed, context)])}.mp4`;
    return { ...placed, name, path: join(directory, name) };
  });
  const { frames } = sequence, opened = openSequence(sequence, { video: null, audio: 'outa' }), graph = clipGraph(clips, { durationFrames: frames, firstInput: 1, video: null, audio: opened.audio });
  const heard = await Promise.all(clips.map(async ({ path, trimIn, frameIn, frameOut, volume, originalVolume, fadeIn, fadeOut, hasAudio, channels }) => [await identity(path), trimIn, frameIn, frameOut, volume, originalVolume, fadeIn, fadeOut, hasAudio, channels]));
  const mix = { args: [...sound.input, ...graph.args], filters: [...sound.filters(timelineMap), ...opened.filters, ...graph.filters], label: graph.audio, samples: frames * SOUND_RATE / FPS, key: digest([version, RENDERER, MOVIE_SOUND, frames, sound.key, timelineMap, sequence.gaps, heard]), tool: version, directory };
  // Two scenes can look the same, and then one file serves both.
  const parts = [...new Map(film.filter(part => !part.copy).map(part => [part.name, part])).values()];
  return { film, parts, frames, mix, context, directory };
}

/** The parts of a plan that nobody has encoded yet, and whether its sound is still to be made. */
export async function missingOf({ parts, mix }) {
  const [kept, sound] = await Promise.all([Promise.all(parts.map(part => isKept(part.path))), keptSound(mix)]);
  return { parts: parts.filter((_, index) => !kept[index]), sound: !sound };
}
/** Encodes one part into the folder where every later export finds it. */
export const makePart = ({ context }, part, options) => encodePart(part, context, options);
export const makeSound = ({ mix }, options) => writeSound({ ...mix, ...options });

/**
 * Writes the finished MP4 from parts, several at a time. A part that was encoded before is used again as it is, so an
 * export after a small change only encodes what changed. Answers null when the original has to be read from its start.
 * `mostAtOnce` sets how many parts are encoded side by side; by default the number of cores decides. `begun` answers for
 * a name whether that part is just being made elsewhere: a promise that says if it was finished, or null.
 */
export async function writeMovie({ outputPath, mostAtOnce, begun = () => null, onProgress, signal, ...inputs }) {
  const plan = await planMovie({ ...inputs, signal });
  if (!plan) return null;
  const { asset } = inputs, { film, parts, frames } = plan, { parts: missing } = await missingOf(plan);
  const work = missing.reduce((sum, part) => sum + part.frames, 0), total = work + SOUND_WORK * frames, done = new Map();
  const report = (what, share, size = what.frames) => { done.set(what, size * share); onProgress?.(0.97 * [...done.values()].reduce((sum, value) => sum + value, 0) / total); };
  // Every long part may use all cores: the last one is alone, and a first export then takes about as long as one run would.
  // Short ones are over before an encoder has filled its threads, so there every core gets a part of its own.
  const cores = availableParallelism(), short = missing.length > 1 && work / missing.length < SHORT;
  const atOnce = Math.max(1, Math.min(missing.length, mostAtOnce ?? Math.min(short ? cores : Math.round(cores / 2), Math.round(6 / Math.max(1, asset.width * asset.height / FULL_HD)))));
  const controller = new AbortController(), stop = () => controller.abort(signal.reason);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  let soundtrack;
  try {
    const encode = async (part, _, partSignal) => {
      const progress = share => report(part, share);
      if (!await unlessAborted(begun(part.name, progress), partSignal)) await makePart(plan, part, { threads: short ? 2 : cores, signal: partSignal, onProgress: progress });
      report(part, 1);
    };
    const mixSound = async progress => { await unlessAborted(begun(plan.mix.key, progress), controller.signal); return makeSound(plan, { signal: controller.signal, onProgress: progress }); };
    const tasks = [mapLimit(missing, atOnce, encode, controller.signal), mixSound(share => report('sound', share, SOUND_WORK * frames))];
    // The first failure stops the other side; both have ended before anything is cleaned up.
    for (const task of tasks) task.catch(error => controller.abort(error));
    const results = await Promise.allSettled(tasks), failure = results.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    soundtrack = results[1].value;
  } finally { signal?.removeEventListener('abort', stop); }

  // Parts that do not fit together are refused, and the caller then makes the movie in one run.
  await joinMovie({ pieces: film.map(({ path, copy: { from, to } = {} }) => ({ path, from, to })), sound: soundtrack.sound, outputPath, signal, onProgress: share => onProgress?.(0.97 + 0.02 * share) });
  onProgress?.(0.99);
  await tidyMovie(plan).catch(() => {});
  return { parts: parts.length, encodedParts: missing.length, encodedFrames: work, encodedSounds: soundtrack.encoded, copiedFrames: film.reduce((sum, part) => sum + (part.copy ? part.frames : 0), 0) };
}
