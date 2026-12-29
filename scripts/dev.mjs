import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

// The local editor can run beside the regular one. Separate their ports,
// database and media so two workers never write the same project by default.
const local = process.argv.includes('--local');
const providerFiles = local ? [] : ['--env-file-if-exists=.env.vertex.local', '--env-file-if-exists=.env.worker.local'];
const env = local ? {
  ...process.env,
  PORT: process.env.PORT || '4328', VI_DEV_PORT: process.env.VI_DEV_PORT || '4327',
  VI_STORAGE_ROOT: process.env.VI_STORAGE_ROOT || resolve('storage/local'),
  VI_LOCAL_ONLY: '1', VI_INTERPRETER_PROVIDER: 'local-rules', VI_VERTEX_GENERATION_ENABLED: '0',
  VI_ANTHROPIC_ENV_FILE: '', ANTHROPIC_API_KEY: '', GEMINI_API_KEY: '',
} : process.env;
const children = [
  spawn(process.execPath, ['--env-file-if-exists=.env.media.local', ...providerFiles, 'apps/worker/server.mjs'], {
    env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--config', 'apps/web/vite.config.ts'], { env, stdio: 'inherit' })
];
let shuttingDown = false;
function stop(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    if (child.connected) child.disconnect();
    else child.kill('SIGTERM');
  }
  process.exitCode = code;
}
for (const child of children) child.on('exit', code => stop(code ?? 1));
process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());
