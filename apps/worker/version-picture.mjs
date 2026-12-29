import { randomUUID } from 'node:crypto';
import { copyFile, mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { isShownAt, shownSourceFrame } from '../../packages/core/live-version.mjs';
import { extractCanonicalFrames } from './canonical-frames.mjs';
import { mapLimit } from './parallel.mjs';
import { escapeFilterPath } from './scene-scores.mjs';

const fileId = url => url.split('/').at(-1);
/** Every file a version's pictures are read from. */
export const versionFileIds = version => [fileId(version.mediaUrl), ...(version.graphics ?? []).map(graphic => graphic.id)];

/**
 * Where a version's pictures come from: its own MP4, or for a live version the review copy of the original, read
 * through its edits with its captions laid over. Both give the frames the exported MP4 has.
 */
export function versionPicture(version, files) {
  const path = files[fileId(version.mediaUrl)]?.path;
  if (!version.live) return { path };
  return { path, timelineMap: version.timelineMap, graphics: (version.graphics ?? []).map(({ id, x, y, ranges }) => ({ path: files[id]?.path, x, y, ranges })) };
}
/** The part of a cache key a live version adds: other edits show other pictures of the same file. */
export const pictureKey = picture => picture.timelineMap ? { timeline: picture.timelineMap, graphics: picture.graphics.map(({ path, ...place }) => ({ image: basename(path ?? ''), ...place })) } : null;

/** The graphics as part of one filter chain, so any filter of the caller follows after them. */
function overlayFilter(graphics) {
  const chain = graphics.map((graphic, index) => `[p${index}];movie=${escapeFilterPath(graphic.path)}[g${index}];[p${index}][g${index}]overlay=x=${graphic.x}:y=${graphic.y}:eof_action=repeat`);
  return chain.length ? `null${chain.join('')}` : '';
}

/** Same result as `extractCanonicalFrames`, for the frames of any version: one image file per frame, in frame order. */
export async function extractVersionFrames({ picture, frames, filter = '', directory, signal, ...options }) {
  if (!picture.timelineMap) return extractCanonicalFrames({ videoPath: picture.path, frames, filter, directory, signal, ...options });
  if (picture.graphics.some(graphic => !graphic.path)) throw Object.assign(new Error('시안의 자막 그림을 찾지 못했습니다. 자막을 다시 저장해 주세요.'), { status: 409 });
  const groups = new Map(), plan = frames.map(frame => {
    const source = shownSourceFrame(picture.timelineMap, frame), shown = picture.graphics.filter(graphic => isShownAt(graphic.ranges, frame)), key = shown.map(graphic => picture.graphics.indexOf(graphic)).join();
    if (source === null) return null;
    if (!groups.has(key)) groups.set(key, { shown, sources: new Set(), directory: join(directory, `live-${randomUUID().slice(0, 8)}`), paths: new Map() });
    groups.get(key).sources.add(source);
    return { group: groups.get(key), source };
  });
  let runs = 0;
  await mapLimit([...groups.values()], 2, async (group, _, taskSignal) => {
    const sources = [...group.sources].sort((left, right) => left - right);
    await mkdir(group.directory, { recursive: true });
    const result = await extractCanonicalFrames({ videoPath: picture.path, frames: sources, filter: [overlayFilter(group.shown), filter].filter(Boolean).join(','), directory: group.directory, signal: taskSignal, ...options });
    runs += result.runs; sources.forEach((source, index) => group.paths.set(source, result.paths[index]));
  }, signal);
  // In slow motion several frames show one picture. Callers move the files they get, so each frame has its own.
  const given = new Set(), paths = [];
  for (const [index, item] of plan.entries()) {
    const path = item?.group.paths.get(item.source) ?? null;
    if (path && given.has(path)) { const copy = path.replace(/(\.\w+)$/, `-${index}$1`); await copyFile(path, copy); paths.push(copy); }
    else { given.add(path); paths.push(path); }
  }
  return { paths, runs };
}
