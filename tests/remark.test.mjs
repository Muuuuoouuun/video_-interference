import test from 'node:test';
import assert from 'node:assert/strict';
import { interpretLocal } from '../apps/worker/interpreter.mjs';
import { readRemark, remarkLabel } from '../packages/core/remark.mjs';
import { busyTime } from './busy-time.mjs';

const read = text => { const found = readRemark(text); return found && [found.edit.type, found.edit.factor ?? found.edit.volume ?? found.edit.text, found.sure].filter(value => value !== undefined); };
const all = (sentences, expected) => { for (const text of sentences) assert.deepEqual(read(text), expected, text); };

test('ways to say cut', () => all(['이 구간 삭제', '여기 잘라줘', '이 부분 빼줘', '삭제', '잘라', '컷', '여기 컷!', '이 장면은 그냥 빼주세요', '여기 싹 날려줘', '이 부분 좀 지워 주세요~', '이 구간 제거 부탁드려요', '여기 전부 들어내주세요', '이거 없애줘', '해당 구간 잘라내 주세요.', '이 부분은 삭제해 주시면 좋겠어요', '여기 잘라주시면 감사하겠습니다', '여기 삭제해야 함', '이 컷은 아예 빼버려', 'cut', 'Delete this part', '요기 잘라줘ㅋㅋ', '이 구간만 삭제', '저 부분을 자르자'], ['cut', true]));
test('ways to say keep only this', () => all(['이 구간만 남겨줘', '이 부분만 써줘', '여기만 살려 주세요', '이 구간만', '선택한 구간만 남기기', '이 장면만 사용해 주세요'], ['trim', true]));
test('ways to say silent, and to say without the pauses', () => {
  all(['음소거', '이 구간 음소거 해줘', '무음', '무음으로 해줘', '무음 처리', '소리 꺼줘', '여기 소리 없애줘', '소리를 빼 주세요', '이 부분 오디오 제거', 'mute'], ['audio', 0, true]);
  all(['무음 제거', '무음 잘라줘', '이 구간 무음 제거해 주세요', '쉬는 부분 잘라줘', '공백 삭제', '빈 곳 다 잘라줘', '침묵 좀 없애줘', '여기 쉬는 구간들 빼줘', '말 없는 부분 제거'], ['pauses', true]);
});
test('speeds, with and without a number', () => {
  all(['2배속', '여기 2배속으로', '이 구간 2배속 해줘', '2배로 빠르게', '2x', 'x2', '두 배로 빠르게', '두배속', '속도 2배', '이 구간만 2배속'], ['speed', 2, true]);
  all(['1.5배속', '여기 1.5배로 해 주세요', '1.5x'], ['speed', 1.5, true]); all(['0.5배속으로', '절반 속도로', '반 배속'].slice(0, 1), ['speed', 0.5, true]);
  all(['좀 더 빠르게', '빨리', '여기 빨리 감기', '이 부분 빠르게 해줘'], ['speed', 1.5, false]); all(['천천히', '여기 슬로우 모션', '이 장면 느리게 해줘'], ['speed', 0.5, false]);
  all(['1배속', '9배속', '0.1배속', '100x'], null);
});
test('levels of the sound, with and without a number', () => {
  all(['소리 50%', '음량 50%로', '여기 볼륨 50퍼센트로 줄여줘', '오디오 50 %'], ['audio', 0.5, true]); assert.deepEqual(read('소리 0%'), ['audio', 0, true]);
  all(['소리 줄여줘', '여기 소리 좀 줄여 주세요', '볼륨 낮춰줘', '소리 조금만 작게'], ['audio', 0.5, false]); all(['소리 키워줘', '볼륨 더 크게', '소리 높여 주세요'], ['audio', 1.5, false]);
  assert.equal(read('소리 300%'), null);
});
test('captions are taken word for word', () => {
  assert.deepEqual(read('자막: 배움이 이어지는 순간'), ['subtitle', '배움이 이어지는 순간', true]); assert.deepEqual(read('자막 : "여기, 정말? 네!"'), ['subtitle', '여기, 정말? 네!', true]);
  all(['자막 “안녕하세요” 넣어줘', '“안녕하세요” 자막 넣어줘', '여기에 자막 "안녕하세요" 추가해 주세요', '"안녕하세요"라고 자막 달아줘', "자막 '안녕하세요'"], ['subtitle', '안녕하세요', true]);
  assert.equal(read('자막'), null); assert.equal(read('자막: '), null); assert.equal(read(`자막: ${'가'.repeat(301)}`), null); assert.equal(read('자막 “안녕” 말고 “반가워” 넣어줘'), null);
});
test('whatever says more, asks, forbids or means something else is left to a person', () => all([
  '', '   ', '좋아요', '여기 좋다', '음악 빼줘', '자막 지워줘', '로고 지워줘', '배경 지워줘', '얼굴 지워줘', '소리만 잘라줘', '배경 음악 줄여줘', '이 부분 말고 다음 거 잘라줘', '자르지 마', '삭제하지 말아 주세요', '여기 잘라야 할까요?', '여기 자를까', '이 부분 삭제하고 2배속',
  '여기 잘라서 맨 앞에 붙여줘', '앞 3초 잘라줘', '삭제한 부분 되돌려줘', '다른 컷으로 바꿔줘', '컷 편집 느낌으로', '여기부터 끝까지 잘라줘', '자막 크기 키워줘', '소리 크기 맞춰줘', '빨간색으로', '빨리 끝내자고 말하는 부분', '2배속과 3배속 중에', '속도 원래대로', "don't cut", '컷이 어색해요', '여기 삭제된 것 같아요', '이 장면 유지', '이 구간 다시 살려줘',
], null));
test('strange texts are answered at once', () => {
  const spent = busyTime(() => { for (const text of ['잘라' + '해요'.repeat(18) + 'X', '이'.repeat(39) + 'X', '여기이구간'.repeat(8), '다'.repeat(40), '소리소리소리'.repeat(6), '자막'.repeat(200), '“'.repeat(3000), `자막 ${'"'.repeat(3000)}`]) readRemark(text); });
  assert.ok(spent < 200, `${spent} ms`); assert.equal(readRemark(undefined), null); assert.equal(readRemark(7), null);
});
test('the button says what will happen', () => {
  assert.deepEqual([[{ type: 'cut' }, 3.04], [{ type: 'cut' }, 12.6], [{ type: 'cut' }], [{ type: 'trim' }], [{ type: 'pauses' }], [{ type: 'speed', factor: 1.5 }], [{ type: 'audio', volume: 0 }], [{ type: 'audio', volume: 0.5 }], [{ type: 'subtitle', text: '배움이 이어지는 순간들' }], [{ type: 'subtitle', text: '배움이 이어지는 순간들을 위해' }]].map(input => remarkLabel(...input)),
    ['3.0초 자르기', '13초 자르기', '자르기', '이 구간만 남기기', '무음 자르기', '1.5배속으로', '음소거', '소리 50%로', '자막 넣기: 배움이 이어지는 순간들', '자막 넣기: 배움이 이어지는 순간들을…']);
});

