import { createHash } from 'node:crypto';
import { mkdir, writeFile, access, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { drawingsSvg, assertStaticDrawingFrames } from './drawings.mjs';
import { sceneScoreFilter } from './scene-scores.mjs';
import { CAPTION_FONT, CAPTION_REGION, captionLayout, captionSvg } from '../../packages/core/caption.mjs';
import { clipSequence } from '../../packages/core/timeline-clips.mjs';
import { mapToOutput, mapToSource } from '../../packages/core/live-version.mjs';
import { clipGraph, openSequence, shownDuring } from './clip-graph.mjs';
import { checkCancellation, checkLength, ffmpegPath, ffprobePath, probe, resolveMediaBinary, run, shutdownMediaProcesses } from './media-process.mjs';
import { compileTimeline } from './timeline.mjs';
import { pictureInput, writeMovie } from './movie.mjs';
import { certifyReview, REVIEW_GOP } from './review-stream.mjs';
import { AAC, NVENC, X264, videoEncoder, withFallback } from './encoding.mjs';
import { cachedRead, identity, publish } from './media-cache.mjs';
import { mapLimit, mediaConcurrency } from './parallel.mjs';

export { SEGMENT_LIMIT, compileTimeline } from './timeline.mjs';
export { ffmpegPath, ffprobePath, mapToOutput, mapToSource, probe, resolveMediaBinary, run, shutdownMediaProcesses };
export const FPS = 30;

const X264_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'];
/** Review proxy only (renders keep their own settings). superfast imports ~1.4x faster than veryfast at equal or better SSIM, with larger files. */
export const proxyPreset = X264_PRESETS.includes(process.env.VI_PROXY_PRESET) ? process.env.VI_PROXY_PRESET : 'superfast';

function streamStartSeconds(stream) {
  if (stream?.start_time !== undefined && Number.isFinite(Number(stream.start_time))) return Number(stream.start_time);
  const [numerator, denominator] = String(stream?.time_base || '').split('/').map(Number);
  if (stream?.start_pts !== undefined && Number.isFinite(Number(stream.start_pts)) && Number.isFinite(numerator) && Number.isFinite(denominator) && denominator) return Number(stream.start_pts) * numerator / denominator;
  return null;
}

export function audioOffsetFromInfo(info) {
  const video = info.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audio = info.streams.find(stream => stream.codec_type === 'audio');
  if (!audio) return 0;
  const videoStart = streamStartSeconds(video), audioStart = streamStartSeconds(audio);
  return videoStart === null || audioStart === null ? 0 : audioStart - videoStart;
}

const alignedAudio = offset => `asetpts=PTS-STARTPTS+(${offset})/TB,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,aresample=async=1:first_pts=0`;

/**
 * Normalizes a source into the 30fps review proxy. With `sceneScoresPath`, the same decode also writes per-frame
 * scene scores so the version overview never needs a second full decode of this proxy.
 */
export async function ingest(sourcePath, previewPath, thumbnailPath, { sceneScoresPath, onProgress, onReview, signal } = {}) {
  const info = await probe(sourcePath, { signal });
  const video = info.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!video || !video.width || !video.height) throw new Error('재생 가능한 영상 파일이 필요합니다.');
  const duration = Number(video.duration || info.format.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600) throw new Error('첫 초안은 10분 이하 영상만 지원합니다.');
  if (['smpte2084', 'arib-std-b67'].includes(video.color_transfer)) throw new Error('첫 초안은 SDR 영상을 지원합니다. HDR 영상은 SDR로 변환해서 열어 주세요.');
  if (video.width > 8192 || video.height > 8192) throw new Error('8K 이하 영상만 지원합니다.');
  const hasAudio = info.streams.some(stream => stream.codec_type === 'audio');
  const audioOffsetSeconds = audioOffsetFromInfo(info);
  // Apply the same Full HD budget after autorotation. A vertical 1080×1920
  // short retains its full resolution when a new project is imported.
  const normalize = "setpts=PTS-STARTPTS,fps=30,scale=w='min(if(gt(ih,iw),1080,1920),iw)':h='min(if(gt(ih,iw),1920,1080),ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1";
  const scale = Math.min(1, 1920 / Math.max(video.width, video.height), 1080 / Math.min(video.width, video.height));
  const size = { width: video.width * scale, height: video.height * scale };
  const input = ['-y', '-hide_banner', '-loglevel', 'error', ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []), '-i', sourcePath];
  const picture = sceneScoresPath
    ? ['-filter_complex_threads', '4', '-filter_complex', `[0:v:0]${normalize},split=2[proxy][scenes];[scenes]${sceneScoreFilter(sceneScoresPath)}[scored]`, '-map', '[proxy]']
    : ['-map', '0:v:0', '-vf', normalize];
  const audio = hasAudio ? ['-af', `${alignedAudio(audioOffsetSeconds)},apad`, '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-shortest'] : [];
  const cpu = ['-c:v', 'libx264', '-preset', proxyPreset, '-crf', '20', '-pix_fmt', 'yuv420p'];
  const preferred = !process.env.VI_PROXY_PRESET && videoEncoder(size) === NVENC ? NVENC : cpu;
  // Trust the decoder's actual end of video, not the container's reported
  // duration: some MOV/FFmpeg combinations report only the last frame PTS,
  // which is one frame short and would truncate that frame with `-t`.
  // With audio, `-shortest` above stops the padded track at video EOF.
  // Keep a fixed hard ceiling even if input metadata understates its length.
  const scores = sceneScoresPath ? ['-map', '[scored]', '-t', '600', '-f', 'null', '-'] : [];
  const chosen = await withFallback(preferred, cpu, signal, async encoder => {
    await run(ffmpegPath, [
      ...input, ...picture, '-map', '0:a:0?', ...encoder, '-g', String(REVIEW_GOP), '-movflags', '+faststart',
      ...audio, '-t', '600', previewPath, ...scores,
    ], { onProgress, durationSeconds: duration, signal });
    return encoder;
  });
  const [normalized] = await Promise.all([
    probe(previewPath, { signal }),
    thumbnail(previewPath, thumbnailPath, duration, signal),
    // Only warm the optional export path for a compatible accelerated review.
    // An unusual source must still open even if it can't be indexed for edits.
    chosen === NVENC && onReview ? pictureInput(sourcePath, signal).catch(() => checkCancellation(signal)) : null,
  ]);
  const canonical = normalized.streams.find(stream => stream.codec_type === 'video');
  const durationFrames = Number(canonical.nb_frames) || Math.round(Number(canonical.duration) * FPS);
  if (chosen === NVENC && onReview) onReview(await certifyReview(sourcePath, previewPath, canonical, signal));
  return { durationFrames, fps: FPS, width: canonical.width, height: canonical.height, hasAudio, audioOffsetSeconds, originalFps: video.avg_frame_rate || video.r_frame_rate };
}

