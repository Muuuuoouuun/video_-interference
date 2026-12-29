import { wholeTimeline } from '../../packages/core/live-version.mjs';

/** Maximum number of visible scenes in one FFmpeg job. */
export const SEGMENT_LIMIT = 300;
const temporalTypes = new Set(['cut', 'trim', 'speed', 'audio']);

function editBoundaries(durationFrames, ops) {
  const boundaries = new Set([0, durationFrames]);
  for (const { type, sourceRanges } of ops) {
    if (type === 'note') continue;
    if (!Array.isArray(sourceRanges) || !sourceRanges.length) throw new Error('편집 구간이 원본 범위를 벗어났습니다.');
    for (const { frameIn, frameOut } of sourceRanges) {
      if (!Number.isInteger(frameIn) || !Number.isInteger(frameOut) || frameIn < 0 || frameOut <= frameIn || frameOut > durationFrames) {
        throw new Error('편집 구간이 원본 범위를 벗어났습니다.');
      }
      if (temporalTypes.has(type)) {
        boundaries.add(frameIn);
        boundaries.add(frameOut);
      }
    }
  }
  return [...boundaries].sort((a, b) => a - b);
}

// A boundary is an index shared by every track. Fill only the spans each operation
// touches, in snapshot order, so later speed and volume changes win independently.
function editTracks(points, ops) {
  const count = points.length - 1, index = new Map(points.map((frame, i) => [frame, i]));
  const hidden = new Uint8Array(count), speeds = Array(count).fill(1), volumes = Array(count).fill(1);
  for (const { type, sourceRanges, params } of ops) {
    if (!temporalTypes.has(type)) continue;
    const keep = type === 'trim' ? new Uint8Array(count) : null;
    for (const { frameIn, frameOut } of sourceRanges) {
      const first = index.get(frameIn), end = index.get(frameOut);
      if (type === 'cut') hidden.fill(1, first, end);
      if (type === 'trim') keep.fill(1, first, end);
      if (type === 'speed') speeds.fill(params?.factor, first, end);
      if (type === 'audio') volumes.fill(params?.volume, first, end);
    }
    // Ranges within one trim form a union. A subsequent trim keeps only the intersection.
    if (keep) for (let i = 0; i < count; i++) if (!keep[i]) hidden[i] = 1;
  }
  return { hidden, speeds, volumes };
}

export function compileTimeline(durationFrames, ops) {
  if (!Number.isInteger(durationFrames) || durationFrames < 1) throw new Error('원본 길이가 유효하지 않습니다.');
  const points = editBoundaries(durationFrames, ops);
  if (!ops.some(op => temporalTypes.has(op.type))) return wholeTimeline(durationFrames);
  const { hidden, speeds, volumes } = editTracks(points, ops);
  const map = [];
  let idealOutput = 0, outputIn = 0;
  for (let i = 0; i < hidden.length; i++) {
    if (hidden[i]) continue;
    const sourceIn = points[i], sourceOut = points[i + 1], speed = speeds[i], volume = volumes[i];
    if (!Number.isFinite(speed) || speed < 0.25 || speed > 4) throw new Error('배속은 원본 기준 0.25~4배 사이로 지정해 주세요.');
    if (!Number.isFinite(volume) || volume < 0 || volume > 2) throw new Error('음량은 0~200% 사이로 지정해 주세요.');
    // Round the accumulated duration so fractional frames carry across cuts.
    idealOutput += (sourceOut - sourceIn) / speed;
    const outputOut = Math.max(outputIn + 1, Math.round(idealOutput));
    map.push({ sourceIn, sourceOut, outputIn, outputOut, speed, volume });
    outputIn = outputOut;
  }
  if (!map.length) throw new Error('모든 영상을 삭제할 수는 없습니다. 남길 구간을 지정해 주세요.');
  if (map.length > SEGMENT_LIMIT) throw new Error(`한 영상은 최대 ${SEGMENT_LIMIT}개의 편집 구간을 지원합니다.`);
  return map;
}
