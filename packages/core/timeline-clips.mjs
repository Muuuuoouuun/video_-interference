import { mapFrameBetweenVersions, nextSurvivingFrame } from './comment-projection.mjs';

/**
 * Music and video laid over a version. Clips are a live layer: the browser plays them next to the version's own
 * video, so placing, moving or trimming one never encodes anything. Only an explicit MP4 export bakes them in, and
 * both sides read the same resolved list from here, so the file matches what was previewed.
 *
 * Placement is canonical 30 fps and half-open. `trimIn` counts frames into the clip's own media.
 */
const FPS = 30;
export const CLIP_LIMIT = 40;
export const CLIP_MIN_FRAMES = 3;
export const CLIP_FADE_MAX_FRAMES = 300;
export const CLIP_FULL_REGION = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const invalid = message => Object.assign(new Error(message), { status: 400 });
const EDITABLE = ['versionId', 'startFrame', 'trimIn', 'durationFrames', 'volume', 'originalVolume', 'fadeIn', 'fadeOut', 'region'];

/** Checks a complete placement and returns only known fields. Throws a readable 400 error. */
export function validateClip(value, media, version) {
  if (!media) throw invalid('얹을 음악이나 영상 파일을 찾지 못했습니다.');
  if (!version) throw invalid('클립을 얹을 버전을 찾지 못했습니다.');
  const { startFrame, trimIn, durationFrames, volume, originalVolume, fadeIn, fadeOut, region } = value;
  if (!Number.isInteger(startFrame) || startFrame < 0 || startFrame >= version.durationFrames) throw invalid('클립 시작 위치가 영상 범위를 벗어났습니다.');
  if (!Number.isInteger(trimIn) || trimIn < 0 || !Number.isInteger(durationFrames) || durationFrames < Math.min(CLIP_MIN_FRAMES, media.durationFrames) || trimIn + durationFrames > media.durationFrames) throw invalid('클립에서 쓸 구간이 파일 길이를 벗어났습니다.');
  for (const [name, gain] of [['클립', volume], ['원본', originalVolume]]) if (!Number.isFinite(gain) || gain < 0 || gain > 1) throw invalid(`${name} 음량은 0~100% 사이로 지정해 주세요.`);
  for (const fade of [fadeIn, fadeOut]) if (!Number.isInteger(fade) || fade < 0 || fade > CLIP_FADE_MAX_FRAMES) throw invalid('페이드는 0~10초 사이로 지정해 주세요.');
  const clean = { mediaId: media.id, versionId: version.id, startFrame, trimIn, durationFrames, volume, originalVolume, fadeIn, fadeOut };
  if (media.kind !== 'video') {
    if (region !== undefined) throw invalid('화면 위치는 영상 클립에서만 지정할 수 있습니다.');
    return clean;
  }
  if (!region || typeof region !== 'object' || Object.keys(region).some(key => !['x', 'y', 'w', 'h'].includes(key)) || ![region.x, region.y, region.w, region.h].every(Number.isFinite) || region.x < 0 || region.y < 0 || region.w < 0.05 || region.h < 0.05 || region.x + region.w > 1 + 1e-9 || region.y + region.h > 1 + 1e-9) throw invalid('클립 화면 위치는 영상 안에서 5% 이상이어야 합니다.');
  return { ...clean, region: { x: region.x, y: region.y, w: Math.min(region.w, 1 - region.x), h: Math.min(region.h, 1 - region.y) } };
}

const plainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A new clip plays the whole file from the playhead at full level unless the caller says otherwise. */
export function createClipPlacement(input, media, version) {
  if (!plainObject(input) || Object.keys(input).some(key => key !== 'mediaId' && !EDITABLE.includes(key))) throw invalid('클립 형식이 유효하지 않습니다.');
  const trimIn = input.trimIn ?? 0;
  return validateClip({
    trimIn, durationFrames: media ? media.durationFrames - trimIn : 0, volume: 1, originalVolume: 1, fadeIn: 0, fadeOut: 0,
    ...(media?.kind === 'video' ? { region: { ...CLIP_FULL_REGION } } : {}), ...input,
  }, media, version);
}

