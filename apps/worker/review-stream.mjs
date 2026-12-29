import { NVENC, toolVersion } from './encoding.mjs';
import { identity, publish } from './media-cache.mjs';
import { checkCancellation, ffmpegPath, ffprobePath, run, verifyWrittenFrames } from './media-process.mjs';

// The editor already needs a seekable review file. When the exact delivery
// encoder makes it, each complete, closed GOP is also usable in an export.
// Never decode a review frame to render a change: edits come from the source.
export const REVIEW_GOP = 15;

export function closedGroups(packets, frames, tick) {
  if (!Number.isInteger(tick) || tick <= 0 || !Number.isInteger(frames) || frames <= 0) return false;
  const rows = packets.trim().split(/\r?\n/);
  if (rows.length !== frames) return false;
  const seen = new Uint8Array(frames);
  return rows.every((row, index) => {
    const match = /^pts=(-?\d+)\|duration=(\d+)\|flags=(\S+)/.exec(row);
    if (!match || Number(match[2]) !== tick) return false;
    const frame = Number(match[1]) / tick;
    // B pictures can arrive out of order within one group, never across a cut.
    if (!Number.isInteger(frame) || frame >= frames || seen[frame] || Math.floor(frame / REVIEW_GOP) !== Math.floor(index / REVIEW_GOP)) return false;
    if (index % REVIEW_GOP === 0 && (frame !== index || !match[3].startsWith('K'))) return false;
    seen[frame] = 1;
    return true;
  });
}

/** Private worker metadata. A normal proxy, an old import or any changed
 * file falls back to encoding the original. No extra movie is stored. */
export async function certifyReview(sourcePath, path, stream, signal) {
  const { width, height, nb_frames, time_base } = stream;
  const frames = Number(nb_frames), [num, den] = String(time_base).split('/').map(Number);
  if (stream.codec_name !== 'h264' || stream.pix_fmt !== 'yuv420p' || stream.avg_frame_rate !== '30/1') return null;
  try {
    const [version, source, stamp, packets] = await Promise.all([
      toolVersion(), identity(sourcePath), identity(path),
      run(ffprobePath, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts,duration,flags', '-of', 'compact=p=0', path], { signal }),
    ]);
    if (!closedGroups(packets, frames, den / (num * 30))) return null;
    return { version, source, stamp, encoder: JSON.stringify(NVENC), width, height, frames, gop: REVIEW_GOP };
  } catch { checkCancellation(signal); return null; }
}

export async function reviewForParts(file, source, asset, version, encoder) {
  const review = file?.review;
  if (!review || encoder !== NVENC || review.source !== source || review.version !== version
    || review.encoder !== JSON.stringify(encoder) || review.gop !== REVIEW_GOP
    || review.width !== asset.width || review.height !== asset.height || review.frames !== asset.durationFrames) return null;
  const path = file.previewPath;
  if (await identity(path).catch(() => null) !== review.stamp) return null;
  return { path, stamp: review.stamp, frames: review.frames };
}

export function canCopyPart(part, review) {
  if (!review || part.gap || part.graphics.length || part.clips.length || part.scenes.length !== 1) return false;
  const { from, to, speed } = part.scenes[0];
  return speed === 1 && from % REVIEW_GOP === 0 && (to % REVIEW_GOP === 0 || to === review.frames)
    && to <= review.frames && to - from === part.frames;
}

// A cut can place non-contiguous runs in the same cell. Keep the runs
// separate only if this saves work without opening another encoder.
function splitAtCuts(part, review) {
  if (part.scenes.length > 4 || part.graphics.length || part.clips.length) return null;
  let offset = 0, copies = 0, saved = 0;
  const pieces = part.scenes.map(scene => {
    const piece = {
      start: part.start + offset, frameIn: part.frameIn + offset,
      frames: scene.frames, scenes: [scene], graphics: [], clips: [],
    };
    offset += scene.frames;
    if (canCopyPart(piece, review)) { copies++; saved += piece.frames; }
    return piece;
  });
  return pieces.length - copies <= 1 && saved >= 3 * REVIEW_GOP ? pieces : null;
}

/** Only encode the affected groups inside a long linear part. Keep short
 * islands together so dense captions don't launch a process for every cut. */
export function splitForReview(part, review) {
  if (!review || part.reviewStamp || part.gap || !part.scenes.length) return null;
  if (part.scenes.length > 1) return splitAtCuts(part, review);
  const { from, to, speed } = part.scenes[0];
  if (speed !== 1 || to - from !== part.frames || to > review.frames) return null;
  const changes = [...part.graphics.flatMap(item => item.ranges), ...part.clips.map(item => item.range)];
  const spans = [];
  for (let start = Math.ceil(from / REVIEW_GOP) * REVIEW_GOP; start < to; start += REVIEW_GOP) {
    const end = Math.min(start + REVIEW_GOP, review.frames);
    if (end > to || changes.some(({ frameIn, frameOut }) => frameIn < end - from && frameOut > start - from)) continue;
    if (spans.at(-1)?.end === start) spans.at(-1).end = end;
    else spans.push({ start, end });
  }
  // At either edge of a caption we can shorten the encode without
  // launching another encoder. Interior islands cost another session.
  const copy = spans.filter(({ start, end }) => {
    const edge = part.graphics.length && (start === from || end === to);
    return end - start >= (edge ? 2 : 3) * REVIEW_GOP;
  });
  if (!copy.length || copy.length > 2) return null;
  const points = [...new Set([from, ...copy.flatMap(({ start, end }) => [start, end]), to])];
  if (points.length <= 2) return null;
  return points.slice(1).map((end, i) => {
    const start = points[i], offset = start - from, frames = end - start;
    return {
      start: part.start + offset, frameIn: part.frameIn + offset, frames,
      scenes: [{ from: start, to: end, speed, frames }],
    };
  });
}

export async function copyReviewPart(part, review, signal) {
  await publish(part.path, signal, async temp => {
    const report = await run(ffmpegPath, [
      '-v', 'error', '-ss', String(part.scenes[0].from / 30), '-i', review.path,
      '-map', '0:v:0', '-c:v', 'copy', '-frames:v', String(part.frames),
      '-progress', 'pipe:1', '-nostats', '-f', 'mp4', temp,
    ], { quiet: true, signal });
    verifyWrittenFrames(report, part.frames);
    if (await identity(review.path) !== review.stamp) throw new Error('검토 영상이 바뀌었습니다.');
  });
}
