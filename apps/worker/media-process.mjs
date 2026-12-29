import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { constants as system, setPriority } from 'node:os';
import { join, delimiter } from 'node:path';

/**
 * An explicit env path wins. Otherwise prefer PATH so Linux and user-installed builds work,
 * then fall back to Homebrew: desktop launches on macOS may have a minimal PATH that omits it.
 */
export function resolveMediaBinary(name, explicit, { searchPath = process.env.PATH ?? '', candidates = [`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`] } = {}) {
  if (explicit) return explicit;
  const executable = path => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };
  const filename = process.platform === 'win32' && !name.endsWith('.exe') ? name + '.exe' : name;
  return [...searchPath.split(delimiter).filter(Boolean).map(folder => join(folder, filename)), ...candidates].find(executable) ?? name;
}
export const ffmpegPath = resolveMediaBinary('ffmpeg', process.env.FFMPEG_PATH);
export const ffprobePath = resolveMediaBinary('ffprobe', process.env.FFPROBE_PATH);
export const canceledError = () => Object.assign(new Error('렌더를 취소했습니다.'), { name: 'AbortError' });
export const checkCancellation = signal => { if (signal?.aborted) throw canceledError(); };
const nativeProcesses = new Set();
let mediaShuttingDown = false;

/** Stop every FFmpeg/ffprobe child, including import/context work, and wait for actual process close. */
export async function shutdownMediaProcesses() {
  mediaShuttingDown = true;
  const running = [...nativeProcesses];
  for (const process of running) process.stop();
  await Promise.all(running.map(process => process.closed));
}

/** With `quiet` the process steps back whenever something else needs the processor, such as the video playing in the app. */
export function run(binary, args, { onProgress, onOutput, durationSeconds, timeout = 900_000, quiet = false, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted || mediaShuttingDown) return reject(canceledError());
    // Run configured Node wrappers without a Unix shebang or an intervening shell.
    const script = /\.[cm]js$/i.test(binary);
    const proc = spawn(script ? process.execPath : binary, script ? [binary, ...args] : args,
      { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    if (quiet) try { setPriority(proc.pid, system.priority.PRIORITY_BELOW_NORMAL); } catch { /* It may be gone already, or the system does not allow it. */ }
    let stdout = '', stderr = '', progressBuffer = '';
    let timedOut = false, forceKill, stopRequested = false, resolveClosed;
    const abort = () => { if (stopRequested) return; stopRequested = true; proc.kill('SIGTERM'); forceKill = setTimeout(() => proc.kill('SIGKILL'), 1000); forceKill.unref(); };
    const native = { stop: abort, closed: new Promise(resolve => { resolveClosed = resolve; }) };
    nativeProcesses.add(native);
    const timer = setTimeout(() => { timedOut = true; proc.kill('SIGKILL'); }, timeout);
    const cleanup = () => { clearTimeout(timer); clearTimeout(forceKill); signal?.removeEventListener('abort', abort); nativeProcesses.delete(native); resolveClosed(); };
    signal?.addEventListener('abort', abort, { once: true });
    proc.stdout.on('data', chunk => {
      if (onOutput) { onOutput(chunk); return; }
      stdout += chunk.toString();
      if (stdout.length > 2_000_000) stdout = stdout.slice(-2_000_000);
      progressBuffer += chunk.toString();
      const lines = progressBuffer.split('\n'); progressBuffer = lines.pop();
      for (const line of lines) if (!signal?.aborted && line.startsWith('out_time_us=') && onProgress && durationSeconds) {
        // Before the first picture is written there is no time yet, or one just below zero.
        const share = Number(line.slice(12)) / 1_000_000 / durationSeconds;
        if (share >= 0) onProgress(Math.min(0.98, share));
      }
    });
    proc.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-16_000); });
    proc.on('error', error => { cleanup(); reject(new Error(`미디어 엔진을 실행하지 못했습니다: ${error.message}`)); });
    proc.on('close', code => {
      cleanup();
      if (signal?.aborted || stopRequested) reject(canceledError());
      else if (timedOut) reject(new Error('미디어 처리 시간이 초과됐습니다.'));
      else code === 0 ? resolve(stdout) : reject(new Error(`FFmpeg 처리 실패 (${code}): ${stderr.slice(-2000)}`));
    });
  });
}

export async function probe(path, { signal } = {}) {
  return JSON.parse(await run(ffprobePath, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], { timeout: 30_000, signal }));
}

/** FFmpeg reports running totals. A successful exit alone doesn't rule out early EOF. */
export function verifyWrittenFrames(report, expected) {
  const written = Number([...report.matchAll(/^frame=\s*(\d+)\s*$/gm)].at(-1)?.[1]);
  if (written !== expected) throw new Error(`영상 조각의 길이가 맞지 않습니다: 예상 ${expected}, 실제 ${written}`);
}

export async function checkLength({ outputPath, durationFrames, signal }) {
  const video = (await probe(outputPath, { signal })).streams.find(stream => stream.codec_type === 'video');
  if (Number(video?.nb_frames) !== durationFrames) throw new Error(`출력 프레임 검증 실패: 예상 ${durationFrames}, 실제 ${video?.nb_frames}`);
}