/** `startFrame` belongs to a version, so moving a clip always names the version it was moved on. */
export function patchClipPlacement(clip, patch, media, versions) {
  if (!plainObject(patch) || !Object.keys(patch).length || Object.keys(patch).some(key => !EDITABLE.includes(key))) throw invalid('지원하지 않는 클립 값입니다.');
  if ((patch.versionId === undefined) !== (patch.startFrame === undefined)) throw invalid('클립을 옮길 때는 버전과 시작 위치를 함께 지정해 주세요.');
  return validateClip({ ...clip, ...patch }, media, versions.find(item => item.id === (patch.versionId ?? clip.versionId) && item.status === 'ready'));
}

/** Where a clip starts on `version`. It follows its scene; if that scene was cut it starts at the next one left. */
function clipStart(clip, versions, version) {
  if (clip.versionId === version.id) return clip.startFrame < version.durationFrames ? clip.startFrame : null;
  const authored = versions.find(item => item.id === clip.versionId);
  return mapFrameBetweenVersions(authored, version, clip.startFrame) ?? nextSurvivingFrame(authored, version, clip.startFrame);
}

/**
 * The clips as they play on one version, back to front. Length is kept when a version was cut or sped up, so music
 * does not jump; only the end of the video shortens a clip.
 */
export function resolveClips(clips, media, versions, version) {
  if (!version) return [];
  const files = new Map(media.map(item => [item.id, item]));
  return clips.flatMap(clip => {
    const file = files.get(clip.mediaId), frameIn = file ? clipStart(clip, versions, version) : null;
    if (frameIn === null) return [];
    const frameOut = Math.min(version.durationFrames, frameIn + clip.durationFrames);
    return [{ id: clip.id, mediaId: file.id, kind: file.kind, name: file.name, mediaUrl: file.mediaUrl, hasAudio: file.hasAudio, channels: file.channels, frameIn, frameOut, trimIn: clip.trimIn, volume: clip.volume, originalVolume: clip.originalVolume, fadeIn: clip.fadeIn, fadeOut: clip.fadeOut, ...(file.kind === 'video' ? { region: clip.region } : {}) }];
  });
}

/** Identifies one audible and visible result, so an exported file can be recognized as out of date. */
export function clipSignature(versionId, resolved) {
  return JSON.stringify([versionId, ...resolved.map(clip => [clip.mediaId, clip.frameIn, clip.frameOut, clip.trimIn, clip.volume, clip.originalVolume, clip.fadeIn, clip.fadeOut, clip.region ? [clip.region.x, clip.region.y, clip.region.w, clip.region.h] : 0])]);
}

/** Splits at a frame of the version the clip was resolved on. Fades stay at the outer ends. */
export function splitClip(clip, resolved, versionId, frame) {
  const offset = frame - resolved.frameIn;
  if (!Number.isInteger(offset) || offset < CLIP_MIN_FRAMES || clip.durationFrames - offset < CLIP_MIN_FRAMES || frame >= resolved.frameOut) return null;
  return {
    left: { ...clip, durationFrames: offset, fadeOut: 0 },
    right: { ...clip, versionId, startFrame: frame, trimIn: clip.trimIn + offset, durationFrames: clip.durationFrames - offset, fadeIn: 0 },
  };
}

const activeAt = (clip, seconds) => seconds >= clip.frameIn / FPS - 1e-6 && seconds < clip.frameOut / FPS - 1e-6;

/** Linear fades, the same curve as the exporter's `afade` default. */
export function clipGain(clip, seconds) {
  if (!activeAt(clip, seconds)) return 0;
  const since = seconds - clip.frameIn / FPS, left = clip.frameOut / FPS - seconds;
  const rise = clip.fadeIn ? clamp(since * FPS / clip.fadeIn, 0, 1) : 1, fall = clip.fadeOut ? clamp(left * FPS / clip.fadeOut, 0, 1) : 1;
  return clip.volume * rise * fall;
}

