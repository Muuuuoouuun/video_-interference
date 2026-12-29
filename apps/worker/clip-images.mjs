import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { run } from './media-process.mjs';
import { IMAGE_FRAMES } from '../../packages/core/timeline-clips.mjs';

const fail = message => Object.assign(new Error(message), { status: 400 });
export const IMAGE_MAX_BYTES = 100_000_000;
/** Enough for a full 4K picture on a dense screen; photos of a phone are three times as large. */
const LONGEST_SIDE = 2560, MOST_PIXELS = 200_000_000;
const FORMATS = ['jpeg', 'png', 'webp', 'gif', 'tiff', 'svg', 'heif'];

/**
 * Makes an uploaded image ready to be shown and laid into an MP4: upright, in sRGB and not larger than it can be seen.
 * Null when the file is not a still image, such as music, a video or a moving GIF.
 */
export async function prepareClipImage({ uploadPath, directory, id, platform = process.platform, signal }) {
  const sharp = (await import('sharp')).default, open = path => sharp(path, { limitInputPixels: MOST_PIXELS, failOn: 'error' });
  let info, source = uploadPath, unpacked = null;
  try { info = await open(source).metadata(); } catch { return null; }
  if (!FORMATS.includes(info.format) || info.pages > 1 && info.format === 'gif' || !info.width || !info.height) return null;
  const path = join(directory, `${id}.img`), partial = `${path}.${randomUUID()}.tmp`;
  try {
    // Photos of an iPhone. Their pictures are packed in a way only the system can open.
    if (info.format === 'heif' && info.compression !== 'av1') {
      if (platform !== 'darwin') throw fail('HEIC 사진은 이 컴퓨터에서 열 수 없습니다. JPG나 PNG로 저장해서 다시 얹어 주세요.');
      unpacked = join(directory, `${id}.unpacked.jpg`); await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '95', uploadPath, '--out', unpacked], { timeout: 60_000, signal }); source = unpacked;
    }
    // An SVG has no pixels of its own, so it is drawn as large as it can be shown.
    const scale = info.format === 'svg' ? LONGEST_SIDE / Math.max(info.width, info.height) : 1, picture = info.format === 'svg' ? sharp(source, { limitInputPixels: MOST_PIXELS, density: Math.min(100_000, 72 * scale) }) : open(source);
    picture.rotate().resize(LONGEST_SIDE, LONGEST_SIDE, { fit: 'inside', withoutEnlargement: true }).toColourspace('srgb');
    const written = await (info.hasAlpha ? picture.png({ compressionLevel: 6 }) : picture.jpeg({ quality: 93, chromaSubsampling: '4:4:4' })).toFile(partial);
    signal?.throwIfAborted(); await rename(partial, path);
    return { path, kind: 'image', mimeType: info.hasAlpha ? 'image/png' : 'image/jpeg', durationFrames: IMAGE_FRAMES, hasAudio: false, prepared: 'converted', width: written.width, height: written.height };
  } catch (error) {
    await rm(partial, { force: true });
    if (error.status || signal?.aborted) throw error;
    throw fail('이 이미지는 읽을 수 없습니다. JPG나 PNG로 저장해서 다시 얹어 주세요.');
  } finally { if (unpacked) await rm(unpacked, { force: true }); }
}

/**
 * The image of a clip at the very size it is shown in the video, and where it goes: whole, in the middle of its region,
 * as in the preview. It is kept, because every part of an export and every export after it need the same one.
 */
export async function placeClipImage({ path: source, region }, asset, directory) {
  const sharp = (await import('sharp')).default, [{ size, mtimeMs }, { width, height }] = await Promise.all([stat(source), sharp(source).metadata()]);
  const box = { x: region.x * asset.width, y: region.y * asset.height, w: Math.max(2, region.w * asset.width), h: Math.max(2, region.h * asset.height) }, scale = Math.min(box.w / width, box.h / height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), key = createHash('sha256').update(JSON.stringify(['clip-image-v1', source, size, mtimeMs, w, h])).digest('hex');
  const place = { path: join(directory, `${key}.png`), key, x: Math.round(box.x + (box.w - w) / 2), y: Math.round(box.y + (box.h - h) / 2) };
  try { await access(place.path); return place; } catch { /* Not made yet. */ }
  const partial = `${place.path}.${randomUUID()}.tmp`; await mkdir(directory, { recursive: true });
  try { await sharp(source).resize(w, h, { fit: 'fill' }).png({ compressionLevel: 2 }).toFile(partial); await rename(partial, place.path); return place; }
  catch (error) { await rm(partial, { force: true }); throw error; }
}