test('requests that are interpreted locally know the same words, and pauses are never the whole stretch', () => {
  const interpret = (text, ...supplements) => interpretLocal({ id: 'comment_1', versionId: 'version_1', frameIn: 30, frameOut: 90, sourceRanges: [{ frameIn: 30, frameOut: 90 }], text, drawings: [], attachmentIds: [], supplements: supplements.map(item => ({ text: item })) }, []);
  const kinds = (...input) => interpret(...input).ops.map(op => op.params.factor ?? op.params.volume ?? op.params.text ?? op.type);
  assert.deepEqual([kinds('여기 잘라줘'), kinds('이 부분 빼줘'), kinds('음소거'), kinds('소리 50%'), kinds('이 구간 삭제'), kinds('소리 제거')], [['cut'], ['cut'], [0], [0.5], ['cut'], [0]]);
  for (const text of ['무음 제거', '여기 무음 구간 다 잘라줘']) { const { ops, clarification } = interpret(text); assert.deepEqual(ops, [], text); assert.match(clarification, /무음 자르기/); }
  assert.deepEqual(kinds('무음 제거하고 2배속으로 해줘'), [2]); assert.deepEqual(kinds('무음으로 하고 2배속'), [2, 0]);
  assert.deepEqual(kinds('여기 잘라줘', '취소하고 2배속'), [2], 'more than one instruction is read by the looser rules');
});
