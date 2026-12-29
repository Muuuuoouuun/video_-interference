/** How long MP4 exports take on this computer: a first one, and again after small changes. Local only; the video is only read. */
import { mkdtemp, rm, writeFile, mkdir, stat } from 'node:fs/promises';
import { availableParallelism, cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { benchmarkImport } from './benchmark-import.mjs';
import { ffmpegPath, probe, renderVideo, run } from '../apps/worker/engine.mjs';

const args = Object.fromEntries(process.argv.slice(2).flatMap((value, index, list) => value.startsWith('--') ? [[value.slice(2), list[index + 1]?.startsWith('--') ? 'true' : list[index + 1] ?? 'true']] : []));
if (args.help || !args.video) {
  console.log(`사용법: node scripts/benchmark-movie.mjs --video <영상 파일> [--seconds 60] [--at-once 2,4,6] [--label 이름]

  --seconds   앞에서부터 이만큼만 잽니다. 기본 60초.
  --ingest    편집기와 똑같이 원본 전체를 먼저 불러옵니다. 불러오는 시간은 따로 기록합니다.
  --at-once   동시에 만드는 조각 수를 바꿔 가며 첫 내보내기를 비교합니다. 없으면 앱이 쓰는 값으로만 잽니다.
  --label     결과를 storage/qa/movie/<이름>.json에도 남깁니다.

처음 만들기 → 자막 하나 고치기 → 그대로 다시 → 한 군데 더 자르기 순서로 잽니다. 원본은 읽기만 하고, 만든 영상은 끝나면 지웁니다.`);
  process.exit(args.help ? 0 : 1);
}
const root = fileURLToPath(new URL('..', import.meta.url)), sourcePath = resolve(args.video), info = await probe(sourcePath);
const picture = info.streams.find(stream => stream.codec_type === 'video'), seconds = Math.min(Number(picture.duration) || Number(info.format.duration), Number(args.seconds) || 60);
const asset = { durationFrames: Math.floor(seconds * 30), fps: 30, width: picture.width - picture.width % 2, height: picture.height - picture.height % 2, hasAudio: info.streams.some(stream => stream.codec_type === 'audio') };
const at = share => Math.round(asset.durationFrames * share), op = (type, from, to, params = {}) => ({ id: `${type}-${from}`, type, params, sourceRanges: [{ frameIn: at(from), frameOut: at(to) }] });
const draft = caption => [op('cut', .1, .14), op('cut', .5, .55), op('speed', .7, .8, { factor: 1.5 }), op('subtitle', .02, .08, { text: caption, kind: 'text' }), op('subtitle', .2, .35, { text: '두 번째 자막', kind: 'text' })];
const steps = () => [['처음 만들기', draft('첫 자막입니다')], ['자막 하나 고치기', draft('첫 자막 수정')], ['그대로 다시', draft('첫 자막 수정')], ['한 군데 더 자르기', [...draft('첫 자막 수정'), op('cut', .85, .9)]]];
const work = await mkdtemp(join(tmpdir(), 'video-interference-movie-')), report = { cpu: cpus()[0]?.model, cores: availableParallelism(), ffmpeg: (await run(ffmpegPath, ['-version'])).split('\n')[0], video: { width: asset.width, height: asset.height, seconds: asset.durationFrames / 30, codec: picture.codec_name }, results: [] };
const files = {};
const measure = async (name, ops, jobs, partsAtOnce) => {
  // Each result has its own path, as in the editor. A cache hit must deliver a real, independent file.
  const outputPath = join(work, `out-${report.results.length}.mp4`);
  const began = performance.now(), { diagnostics, durationFrames } = await renderVideo({ asset, sourcePath, files, ops, outputPath, workingDirectory: join(work, jobs, 'job'), ...(partsAtOnce ? { partsAtOnce } : {}) });
  const milliseconds = Math.round((performance.now() - began) * 10) / 10;
  const row = {
    name, milliseconds, seconds: milliseconds / 1000, videoSeconds: +(durationFrames / 30).toFixed(1),
    bytes: (await stat(outputPath)).size, parts: diagnostics.parts ?? null, encodedParts: diagnostics.encodedParts ?? null,
    encodedFrames: diagnostics.encodedFrames, copiedFrames: diagnostics.copiedFrames,
    reusedMovie: diagnostics.reusedMovie ?? false, videoEncoder: diagnostics.videoEncoder, audioEncoder: diagnostics.audioEncoder,
  };
  report.results.push(row); console.log(`${name} ${row.milliseconds}ms · 영상 ${row.videoSeconds}초 · ${row.parts === null ? '한 번에 만듦' : `조각 ${row.parts}개 중 ${row.encodedParts}개를 새로 만듦`}`);
};
try {
  if (args.ingest) {
    const imported = await benchmarkImport(sourcePath, work);
    Object.assign(asset, imported.asset);
    Object.assign(files, imported.files);
    report.importMs = imported.importMs;
    Object.assign(report.video, { width: asset.width, height: asset.height, seconds: asset.durationFrames / 30 });
    console.log(`영상 불러오기 ${imported.importMs}ms`);
  }
  const scenarios = steps();
  console.log(`${report.cpu ?? '알 수 없는 CPU'} · ${report.cores}코어 · ${asset.width}×${asset.height}`);
  for (const [name, ops] of scenarios) await measure(name, ops, 'jobs');
  for (const count of (args['at-once'] ?? '').split(',').map(Number).filter(value => Number.isInteger(value) && value > 0)) await measure(`처음 만들기, 동시에 ${count}조각`, scenarios[0][1], `at-once-${count}`, count);
  if (args.label) { if (!/^[\w-]+$/.test(args.label)) throw new Error('--label에는 영문·숫자·-·_만 쓸 수 있습니다.'); const folder = join(root, 'storage/qa/movie'); await mkdir(folder, { recursive: true }); await writeFile(join(folder, `${args.label}.json`), JSON.stringify(report, null, 2)); console.log(`결과: storage/qa/movie/${args.label}.json`); }
} finally { await rm(work, { recursive: true, force: true }); }