/** The version's own sound while clips play: the quietest request wins where clips overlap. */
export function originalGain(clips, seconds) {
  return clips.reduce((gain, clip) => activeAt(clip, seconds) ? Math.min(gain, clip.originalVolume) : gain, 1);
}

/** The same rule as `originalGain`, as non-overlapping frame ranges for the exporter. Full level is omitted. */
export function originalGainRanges(clips) {
  const points = [...new Set(clips.flatMap(clip => [clip.frameIn, clip.frameOut]))].sort((a, b) => a - b), ranges = [];
  for (let index = 0; index < points.length - 1; index++) {
    const frameIn = points[index], frameOut = points[index + 1], gain = originalGain(clips, frameIn / FPS), previous = ranges.at(-1);
    if (gain === 1) continue;
    if (previous?.frameOut === frameIn && previous.gain === gain) previous.frameOut = frameOut;
    else ranges.push({ frameIn, frameOut, gain });
  }
  return ranges;
}

/** Beyond this a jump is less noticeable than catching up; below it the clip briefly runs a little faster or slower. */
const SEEK_DRIFT = 0.25, NUDGE_DRIFT = 0.045, SETTLED_DRIFT = 0.012, NUDGE = 0.05, STILL_DRIFT = 0.017;

/**
 * What one clip's media element should do now, given where the version's video is. Every decision is derived from the
 * main video's clock, so seeking, looping, buffering and speed changes need no separate handling.
 */
export function planClipPlayback(clip, { seconds, playing, mediaTime, mediaPaused, mediaSeeking = false, correcting = false, startLead = 0 }) {
  const active = activeAt(clip, seconds), gain = clipGain(clip, seconds);
  // Before its start a clip waits on its first frame, so it can begin without loading.
  const target = clip.trimIn / FPS + clamp(seconds - clip.frameIn / FPS, 0, (clip.frameOut - clip.frameIn) / FPS);
  const drift = mediaTime - target, still = { active, gain, play: false, rate: 1, correcting: false };
  // Sound needs a moment to come out after play(), so a clip starts silently that much early and is heard on its frame.
  if (playing && !mediaSeeking && seconds < clip.frameIn / FPS && clip.frameIn / FPS - seconds <= startLead && (!mediaPaused || Math.abs(drift) <= STILL_DRIFT)) return { ...still, play: true, seekTo: null };
  if (!active || !playing) return { ...still, seekTo: !mediaSeeking && seconds < clip.frameOut / FPS && Math.abs(drift) > STILL_DRIFT ? target : null };
  if (mediaSeeking) return { ...still, play: true, seekTo: null };
  if (Math.abs(drift) > (mediaPaused ? NUDGE_DRIFT : SEEK_DRIFT)) return { ...still, play: true, seekTo: target };
  const nudge = Math.abs(drift) > (correcting ? SETTLED_DRIFT : NUDGE_DRIFT);
  return { ...still, play: true, seekTo: null, rate: nudge ? 1 - Math.sign(drift) * NUDGE : 1, correcting: nudge };
}

/**
 * Clips worth keeping loaded: playing now or soon. A browser opens at most six connections to one server, so beyond
 * `limit` only the nearest ones load; clips playing at `frame` are always kept.
 */
export function clipsNear(clips, frame, { ahead = 20 * FPS, behind = 2 * FPS, limit = 4 } = {}) {
  const near = clips.filter(clip => frame >= clip.frameIn - ahead && frame < clip.frameOut + behind);
  const distance = clip => frame < clip.frameIn ? clip.frameIn - frame : frame >= clip.frameOut ? ahead + frame - clip.frameOut : 0;
  const kept = new Set([...near].sort((a, b) => distance(a) - distance(b)).filter((clip, index) => index < limit || distance(clip) === 0));
  return near.filter(clip => kept.has(clip));
}

const REGION_MARGIN = 0.03;
export const CLIP_POSITIONS = Object.freeze(['full', 'top-left', 'top-right', 'center', 'bottom-left', 'bottom-right']);

