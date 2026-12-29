import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, access, stat, rename } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { drawingsSvg, assertStaticDrawingFrames } from './drawings.mjs';
import { sceneScoreFilter } from './scene-scores.mjs';
import { CAPTION_FONT, CAPTION_REGION, captionLayout, captionSvg } from '../../packages/core/caption.mjs';
import { sequencePieces } from '../../packages/core/clip-sequence.mjs';
import { clipSequence } from '../../packages/core/timeline-clips.mjs';
import { mapToOutput, mapToSource } from '../../packages/core/live-version.mjs';
import { clipGraph, openSequence, shownDuring } from './clip-graph.mjs';
import { placeClipImage } from './clip-images.mjs';
import { checkCancellation, ffmpegPath, ffprobePath, probe, resolveMediaBinary, run, shutdownMediaProcesses } from './media-process.mjs';
import { MOVIE_ENCODER, writeMovie } from './movie.mjs';
import { MOVIE_SOUND } from './movie-sound.mjs';
import { JoinError } from './mp4-join.mjs';

export { ffmpegPath, ffprobePath, mapToOutput, mapToSource, probe, resolveMediaBinary, run, shutdownMediaProcesses };
export const FPS = 30;

const X264_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'], preset = process.env.VI_PROXY_PRESET;
/**
 * The copy made at import is encoded like a finished movie, so an export takes everything from it that nobody edited.
 * With a preset chosen by hand it is only for looking at, and exports encode every picture themselves.
 */
export const COPY_ENCODER = X264_PRESETS.includes(preset) ? ['-c:v', 'libx264', '-preset', preset, '-crf', '20', '-pix_fmt', 'yuv420p', '-g', '15'] : MOVIE_ENCODER;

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
export async function ingest(sourcePath, previewPath, thumbnailPath, { sceneScoresPath, onProgress, signal } = {}) {
  const info = await probe(sourcePath, { signal });
  const video = info.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  if (!video || !video.width || !video.height) throw new Error('재생 가능한 영상 파일이 필요합니다.');
  const duration = Number(video.duration || info.format.duration);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600) throw new Error('첫 초안은 10분 이하 영상만 지원합니다.');
  if (['smpte2084', 'arib-std-b67'].includes(video.color_transfer)) throw new Error('첫 초안은 SDR 영상을 지원합니다. HDR 영상은 SDR로 변환해서 열어 주세요.');
  if (video.width > 8192 || video.height > 8192) throw new Error('8K 이하 영상만 지원합니다.');
  const hasAudio = info.streams.some(stream => stream.codec_type === 'audio');
  const audioOffsetSeconds = audioOffsetFromInfo(info);
  const normalize = "setpts=PTS-STARTPTS,fps=30,scale=w='min(1920,iw)':h='min(1080,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1";
  const args = ['-y', '-hide_banner', '-loglevel', 'error', ...(onProgress ? ['-progress', 'pipe:1', '-nostats'] : []), '-i', sourcePath, ...(sceneScoresPath ? ['-filter_complex', `[0:v:0]${normalize},split=2[proxy][scenes];[scenes]${sceneScoreFilter(sceneScoresPath)}[scored]`, '-map', '[proxy]'] : ['-map', '0:v:0', '-vf', normalize]), '-map', '0:a:0?', ...COPY_ENCODER, '-movflags', '+faststart'];
  if (hasAudio) args.push('-af', `${alignedAudio(audioOffsetSeconds)},apad`, '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-shortest');
  // Trust the decoder's actual end of video, not the container's reported
  // duration: some MOV/FFmpeg combinations report only the last frame PTS,
  // which is one frame short and would truncate that frame with `-t`.
  // With audio, `-shortest` above stops the padded track at video EOF.
  // Keep a fixed hard ceiling even if input metadata understates its length.
  args.push('-t', '600', previewPath);
  // The scene-score output shares the proxy's decode and ceiling so both cover the same frames.
  if (sceneScoresPath) args.push('-map', '[scored]', '-t', '600', '-f', 'null', '-');
  await run(ffmpegPath, args, { onProgress, durationSeconds: duration, signal });
  const normalized = await probe(previewPath, { signal });
  const canonical = normalized.streams.find(stream => stream.codec_type === 'video');
  const durationFrames = Number(canonical.nb_frames) || Math.round(Number(canonical.duration) * FPS);
  await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(Math.min(2, duration / 3)), '-i', previewPath, '-frames:v', '1', '-vf', 'scale=640:-2', thumbnailPath], { signal });
  return { durationFrames, fps: FPS, width: canonical.width, height: canonical.height, hasAudio, audioOffsetSeconds, originalFps: video.avg_frame_rate || video.r_frame_rate };
}

