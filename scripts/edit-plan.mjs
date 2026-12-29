import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planBase, planProblems, readEditPlan, writePlanTime } from '../packages/core/edit-plan.mjs';
import { briefFor, findVersion, readWorkspace, sendPlan } from './workspace-reader.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const help = `AI에게 보낼 글을 꺼내고, 받은 편집안을 앱에 새 시안으로 넣는 명령입니다.
모델 호출이나 외부 전송은 하지 않습니다. 원본과 다른 시안은 바뀌지 않습니다.

npm run plan -- --guide [--wish "원하는 편집"] [--version 이름] [--with-transcripts]
npm run plan -- 편집안.json          앱에 새 시안으로 보내기 (앱이 켜져 있어야 함)
npm run plan -- 편집안.json --check  보내지 않고 검사만
  파일 자리에 -를 적으면 표준 입력을 읽습니다. AI의 답을 통째로 넣어도 됩니다.
  --version NAME       기준 버전의 이름이나 번호 (기본: 편집안의 base, 없으면 앱에서 열려 있는 버전)
  --with-transcripts   음성 메모의 자동 받아쓰기도 글에 포함
  --storage DIR        앱 저장 폴더 (기본 VI_STORAGE_ROOT 또는 ./storage)
  --port N             앱 포트 (기본 PORT 또는 4318)

형식: schema/edit-plan.schema.json · 설명: docs/AI편집안.md`;

function options(args) {
  const result = { storage: process.env.VI_STORAGE_ROOT || join(root, 'storage'), port: process.env.PORT || '4318' };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--guide') result.guide = true;
    else if (arg === '--check') result.check = true;
    else if (arg === '--with-transcripts') result.voice = true;
    else if (['--wish', '--version', '--storage', '--port'].includes(arg)) {
      const value = args[++index];
      if (value === undefined) throw new Error(`${arg} 값을 지정해 주세요.`);
      result[arg.slice(2)] = value;
    } else if (arg.startsWith('--') || result.file) throw new Error(`알 수 없는 인자입니다: ${arg}. --help에서 사용법을 볼 수 있습니다.`);
    else result.file = arg;
  }
  if (!/^\d{1,5}$/.test(result.port)) throw new Error('--port에는 숫자를 지정해 주세요.');
  if (!result.guide && !result.file) return { help: true };
  return { ...result, storage: resolve(result.storage) };
}
async function readInput(file) {
  if (file !== '-') return readFile(resolve(file), 'utf8').catch(() => { throw new Error(`편집안 파일을 읽지 못했습니다: ${file}`); });
  const chunks = []; for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  const input = options(process.argv.slice(2)), print = value => process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`);
  if (input.help) return print(help);
  const data = await readWorkspace(input.storage);
  if (input.guide) return print((await briefFor(data, input.storage, findVersion(data, input.version), { wish: input.wish ?? '', voice: Boolean(input.voice) })).text);
  const answer = await readInput(input.file), base = input.version ? null : planBase(answer);
  const version = base ? data.state.versions.find(item => item.id === base && item.status === 'ready') : findVersion(data, input.version);
  if (!version) throw new Error('편집안의 기준 버전(base)이 이 프로젝트에 없습니다. --guide로 글을 다시 꺼내 보내거나 --version을 지정해 주세요.');
  const { plan, errors } = readEditPlan(answer, { durationFrames: version.durationFrames, feedbackIds: data.state.comments.filter(comment => !comment.deletedAt).map(comment => comment.id) });
  if (!plan) { process.stderr.write(`${planProblems(errors)}\n`); process.exitCode = 1; return; }
  if (input.check) return print({ ok: true, title: plan.title, edits: plan.edits.length });
  const sent = await sendPlan(input.port, answer, version.id);
  if (sent.problems) { process.stderr.write(`${planProblems(sent.problems)}\n`); process.exitCode = 1; return; }
  print({ ok: true, draft: sent.label, edits: sent.editCount, before: writePlanTime(sent.baseDurationFrames), after: writePlanTime(sent.durationFrames) });
}

main().catch(error => { process.stderr.write(`${error?.message || '편집안을 처리하지 못했습니다.'}\n`); process.exitCode = 1; });
