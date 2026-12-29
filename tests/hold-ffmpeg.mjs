/** A controllable FFmpeg invocation used to test cancellation and coalescing. */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';

const args = process.argv.slice(2), command = args.join(' ');
const { VI_REAL_FFMPEG, VI_HOLD_MATCH, VI_HOLD_PATH, VI_HOLD_CALLS } = process.env;
if (VI_HOLD_MATCH.split('|').every(part => command.includes(part))) {
  appendFileSync(VI_HOLD_CALLS, 'started\n');
  while (existsSync(VI_HOLD_PATH)) await pause(50);
}
const child = spawn(VI_REAL_FFMPEG, args, { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.once('exit', code => { process.exitCode = code ?? 1; });