/** What still fits into the arguments of one FFmpeg run. Ten minutes of talk with every pause cut out need about 100. */
export const SEGMENT_LIMIT = 300;

export function compileTimeline(durationFrames, ops) {
  if (!Number.isInteger(durationFrames) || durationFrames < 1) throw new Error('원본 길이가 유효하지 않습니다.');
  const executable = ops.filter(op => op.type !== 'note');
  for (const op of executable) {
    if (!Array.isArray(op.sourceRanges) || !op.sourceRanges.length || op.sourceRanges.some(range => !Number.isInteger(range.frameIn) || !Number.isInteger(range.frameOut) || range.frameIn < 0 || range.frameOut <= range.frameIn || range.frameOut > durationFrames)) throw new Error('편집 구간이 원본 범위를 벗어났습니다.');
  }
  const temporal = executable.filter(op => ['cut', 'trim', 'speed', 'audio'].includes(op.type));
  const boundaries = new Set([0, durationFrames]);
  for (const op of temporal) for (const range of op.sourceRanges) { boundaries.add(range.frameIn); boundaries.add(range.frameOut); }
  const points = [...boundaries].sort((a, b) => a - b);
  const map = [];
  let idealOutput = 0, output = 0;
  const covers = (op, start, end) => op.sourceRanges.some(range => range.frameIn <= start && range.frameOut >= end);
  for (let i = 0; i < points.length - 1; i++) {
    const sourceIn = points[i], sourceOut = points[i + 1];
    if (sourceIn < 0 || sourceOut > durationFrames || sourceOut <= sourceIn) throw new Error('편집 구간이 원본 범위를 벗어났습니다.');
    if (temporal.some(op => op.type === 'cut' && covers(op, sourceIn, sourceOut))) continue;
    if (temporal.some(op => op.type === 'trim' && !covers(op, sourceIn, sourceOut))) continue;
    let speed = 1, volume = 1;
    for (const op of temporal) if (covers(op, sourceIn, sourceOut)) {
      if (op.type === 'speed') speed = op.params.factor;
      if (op.type === 'audio') volume = op.params.volume;
    }
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) throw new Error('배속은 원본 기준 0.25~4배 사이로 지정해 주세요.');
    if (!Number.isFinite(volume) || volume < 0 || volume > 2) throw new Error('음량은 0~200% 사이로 지정해 주세요.');
    idealOutput += (sourceOut - sourceIn) / speed;
    const outputOut = Math.max(output + 1, Math.round(idealOutput));
    map.push({ sourceIn, sourceOut, outputIn: output, outputOut, speed, volume }); output = outputOut;
  }
  if (!map.length || output < 1) throw new Error('모든 영상을 삭제할 수는 없습니다. 남길 구간을 지정해 주세요.');
  if (map.length > SEGMENT_LIMIT) throw new Error(`한 영상은 최대 ${SEGMENT_LIMIT}개의 편집 구간을 지원합니다.`);
  return map;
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

