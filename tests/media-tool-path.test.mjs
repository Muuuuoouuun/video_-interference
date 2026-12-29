import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, copyFile, link, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const engineUrl = new URL('../apps/worker/engine.mjs', import.meta.url).href;

test('media tools resolve from PATH and explicit overrides take precedence', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'vi-media-path-'));
  try {
    const path = name => join(directory, name + (process.platform === 'win32' ? '.exe' : ''));
    for (const name of ['ffmpeg', 'ffprobe', 'custom-video', 'custom-probe']) {
      await link(process.execPath, path(name)).catch(() => copyFile(process.execPath, path(name)));
    }
    const script = `const { ffmpegPath, ffprobePath, run } = await import(${JSON.stringify(engineUrl)});
      const identify = binary => run(binary, ['-e', 'process.stdout.write(process.argv0)']);
      console.log(JSON.stringify([await identify(ffmpegPath), await identify(ffprobePath)]));`;
    const env = { ...process.env, PATH: directory, FFMPEG_PATH: '', FFPROBE_PATH: '' };
    const first = await exec(process.execPath, ['--input-type=module', '-e', script], { env });
    assert.deepEqual(JSON.parse(first.stdout), [path('ffmpeg'), path('ffprobe')]);
    const overridden = await exec(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...env, FFMPEG_PATH: path('custom-video'), FFPROBE_PATH: path('custom-probe') },
    });
    assert.deepEqual(JSON.parse(overridden.stdout), [path('custom-video'), path('custom-probe')]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