/**
 * A picture-in-picture box at a named position. `size` is the share of the frame its longer side takes and `aspect`
 * the clip's shape relative to the frame, so a vertical phone clip sits right in the corner without side gaps.
 */
export function placeRegion(position, size, aspect = 1) {
  if (position === 'full') return { ...CLIP_FULL_REGION };
  const length = clamp(size, 0.1, 1 - 2 * REGION_MARGIN), w = Math.max(0.05, length * Math.min(1, aspect)), h = Math.max(0.05, length / Math.max(1, aspect));
  const at = (near, far, side) => position.includes(near) ? REGION_MARGIN : position.includes(far) ? 1 - side - REGION_MARGIN : (1 - side) / 2;
  return { x: at('left', 'right', w), y: at('top', 'bottom', h), w, h };
}

/** The named position a box stands at, so the controls can be read back from a saved clip. */
export function regionPlacement(region, aspect = 1) {
  if (region.w > 0.99 && region.h > 0.99) return { position: 'full', size: 1 };
  const size = Math.max(region.w, region.h), distance = name => { const box = placeRegion(name, size, aspect); return Math.hypot(box.x - region.x, box.y - region.y); };
  return { position: CLIP_POSITIONS.slice(1).reduce((best, name) => distance(name) < distance(best) ? name : best), size };
}

/** Rows for the timeline: video above sound, and clips that overlap in time never share a row. */
export function layoutClipLanes(clips) {
  const lanes = [];
  for (const kind of ['video', 'audio']) {
    const rows = [];
    for (const clip of clips.filter(item => item.kind === kind).sort((a, b) => a.frameIn - b.frameIn || a.frameOut - b.frameOut)) {
      const row = rows.find(items => items.at(-1).frameOut <= clip.frameIn);
      if (row) row.push(clip); else rows.push([clip]);
    }
    lanes.push(...rows.map(items => ({ kind, clips: items })));
  }
  return lanes;
}

/** The closest snap point within `threshold` frames, or the frame itself. */
export function snapFrame(frame, points, threshold) {
  let best = frame, distance = threshold;
  for (const point of points) if (Math.abs(point - frame) <= distance) { best = point; distance = Math.abs(point - frame); }
  return best;
}

/**
 * A drag on the body ('move') or an edge ('start' | 'end') as a placement on the current version.
 * `resolved` is the clip when the drag began and `delta` the pointer distance in frames.
 */
export function dragClip(resolved, mediaFrames, mode, delta, { durationFrames, points = [], threshold = 0 }) {
  const length = resolved.frameOut - resolved.frameIn, minimum = Math.min(CLIP_MIN_FRAMES, mediaFrames);
  if (mode === 'move') {
    const raw = resolved.frameIn + delta, start = snapFrame(raw, points, threshold), end = snapFrame(raw + length, points, threshold);
    // Whichever edge is nearer to a snap point decides; both edges move together.
    const byStart = start !== raw, byEnd = end !== raw + length;
    const snapped = byStart && (!byEnd || Math.abs(start - raw) <= Math.abs(end - raw - length)) ? start : byEnd ? end - length : raw;
    return { startFrame: clamp(Math.round(snapped), 0, durationFrames - 1) };
  }
  if (mode === 'start') {
    const lowest = Math.max(0, resolved.frameIn - resolved.trimIn), highest = resolved.frameOut - minimum;
    const startFrame = clamp(Math.round(snapFrame(resolved.frameIn + delta, points, threshold)), lowest, Math.max(lowest, highest)), moved = startFrame - resolved.frameIn;
    return { startFrame, trimIn: resolved.trimIn + moved, durationFrames: length - moved };
  }
  const highest = Math.min(durationFrames, resolved.frameIn + mediaFrames - resolved.trimIn);
  const frameOut = clamp(Math.round(snapFrame(resolved.frameOut + delta, points, threshold)), Math.min(highest, resolved.frameIn + minimum), highest);
  return { durationFrames: frameOut - resolved.frameIn };
}