function thumbnail(path, output, duration, signal) {
  return run(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error', '-ss', String(Math.min(2, duration / 3)),
    '-i', path, '-frames:v', '1', '-vf', 'scale=640:-2', output,
  ], { signal });
}

function tempoChain(factor) {
  if (factor === 1) return 'anull';
  const steps = [];
  while (factor > 2) { steps.push(2); factor /= 2; }
  while (factor < 0.5) { steps.push(0.5); factor /= 0.5; }
  steps.push(factor);
  return steps.map(value => `atempo=${value}`).join(',');
}
/**
 * The version's sound: every scene cut out, sped up and levelled, each exactly as long as its pictures. FFmpeg looks
 * through all filters for every step it takes, so a talk with hundreds of cuts is split in groups first, and scenes
 * only get the filters they need.
 */
function sceneSound(timelineMap, input, offset) {
  const size = Math.ceil(Math.sqrt(timelineMap.length)), groups = Array.from({ length: Math.ceil(timelineMap.length / size) }, (_, group) => timelineMap.slice(group * size, (group + 1) * size));
  const cut = (scenes, more = '') => `atrim=start=${scenes[0].sourceIn / FPS}:end=${scenes.at(-1).sourceOut / FPS}${more}`, restart = ',asetpts=PTS-STARTPTS';
  return [
    `[${input}:a:0]${alignedAudio(offset)},apad=whole_dur=${timelineMap.at(-1).sourceOut / FPS},asplit=${groups.length}${groups.map((_, group) => `[ag${group}]`).join('')}`,
    ...groups.map((scenes, group) => `[ag${group}]${cut(scenes)},asplit=${scenes.length}${scenes.map((_, index) => `[as${group * size + index}]`).join('')}`),
    ...timelineMap.map((scene, index) => {
      const seconds = (scene.outputOut - scene.outputIn) / FPS, tempo = scene.speed === 1 ? '' : `,${tempoChain(scene.speed)}`, volume = scene.volume === 1 ? '' : `,volume=${scene.volume}`;
      return `[as${index}]${cut([scene], restart)}${tempo}${volume}${tempo ? `,apad=whole_dur=${seconds},atrim=duration=${seconds}${restart}` : ''}[a${index}]`;
    }),
  ];
}
const validColor = color => /^#[a-f\d]{6}$/i.test(color || '') ? color : '#DFFF00';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exists = async path => { try { await access(path); return true; } catch { return false; } };

