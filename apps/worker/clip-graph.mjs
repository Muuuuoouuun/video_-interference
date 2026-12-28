import { originalGainRanges } from '../../packages/core/timeline-clips.mjs';

const FPS = 30;
/** Browsers copy a mono sound to both sides at full level; FFmpeg's default upmix would make it 3 dB quieter than the preview. */
export const stereo = channels => channels === 1 ? 'pan=stereo|c0=c0|c1=c0' : 'aformat=channel_layouts=stereo';
const seconds = frames => String(frames / FPS);
const during = range => `gte(t,${seconds(range.frameIn)})*lt(t,${seconds(range.frameOut)})`;

/**
 * FFmpeg inputs and filters that lay resolved clips (each with a local `path`) over a finished picture and sound.
 * It applies the rules the browser preview uses: contain-fit inside the region, clips above everything, linear fades.
 */
export function clipGraph(clips, { asset, durationFrames, firstInput, video, audio }) {
  const args = [], filters = [], sounds = [];
  let picture = video, input = firstInput;
  clips.forEach((clip, index) => {
    const frames = clip.frameOut - clip.frameIn, length = seconds(frames), source = input++;
    // A hair before the frame's timestamp keeps rounding from skipping the first frame.
    args.push('-ss', String(Math.max(0, clip.trimIn / FPS - (clip.kind === 'video' ? 0.001 : 0))), '-t', String(frames / FPS + 0.2), '-i', clip.path);
    if (clip.kind === 'video' && picture) {
      const box = { x: Math.round(clip.region.x * asset.width), y: Math.round(clip.region.y * asset.height), w: Math.max(2, Math.round(clip.region.w * asset.width)), h: Math.max(2, Math.round(clip.region.h * asset.height)) };
      filters.push(`[${source}:v:0]fps=30:start_time=0,scale='trunc(iw*sar/2)*2':ih,scale=w=${box.w}:h=${box.h}:force_original_aspect_ratio=decrease,setsar=1,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=${frames},setpts=PTS-STARTPTS+${seconds(clip.frameIn)}/TB[clipv${index}]`);
      filters.push(`[${picture}][clipv${index}]overlay=x=${box.x}+(${box.w}-overlay_w)/2:y=${box.y}+(${box.h}-overlay_h)/2:enable='${during(clip)}':eof_action=pass[clipped${index}]`);
      picture = `clipped${index}`;
    }
    if (!clip.hasAudio || clip.volume === 0) return;
    const fades = [clip.fadeIn ? `afade=t=in:st=0:d=${seconds(clip.fadeIn)}` : '', clip.fadeOut ? `afade=t=out:st=${seconds(Math.max(0, frames - clip.fadeOut))}:d=${seconds(clip.fadeOut)}` : ''].filter(Boolean);
    filters.push(`[${source}:a:0]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp,${stereo(clip.channels)},apad=whole_dur=${length},atrim=duration=${length},asetpts=PTS-STARTPTS,volume=${clip.volume}${fades.map(fade => `,${fade}`).join('')},adelay=${Math.round(clip.frameIn / FPS * 48000)}S:all=1[clipa${index}]`);
    sounds.push(`[clipa${index}]`);
  });
  const total = seconds(durationFrames), ducking = originalGainRanges(clips).map(range => `volume=${range.gain}:enable='${during(range)}'`);
  filters.push(`[${audio}]${[...ducking, `apad=whole_dur=${total}`, `atrim=duration=${total}`].join(',')}[original]`);
  // Levels stay as set; the limiter only catches peaks where several full-level sounds add up.
  filters.push(sounds.length ? `[original]${sounds.join('')}amix=inputs=${sounds.length + 1}:duration=first:normalize=0,alimiter=limit=0.97:level=disabled[mixed]` : '[original]anull[mixed]');
  return { args, filters, video: picture, audio: 'mixed' };
}
