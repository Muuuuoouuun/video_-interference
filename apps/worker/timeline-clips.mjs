import { access, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FPS, ffmpegPath, probe, run } from './engine.mjs';
import { clipGraph, stereo } from './clip-graph.mjs';
import { IMAGE_MAX_BYTES, prepareClipImage } from './clip-images.mjs';
import { effectFile, effectMedia } from '../../packages/core/sound-effects.mjs';

const fail = message => Object.assign(new Error(message), { status: 400 });
export const CLIP_MAX_BYTES = 2_000_000_000;
const VIDEO_MAX_SECONDS = 600, AUDIO_MAX_SECONDS = 1800;
/** Larger pictures are scaled down once, so two videos can play at the same time. */
const DIRECT_MAX_SIDE = 2560;

/** Files every supported browser plays and seeks exactly are used as uploaded, so placing them needs no conversion. */
function playsDirectly({ format, video, audio }) {
  const container = String(format.format_name || '').split(',');
  if (audio?.channels > 2) return false;
  if (video) return container.includes('mp4') && video.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(video.pix_fmt)
    && Math.max(video.width, video.height) <= DIRECT_MAX_SIDE && (!audio || ['aac', 'mp3'].includes(audio.codec_name));
  return audio.codec_name === 'pcm_s16le' && container.includes('wav') || audio.codec_name === 'aac' && container.includes('m4a');
}

/**
 * Makes one uploaded file playable next to the version video. MP3 and other lossy or variable-rate sound becomes PCM:
 * decoding only takes a moment, seeking is sample accurate, and the sound is not compressed a second time.
 */
export async function prepareClipMedia({ uploadPath, directory, id, signal }) {
  const image = (await stat(uploadPath)).size <= IMAGE_MAX_BYTES ? await prepareClipImage({ uploadPath, directory, id, signal }) : null;
  if (image) return image;
  let info;
  try { info = await probe(uploadPath, { signal }); }
  catch (error) { if (signal?.aborted) throw error; throw fail('이 파일은 읽을 수 없습니다. 음악·영상·이미지 파일인지 확인해 주세요.'); }
  const video = info.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic && stream.width && stream.height);
  const audio = info.streams.find(stream => stream.codec_type === 'audio');
  if (!video && !audio) throw fail('재생할 수 있는 음악·영상·이미지 파일이 필요합니다.');
  const kind = video ? 'video' : 'audio';
  const seconds = Number(video?.duration || info.format.duration || audio?.duration), limit = video ? VIDEO_MAX_SECONDS : AUDIO_MAX_SECONDS;
  if (Number.isFinite(seconds) && seconds > limit + 1) throw fail(video ? '얹을 영상은 10분 이하여야 합니다.' : '얹을 음악은 30분 이하여야 합니다.');
  if (video && ['smpte2084', 'arib-std-b67'].includes(video.color_transfer)) throw fail('HDR 영상은 SDR로 변환해서 얹어 주세요.');
  if (Number.isFinite(seconds) && seconds > 0 && playsDirectly({ format: info.format, video, audio })) return describe(uploadPath, kind, info, 'original');

  const path = join(directory, `${id}.${video ? 'mp4' : 'wav'}`), temporary = `${path}.tmp`;
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', uploadPath, ...(audio ? ['-af', stereo(audio.channels)] : [])];
  if (video) args.push('-map', '0:v:0', '-map', '0:a:0?', '-vf', "fps=30,scale='trunc(iw*sar/2)*2':ih,scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1", '-c:v', 'libx264', '-preset', 'superfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4');
  else args.push('-map', '0:a:0', '-vn', '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', '-f', 'wav');
  try {
    await run(ffmpegPath, [...args, '-t', String(limit), temporary], { signal });
    const prepared = await describe(temporary, kind, await probe(temporary, { signal }), 'converted');
    await rename(temporary, path);
    return { ...prepared, path };
  } catch (error) { await rm(temporary, { force: true }); throw error; }
}

function describe(path, kind, info, prepared) {
  const video = kind === 'video' ? info.streams.find(stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic) : undefined;
  const audio = info.streams.find(stream => stream.codec_type === 'audio');
  const durationFrames = Math.floor(Number(video?.duration || info.format.duration) * FPS + 0.01);
  if (!Number.isFinite(durationFrames) || durationFrames < 1) throw fail('길이를 확인할 수 없는 파일입니다. 다른 형식으로 저장해서 다시 얹어 주세요.');
  const mimeType = video ? 'video/mp4' : prepared === 'converted' || audio.codec_name === 'pcm_s16le' ? 'audio/wav' : 'audio/mp4';
  return { path, kind, mimeType, durationFrames, hasAudio: Boolean(audio), ...(audio ? { channels: audio.channels } : {}), prepared, ...(video ? { width: video.width, height: video.height } : {}) };
}

/** Files of built-in effects are named after this. A new way of making the sounds gets a new number. */
const EFFECTS_VERSION = 1;
/** A built-in effect as a clip file. It is made from its id the first time it is used; null for an id nobody knows. */
export async function prepareEffect(mediaId, directory) {
  const media = String(mediaId).startsWith('effect_') ? effectMedia(String(mediaId).slice(7)) : null;
  if (!media) return null;
  const path = join(directory, `${media.id}_v${EFFECTS_VERSION}.wav`);
  try { await access(path); } catch { const partial = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`; await writeFile(partial, effectFile(media.effect)); await rename(partial, path); }
  return { media, path };
}

/** Sound-only clips: the version's encoded picture is copied unchanged, so this takes seconds instead of a render. */
export async function mixClipAudio({ asset, versionPath, clips, durationFrames, outputPath, onProgress, signal }) {
  const hasAudio = (await probe(versionPath, { signal })).streams.some(stream => stream.codec_type === 'audio');
  const inputs = ['-i', versionPath, ...(hasAudio ? [] : ['-f', 'lavfi', '-t', String(durationFrames / FPS), '-i', 'anullsrc=r=48000:cl=stereo'])];
  const graph = clipGraph(clips, { asset, durationFrames, firstInput: hasAudio ? 1 : 2, video: null, audio: 'base' });
  const filters = [`[${hasAudio ? 0 : 1}:a:0]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo[base]`, ...graph.filters];
  await run(ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, ...graph.args, '-filter_complex', filters.join(';'), '-map', '0:v:0', '-map', `[${graph.audio}]`, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', outputPath], { durationSeconds: durationFrames / FPS, onProgress, signal });
  const video = (await probe(outputPath, { signal })).streams.find(stream => stream.codec_type === 'video');
  if (Number(video?.nb_frames) !== durationFrames) throw new Error(`출력 프레임 검증 실패: 예상 ${durationFrames}, 실제 ${video?.nb_frames}`);
}