export async function createGraphic(asset, op, directory, files = {}, signal) {
  const sharp = (await import('sharp')).default;
  await mkdir(directory, { recursive: true });
  const isDrawing = op.type === 'overlay' && op.params.kind === 'drawing', isText = !['drawing', 'image', 'box'].includes(op.params.kind);
  const region = op.region || (op.type === 'subtitle' ? CAPTION_REGION : { x: 0.12, y: 0.16, w: 0.76, h: 0.22 });
  const caption = isText ? captionLayout({ text: op.params.text, size: op.params.size, region }, asset) : null;
  const width = isDrawing ? asset.width : Math.max(2, Math.round(region.w * asset.width)), height = isDrawing ? asset.height : Math.max(2, Math.round(region.h * asset.height));
  let imageMetadata;
  if (op.type === 'overlay' && op.params.kind === 'image') {
    const attachment = files[op.params.assetRef];
    if (!attachment?.normalizedPath) throw new Error('삽입할 이미지 파일을 찾지 못했습니다.');
    const metadata = await stat(attachment.normalizedPath); imageMetadata = { path: attachment.normalizedPath, size: metadata.size, modified: metadata.mtimeMs };
  }
  const params = { ...op.params };
  if (isDrawing) assertStaticDrawingFrames(params.drawings);
  if (params.drawings) params.drawings = params.drawings.map(({ id, frame, ...geometry }) => geometry);
  const key = digest({ renderer: 'graphics-v4', width: asset.width, height: asset.height, type: op.type, region: isDrawing ? null : region, params, imageMetadata });
  const graphicPath = join(directory, `${key}.png`);
  const placement = { path: graphicPath, x: isDrawing ? 0 : caption?.x ?? Math.round(region.x * asset.width), y: isDrawing ? 0 : caption?.y ?? Math.round(region.y * asset.height), key };
  if (await exists(graphicPath)) return { ...placement, cacheHit: true };
  let raster;
  if (op.type === 'overlay' && op.params.kind === 'image') {
    raster = sharp(imageMetadata.path).resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  } else if (isDrawing) {
    if (!Array.isArray(op.params.drawings) || !op.params.drawings.length) throw new Error('영상에 넣을 드로잉이 필요합니다.');
    raster = sharp(Buffer.from(drawingsSvg(asset.width, asset.height, op.params.drawings)));
  } else {
    const svg = caption ? captionSvg(caption, { color: op.params.color, look: op.params.look })
      : `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="3" y="3" width="${width - 6}" height="${height - 6}" rx="10" fill="none" stroke="${validColor(op.params.color)}" stroke-width="6"/></svg>`;
    raster = sharp(Buffer.from(svg));
  }
  await publish(graphicPath, signal, temp => raster.png().toFile(temp));
  return { ...placement, cacheHit: false };
}

