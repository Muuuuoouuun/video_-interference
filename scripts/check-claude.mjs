import { claudeReady, requestClaude } from '../apps/worker/claude.mjs';
import { readEditPlan } from '../packages/core/edit-plan.mjs';

// No project, media or user input. A real Messages call is opt-in and bounded.
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('npm run check:claude 로 로컬 설정을 확인합니다. -- --live 를 붙이면 예제 글로 유료 요청을 한 번 보냅니다.');
} else if (args.length && (args.length !== 1 || args[0] !== '--live')) {
  console.error('사용할 수 있는 옵션은 --live 또는 --help입니다.');
  process.exitCode = 2;
} else if ((process.env.VI_INTERPRETER_PROVIDER || 'anthropic') !== 'anthropic' || !claudeReady()) {
  console.error('Claude가 설정되지 않았습니다. .env.worker.local의 공급자, 영상 전용 키와 모델을 확인해 주세요.');
  process.exitCode = 1;
} else if (!args.length) {
  console.log('Claude 키와 모델이 설정돼 있습니다. API 호출 없이 설정만 확인했습니다.');
} else {
  try {
    const text = await requestClaude({
      content: '3초 영상의 첫 1초를 삭제하는 편집안입니다. 아래 JSON만 그대로 답하세요.\n{"edits":[{"do":"cut","from":0,"to":1}]}',
      maxTokens: 256, timeout: 30_000, failure: 'Claude가 테스트 편집안을 끝까지 보내지 못했습니다.',
    });
    const { plan } = readEditPlan(text, { durationFrames: 90 });
    const [edit] = plan?.edits ?? [];
    if (plan?.edits.length !== 1 || edit.type !== 'cut' || edit.ranges.length !== 1 || edit.ranges[0].frameIn !== 0 || edit.ranges[0].frameOut !== 30) {
      throw new Error('Claude가 응답했지만 예제의 편집 구간을 확인하지 못했습니다.');
    }
    console.log('Claude API 요청 성공. 예제 편집안의 첫 30프레임 삭제 지시를 확인했습니다.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
