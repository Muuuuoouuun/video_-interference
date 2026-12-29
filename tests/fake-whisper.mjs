import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** A stand-in for whisper.cpp's CLI: it checks the 16 kHz WAV input and writes the `-oj` JSON shape. */
export async function fakeWhisper(directory) {
  const binary = join(directory, 'whisper-cli.mjs'), model = join(directory, 'ggml-test.bin'), calls = join(directory, 'whisper-calls');
  await writeFile(model, 'not a real model');
  await writeFile(binary, `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), value = flag => args[args.indexOf(flag) + 1];
appendFileSync(${JSON.stringify(calls)}, args.join('\\n') + '\\n');
const wav = readFileSync(value('-f'));
if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 16000) process.exit(3);
writeFileSync(value('-of') + '.json', JSON.stringify({ transcription: [
  { timestamps: { from: '00:00:00,000', to: '00:00:01,500' }, offsets: { from: 0, to: 1500 }, text: ' 자막을   조금 더' },
  { offsets: { from: 1500, to: 2800 }, text: ' 크게 해 주세요' },
  { offsets: { from: 2800, to: 3000 }, text: '  ' },
]}));
`);
  return { binary, model, calls };
}