/** Loading the image library and its fonts takes about a second, which the first caption should not have to wait for. */
export async function warmGraphics() {
  const sharp = (await import('sharp')).default;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><text x="4" y="20" font-family="${CAPTION_FONT}" font-size="14">가a</text></svg>`)).png().toBuffer();
}

async function batchGraphic(asset, group, directory, signal) {
  if (group.items.length === 1) return { ...group.items[0], ranges: group.ranges, batchCacheHit: false };
  const sharp = (await import('sharp')).default;
  const key = digest({ renderer: 'batch-v1', width: asset.width, height: asset.height, graphics: group.items.map(graphic => ({ key: graphic.key, x: graphic.x, y: graphic.y })) });
  const path = join(directory, `${key}.png`);
  const result = { path, key, x: 0, y: 0, ranges: group.ranges };
  if (await exists(path)) return { ...result, batchCacheHit: true };
  const raster = sharp({ create: { width: asset.width, height: asset.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(group.items.map(graphic => ({ input: graphic.path, left: graphic.x, top: graphic.y })));
  await publish(path, signal, temp => raster.png().toFile(temp));
  return { ...result, batchCacheHit: false };
}

async function resolveOffset(asset, sourcePath, signal) {
  if (!asset.hasAudio) return 0;
  if (Number.isFinite(asset.audioOffsetSeconds)) return asset.audioOffsetSeconds;
  const stamp = await identity(sourcePath);
  return cachedRead(`offset:${stamp}`, async () => audioOffsetFromInfo(await probe(sourcePath, { signal })));
}

async function prepareGraphics({ asset, ops, graphicCacheDirectory, files, timelineMap, signal }) {
  const started = Date.now(), layers = [], groups = [];
  for (const op of ops) {
    if (op.type !== 'subtitle' && op.type !== 'overlay') continue;
    const ranges = mapToOutput(timelineMap, op.sourceRanges);
    if (ranges.length) layers.push({ op, ranges });
  }
  const pending = new Map();
  const rasters = await mapLimit(layers, mediaConcurrency(3), ({ op }, _, taskSignal) => {
    // The same caption repeated at different times needs just one raster.
    const key = JSON.stringify([op.type, op.region, op.params]);
    if (!pending.has(key)) pending.set(key, createGraphic(asset, op, graphicCacheDirectory, files, taskSignal));
    return pending.get(key);
  }, signal);
  // Only consecutive equal-timing layers can be combined without changing overlap order.
  for (const [index, { ranges }] of layers.entries()) {
    const timing = JSON.stringify(ranges), previous = groups.at(-1);
    if (previous?.timing === timing) previous.items.push(rasters[index]);
    else groups.push({ timing, ranges, items: [rasters[index]] });
  }
  const graphics = await mapLimit(groups, mediaConcurrency(2), (group, _, taskSignal) => batchGraphic(asset, group, graphicCacheDirectory, taskSignal), signal);
  const diagnostics = {
    timelineSegments: timelineMap.length, graphicOps: rasters.length, graphicInputs: graphics.length,
    rasterCacheHits: rasters.filter(graphic => graphic.cacheHit).length,
    batchCacheHits: graphics.filter(graphic => graphic.batchCacheHit).length,
    graphicPrepareMs: Date.now() - started,
  };
  return { graphics, diagnostics };
}

/**
 * Writes one version, with clips where asked for, as an MP4. It is put together from parts that are kept for the next
 * export; originals that can only be read from their start, and versions whose scene changes are measured on the way,
 * are written in one run.
 */
export async function renderVideo({ asset, sourcePath, ops, outputPath, thumbnailPath, workingDirectory, graphicCacheDirectory = join(dirname(workingDirectory), 'graphic-cache'), partsDirectory = join(dirname(workingDirectory), 'movie-parts'), files = {}, clips = [], sceneScoresPath, partsAtOnce, onProgress, signal }) {
  checkCancellation(signal);
  await mkdir(workingDirectory, { recursive: true });
  const timelineMap = compileTimeline(asset.durationFrames, ops);
  // Inserted videos make the combined export longer than the version itself.
  const sequence = clipSequence(timelineMap.at(-1).outputOut, clips), durationFrames = sequence.frames;
  const [audioOffsetSeconds, { graphics, diagnostics }] = await Promise.all([
    resolveOffset(asset, sourcePath, signal), prepareGraphics({ asset, ops, graphicCacheDirectory, files, timelineMap, signal }),
  ]);
  checkCancellation(signal);
  const plan = { asset, sourcePath, timelineMap, sequence, durationFrames, graphics, clips, audioOffsetSeconds, outputPath, workingDirectory, sceneScoresPath, onProgress, signal }, renderStart = Date.now();
  let written = null;
  if (!sceneScoresPath) {
    const input = asset.hasAudio ? ['-vn', '-i', sourcePath] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
    const sound = { input, filters: map => [...sceneSound(map, 0, audioOffsetSeconds), `${map.map((_, index) => `[a${index}]`).join('')}concat=n=${map.length}:v=0:a=1[outa]`] };
    try { written = await writeMovie({ ...plan, sound, file: files[asset.id], directory: partsDirectory, mostAtOnce: partsAtOnce }); }
    catch (error) {
      checkCancellation(signal);
      process.stderr.write(`나눠 만들기를 건너뛰고 한 번에 만듭니다: ${error.message}\n`); written = null;
    }
  }
  if (!written) {
    await withFallback(videoEncoder(asset), X264, signal, async encoder => {
      await writeAtOnce(plan, encoder);
      await checkLength(plan);
      diagnostics.videoEncoder = encoder[1];
      diagnostics.audioEncoder = 'aac';
    });
  }
  Object.assign(diagnostics, written ?? {}, { renderMs: Date.now() - renderStart });
  if (thumbnailPath) await thumbnail(outputPath, thumbnailPath, durationFrames / FPS, signal);
  checkCancellation(signal);
  await writeFile(join(workingDirectory, 'render-diagnostics.json'), JSON.stringify(diagnostics, null, 2));
  return { timelineMap, durationFrames, diagnostics };
}

/** The whole video in one FFmpeg run, read from the start of the original. */
async function writeAtOnce({ asset, sourcePath, timelineMap, sequence, durationFrames, graphics, clips, audioOffsetSeconds, outputPath, workingDirectory, sceneScoresPath, onProgress, signal }, encoder) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', sourcePath];
  let audioInput = 0, nextInput = 1;
  if (!asset.hasAudio) { args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'); audioInput = 1; nextInput = 2; }
  // One picture that the overlay keeps repeating: a looped input would be read and decoded again for every frame.
  const firstGraphic = nextInput;
  for (const graphic of graphics) { args.push('-threads', '1', '-i', graphic.path); nextInput++; }
  const filter = [];
  const count = timelineMap.length;
  filter.push(`[0:v:0]setpts=PTS-STARTPTS,fps=30,scale=${asset.width}:${asset.height},setsar=1,split=${count}${timelineMap.map((_, i) => `[vs${i}]`).join('')}`);
  filter.push(...sceneSound(timelineMap, audioInput, audioOffsetSeconds));
  for (let i = 0; i < count; i++) {
    const segment = timelineMap[i], frames = segment.outputOut - segment.outputIn;
    filter.push(`[vs${i}]trim=start_frame=${segment.sourceIn}:end_frame=${segment.sourceOut},setpts=(PTS-STARTPTS)/${segment.speed},fps=30,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${frames},setpts=PTS-STARTPTS[v${i}]`);
  }
  filter.push(`${timelineMap.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${count}:v=1:a=1[joined][outa]`);
  // Joined scenes can start a microsecond off, which is enough to show a caption or a laid video one frame early or late.
  filter.push('[joined]settb=1/30[basev]');
  let label = 'basev';
  for (let index = 0; index < graphics.length; index++) {
    const graphic = graphics[index];
    const enable = graphic.ranges.map(shownDuring).join('+');
    filter.push(`[${label}][${firstGraphic + index}:v:0]overlay=x=${graphic.x}:y=${graphic.y}:enable='${enable}':eof_action=repeat[graphic${index}]`);
    label = `graphic${index}`;
  }
  let sound = 'outa';
  // Clips are only passed for an explicit combined export; a version's own render never contains them.
  if (clips.length) {
    const opened = openSequence(sequence, { video: label, audio: sound });
    const graph = clipGraph(clips, { asset, durationFrames, firstInput: nextInput, video: opened.video, audio: opened.audio });
    args.push(...graph.args); filter.push(...opened.filters, ...graph.filters); label = graph.video; sound = graph.audio;
  }
  const filterPath = join(workingDirectory, 'filters.txt');
  await writeFile(filterPath, filter.join(';\n'));
  // Scene scores ride on the same render decode; they only feed the estimated overview cuts.
  if (sceneScoresPath) { filter.push(`[${label}]split=2[rendered][scenes]`, `[scenes]${sceneScoreFilter(sceneScoresPath)}[scored]`); label = 'rendered'; }
  args.push('-filter_complex', filter.join(';'), '-map', `[${label}]`, '-map', `[${sound}]`, '-frames:v', String(durationFrames), '-t', String(durationFrames / FPS), ...encoder, ...AAC, '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', outputPath);
  if (sceneScoresPath) args.push('-map', '[scored]', '-t', String(durationFrames / FPS), '-f', 'null', '-');
  await run(ffmpegPath, args, { durationSeconds: durationFrames / FPS, onProgress, signal });
}