export async function createGraphic(asset, op, directory, files = {}) {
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
  const graphicPath = join(directory, `${key}.png`), tempPath = `${graphicPath}.${randomUUID()}.tmp`;
  const placement = { path: graphicPath, x: isDrawing ? 0 : caption?.x ?? Math.round(region.x * asset.width), y: isDrawing ? 0 : caption?.y ?? Math.round(region.y * asset.height), key };
  if (await exists(graphicPath)) return { ...placement, cacheHit: true };
  if (op.type === 'overlay' && op.params.kind === 'image') {
    await sharp(imageMetadata.path).resize(width, height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(tempPath);
  } else if (isDrawing) {
    if (!Array.isArray(op.params.drawings) || !op.params.drawings.length) throw new Error('영상에 넣을 드로잉이 필요합니다.');
    await sharp(Buffer.from(drawingsSvg(asset.width, asset.height, op.params.drawings))).png().toFile(tempPath);
  } else {
    const svg = caption ? captionSvg(caption, { color: op.params.color, look: op.params.look })
      : `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="3" y="3" width="${width - 6}" height="${height - 6}" rx="10" fill="none" stroke="${validColor(op.params.color)}" stroke-width="6"/></svg>`;
    await sharp(Buffer.from(svg)).png().toFile(tempPath);
  }
  await rename(tempPath, graphicPath);
  return { ...placement, cacheHit: false };
}

/** Loading the image library and its fonts takes about a second, which the first caption should not have to wait for. */
export async function warmGraphics() {
  const sharp = (await import('sharp')).default;
  await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><text x="4" y="20" font-family="${CAPTION_FONT}" font-size="14">가a</text></svg>`)).png().toBuffer();
}

async function batchGraphic(asset, group, directory) {
  if (group.items.length === 1) return { ...group.items[0], ranges: group.ranges, batchCacheHit: false };
  const sharp = (await import('sharp')).default;
  const key = digest({ renderer: 'batch-v1', width: asset.width, height: asset.height, graphics: group.items.map(graphic => ({ key: graphic.key, x: graphic.x, y: graphic.y })) });
  const path = join(directory, `${key}.png`);
  const result = { path, key, x: 0, y: 0, ranges: group.ranges };
  if (await exists(path)) return { ...result, batchCacheHit: true };
  const tempPath = `${path}.${randomUUID()}.tmp`;
  await sharp({ create: { width: asset.width, height: asset.height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(group.items.map(graphic => ({ input: graphic.path, left: graphic.x, top: graphic.y }))).png().toFile(tempPath);
  await rename(tempPath, path);
  return { ...result, batchCacheHit: false };
}

/** Everything an MP4 of one version is made from: its scenes, captions and drawings as pictures, clips and sound. */
export async function movieInputs({ asset, sourcePath, ops, clips = [], captionsOnTop = false, files = {}, graphicCacheDirectory, signal }) {
  checkCancellation(signal);
  const timelineMap = compileTimeline(asset.durationFrames, ops);
  // Inserted videos make the combined export longer than the version itself.
  const sequence = clipSequence(timelineMap.at(-1).outputOut, clips), durationFrames = sequence.frames;
  const audioOffsetSeconds = !asset.hasAudio ? 0 : Number.isFinite(asset.audioOffsetSeconds) ? asset.audioOffsetSeconds : audioOffsetFromInfo(await probe(sourcePath, { signal }));
  checkCancellation(signal);
  const graphicStart = Date.now(), groups = [];
  let graphicOps = 0, rasterCacheHits = 0;
  for (const op of ops.filter(op => ['subtitle', 'overlay'].includes(op.type))) {
    checkCancellation(signal);
    const ranges = mapToOutput(timelineMap, op.sourceRanges);
    if (!ranges.length) continue;
    const graphic = await createGraphic(asset, op, graphicCacheDirectory, files);
    graphicOps++; if (graphic.cacheHit) rasterCacheHits++;
    const timing = JSON.stringify(ranges), previous = groups.at(-1);
    // Only consecutive equal-timing layers can be combined without changing overlap order.
    if (previous?.timing === timing) previous.items.push(graphic);
    else groups.push({ timing, ranges, items: [graphic] });
  }
  const graphics = [];
  for (const group of groups) {
    checkCancellation(signal);
    graphics.push(await batchGraphic(asset, group, graphicCacheDirectory));
  }
  const diagnostics = { timelineSegments: timelineMap.length, graphicOps, graphicInputs: graphics.length, rasterCacheHits, batchCacheHits: graphics.filter(graphic => graphic.batchCacheHit).length, graphicPrepareMs: Date.now() - graphicStart };
  clips = await Promise.all(clips.map(async clip => clip.kind === 'image' ? { ...clip, picture: await placeClipImage(clip, asset, graphicCacheDirectory) } : clip));
  const { size, mtimeMs } = await stat(sourcePath), input = asset.hasAudio ? ['-vn', '-i', sourcePath] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
  const sound = { key: asset.hasAudio ? [sourcePath, size, mtimeMs, audioOffsetSeconds] : null, input, filters: map => [...sceneSound(map, 0, audioOffsetSeconds), `${map.map((_, index) => `[a${index}]`).join('')}concat=n=${map.length}:v=0:a=1[outa]`] };
  return { asset, sourcePath, timelineMap, sequence, durationFrames, graphics, clips, captionsOnTop, audioOffsetSeconds, sound, diagnostics };
}

/**
 * Writes one version, with clips where asked for, as an MP4. It is put together from parts that are kept for the next
 * export; originals that can only be read from their start are written in one run (`atOnce` asks for that).
 */
export async function renderVideo({ asset, sourcePath, copyPath, ops, outputPath, thumbnailPath, workingDirectory, graphicCacheDirectory = join(dirname(workingDirectory), 'graphic-cache'), partsDirectory = join(dirname(workingDirectory), 'movie-parts'), files = {}, clips = [], captionsOnTop = false, atOnce = false, partsAtOnce, begun, onProgress, signal }) {
  checkCancellation(signal);
  await mkdir(workingDirectory, { recursive: true });
  const { diagnostics, sound, ...inputs } = await movieInputs({ asset, sourcePath, ops, clips, captionsOnTop, files, graphicCacheDirectory, signal }), { timelineMap, durationFrames } = inputs;
  const plan = { ...inputs, outputPath, workingDirectory, onProgress, signal }, renderStart = Date.now();
  let written = null;
  if (!atOnce) {
    const write = async copy => { const result = await writeMovie({ ...plan, copy, sound, directory: partsDirectory, mostAtOnce: partsAtOnce, begun }); if (result) await checkLength(plan); return result; };
    try {
      // The copy may come from another version of the encoder. Then its groups do not join with new ones.
      written = await write(copyPath).catch(error => { if (copyPath && error instanceof JoinError) return write(); throw error; });
    } catch (error) {
      checkCancellation(signal);
      process.stderr.write(`나눠 만들기를 건너뛰고 한 번에 만듭니다: ${error.message}\n`); written = null;
    }
  }
  if (!written) { await writeAtOnce(plan); await checkLength(plan); }
  Object.assign(diagnostics, written ?? {}, { renderMs: Date.now() - renderStart });
  if (thumbnailPath) await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(Math.min(2, durationFrames / FPS / 3)), '-i', outputPath, '-frames:v', '1', '-vf', 'scale=640:-2', thumbnailPath], { signal });
  checkCancellation(signal);
  await writeFile(join(workingDirectory, 'render-diagnostics.json'), JSON.stringify(diagnostics, null, 2));
  return { timelineMap, durationFrames, diagnostics };
}

async function checkLength({ outputPath, durationFrames, signal }) {
  const video = (await probe(outputPath, { signal })).streams.find(stream => stream.codec_type === 'video');
  if (Number(video?.nb_frames) !== durationFrames) throw new Error(`출력 프레임 검증 실패: 예상 ${durationFrames}, 실제 ${video?.nb_frames}`);
}

/** The whole video in one FFmpeg run, read from the start of the original. */
async function writeAtOnce({ asset, sourcePath, timelineMap, sequence, durationFrames, graphics, clips, captionsOnTop, audioOffsetSeconds, outputPath, workingDirectory, onProgress, signal }) {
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
  let label = 'basev', sound = 'outa';
  const layGraphics = place => graphics.forEach((graphic, index) => {
    const enable = graphic.ranges.flatMap(place).map(shownDuring).join('+');
    filter.push(`[${label}][${firstGraphic + index}:v:0]overlay=x=${graphic.x}:y=${graphic.y}:enable='${enable}':eof_action=repeat[graphic${index}]`);
    label = `graphic${index}`;
  });
  const above = captionsOnTop && clips.length > 0;
  if (!above) layGraphics(range => range);
  // Clips are only passed for an explicit combined export; a version's own render never contains them.
  if (clips.length) {
    const opened = openSequence(sequence, { video: label, audio: sound });
    const graph = clipGraph(clips, { asset, durationFrames, firstInput: nextInput, video: opened.video, audio: opened.audio });
    args.push(...graph.args); filter.push(...opened.filters, ...graph.filters); label = graph.video; sound = graph.audio;
  }
  // Inserted videos have opened the timeline by now; nothing of the scenes is shown while they run.
  if (above) layGraphics(range => sequencePieces(sequence).map(piece => ({ frameIn: Math.max(range.frameIn, piece.frameIn) - piece.frameIn + piece.start, frameOut: Math.min(range.frameOut, piece.frameOut) - piece.frameIn + piece.start })).filter(part => part.frameIn < part.frameOut));
  const filterPath = join(workingDirectory, 'filters.txt');
  await writeFile(filterPath, filter.join(';\n'));
  args.push('-filter_complex', filter.join(';'), '-map', `[${label}]`, '-map', `[${sound}]`, '-frames:v', String(durationFrames), '-t', String(durationFrames / FPS), ...MOVIE_ENCODER, ...MOVIE_SOUND, '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', outputPath);
  await run(ffmpegPath, args, { durationSeconds: durationFrames / FPS, onProgress, signal });
}
