/** Local CPU benchmark for a ten-minute edit. All input is generated, with no media processes or I/O in the timer. */
import { compileTimeline } from '../apps/worker/engine.mjs';
import { movieParts } from '../apps/worker/movie-parts.mjs';
import { buildSequence } from '../packages/core/clip-sequence.mjs';
import { mapToOutput, mapToSource, sceneChanges, sourcePosition } from '../packages/core/live-version.mjs';

const duration = 18_000;
const ops = Array.from({ length: 240 }, (_, i) => ({
  type: i % 6 === 0 ? (i % 12 ? 'speed' : 'audio') : 'cut',
  sourceRanges: [{ frameIn: i * 75 + 20, frameOut: i * 75 + 33 }],
  params: { factor: 1.7, volume: 0.5 },
}));
const map = compileTimeline(duration, ops), sequence = buildSequence(map.at(-1).outputOut, [
  { id: 'a', at: 200, length: 450 }, { id: 'b', at: 3100, length: 90 },
]);
const positions = Array.from({ length: 600 }, (_, i) => i * 109 % sequence.baseFrames);
const cuts = Array.from({ length: 350 }, (_, i) => i * 47);
let checksum = 0;
const jobs = {
  compile: () => compileTimeline(duration, ops).length,
  playback: () => positions.reduce((sum, frame) => sum + sourcePosition(map, frame + 0.25), 0),
  feedback: () => positions.reduce((sum, frame) => sum + mapToOutput(map, mapToSource(map, frame, frame + 18)).length, 0),
  scenes: () => sceneChanges(map, cuts, duration).length,
  parts: () => movieParts(map, sequence).length,
};
function measure(job) {
  const run = count => {
    const start = performance.now();
    for (let i = 0; i < count; i++) checksum += job();
    return performance.now() - start;
  };
  let count = 4;
  while (run(count) < 12) count *= 2;
  const ms = Array.from({ length: 9 }, () => run(count) / count).sort((a, b) => a - b);
  return Number(ms[4].toFixed(5));
}
const milliseconds = Object.fromEntries(Object.entries(jobs).map(([key, job]) => [key, measure(job)]));
if (!Number.isFinite(checksum)) throw new Error('실행 결과가 유효하지 않습니다.');
console.log(JSON.stringify({ inputFrames: duration, edits: ops.length, segments: map.length, positions: positions.length, milliseconds }, null, 2));
