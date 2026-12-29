import assert from 'node:assert/strict';
import test from 'node:test';
import { CAPTION_LETTERS, readTimedText, scriptCaptions, speechRuns, splitScript, spokenLength } from '../packages/core/script-captions.mjs';
import { busyTime } from './busy-time.mjs';

const texts = captions => captions.map(caption => caption.text), times = captions => captions.map(({ frameIn, frameOut }) => [frameIn, frameOut]);

test('a script is divided at its line breaks, at sentences and then where a clause ends', () => {
  assert.deepEqual(splitScript('안녕하세요 여러분.\n\n오늘은 짧은 영상을 만들어 봅니다'), ['안녕하세요 여러분.', '오늘은 짧은 영상을 만들어 봅니다']);
  assert.deepEqual(splitScript('첫 문장입니다. 두 번째 문장입니다! 세 번째는요?'), ['첫 문장입니다.', '두 번째 문장입니다!', '세 번째는요?']);
  assert.deepEqual(splitScript('네. 맞아요, 그렇게 하면 됩니다.'), ['네. 맞아요, 그렇게 하면 됩니다.']);
  const long = splitScript('이 버튼을 누르면 말이 멈춘 곳이 한꺼번에 사라지고, 마음에 들지 않으면 언제든지 되돌릴 수 있습니다.');
  assert.deepEqual(long, ['이 버튼을 누르면 말이 멈춘 곳이 한꺼번에 사라지고,', '마음에 들지 않으면 언제든지 되돌릴 수 있습니다.']);
  assert.deepEqual(splitScript('  \n '), []); assert.deepEqual(splitScript('버전 1.5를 씁니다'), ['버전 1.5를 씁니다']);
});

test('a caption never begins with a word that leans on the one before', () => {
  for (const limit of [8, 10, 12, 14, 18, 26]) for (const part of splitScript('누구나 쉽게 따라 할 수 있는 방법을 알려 드릴 때 필요한 것 세 가지를 먼저 준비해 두면 좋습니다', limit)) {
    assert.doesNotMatch(part, /^(수|때|것) /u, `${limit}: ${part}`);
  }
});

test('no word is lost or changed, however short the captions are', () => {
  const text = 'We cut the pauses, add one sound, and that is it. 그리고 자막을 넣으면 끝입니다! 아주긴단어가띄어쓰기없이계속이어지는경우도있습니다';
  for (const limit of [4, 9, 15, CAPTION_LETTERS]) assert.equal(splitScript(text, limit).join(' '), text);
});

test('spoken length counts what a voice says', () => {
  assert.equal(spokenLength('안녕하세요'), 5); assert.equal(spokenLength('beautiful scene'), 4); assert.ok(Math.abs(spokenLength('MP4') - 1.6) < 3.3);
  assert.ok(spokenLength('2026년') > 6); assert.equal(spokenLength('…!?'), 0);
});

test('subtitle files bring their own times', () => {
  const srt = '\ufeff1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>안녕하세요</i>\r\n여러분\r\n\r\n2\r\n00:01:00,100 --> 00:01:03,000\r\n{\\an8}다음 &amp; 끝\r\n';
  assert.deepEqual(readTimedText(srt), [{ frameIn: 30, frameOut: 75, text: '안녕하세요\n여러분' }, { frameIn: 1803, frameOut: 1890, text: '다음 & 끝' }]);
  assert.deepEqual(readTimedText('WEBVTT\n\nNOTE x\n\n00:01.000 --> 00:02.000 align:start\n하나\n\n00:02.000 --> 00:03.000\n둘'), [{ frameIn: 30, frameOut: 60, text: '하나' }, { frameIn: 60, frameOut: 90, text: '둘' }]);
  assert.deepEqual(texts(readTimedText('1\n00:00:01,000 --> 00:00:02,000\n하나\n2\n00:00:02,000 --> 00:00:03,000\n둘')), ['하나', '둘']);
  const result = scriptCaptions(srt, { durationFrames: 900 }); assert.equal(result.kind, 'timed'); assert.equal(result.dropped, 1); assert.equal(result.captions.length, 1);
});

test('a transcript copied with times in front of its lines is placed by them', () => {
  const copied = readTimedText('0:00\n안녕하세요 여러분\n0:04\n오늘은 자막을 넣어 봅니다\n1:10\n끝입니다');
  assert.deepEqual(copied.map(cue => [cue.frameIn, cue.text]), [[0, '안녕하세요 여러분'], [120, '오늘은 자막을 넣어 봅니다'], [2100, '끝입니다']]);
  assert.ok(copied[0].frameOut <= 120 && copied[1].frameOut < 400, 'a caption does not stay for the whole gap');
  assert.deepEqual(readTimedText('[00:01] 하나\n[00:03] 둘').map(cue => cue.text), ['하나', '둘']);
  // Times inside ordinary sentences do not make a transcript.
  assert.equal(readTimedText('오늘 3:30 약속이 있습니다\n12:00에 점심을 먹습니다\n그리고 집에 갑니다\n끝'), null);
});

test('lines stand on the speech and change at the pauses', () => {
  const pauses = [{ frameIn: 100, frameOut: 130 }, { frameIn: 250, frameOut: 300 }];
  const { kind, captions, perSecond } = scriptCaptions('첫 번째 문장을 여기서 말합니다.\n두 번째 문장은 조금 더 길게 이어집니다.\n세 번째 문장입니다.', { durationFrames: 400, pauses });
  assert.equal(kind, 'spread'); assert.deepEqual(times(captions), [[0, 107], [128, 257], [298, 400]]); assert.ok(perSecond > 3 && perSecond < 8);
});

test('more lines than pauses are divided inside the speech by their length', () => {
  const { captions } = scriptCaptions('가나다라마\n가나다라마바사아자차', { durationFrames: 300 });
  assert.deepEqual(texts(captions), ['가나다라마', '가나다라마바사아자차']); assert.ok(Math.abs(captions[1].frameIn - 100) <= 4); assert.ok(captions[0].frameOut <= captions[1].frameIn && captions[1].frameIn - captions[0].frameOut <= 2);
});

test('captions follow each other, stay inside and are long enough to be seen', () => {
  const script = Array.from({ length: 60 }, (_, index) => `${index + 1}번째로 하는 이야기는 ${'정말 '.repeat(index % 5)}짧습니다`).join('\n');
  const pauses = Array.from({ length: 40 }, (_, index) => ({ frameIn: 80 + index * 90, frameOut: 95 + index * 90 + (index % 3) * 12 })), within = { frameIn: 60, frameOut: 3700 };
  const { captions } = scriptCaptions(script, { durationFrames: 4000, pauses, within });
  assert.equal(captions.length, 60);
  for (const [index, caption] of captions.entries()) {
    assert.ok(Number.isInteger(caption.frameIn) && Number.isInteger(caption.frameOut)); assert.ok(caption.frameOut - caption.frameIn >= 15 || index === 59, `${index}: ${caption.frameOut - caption.frameIn}`);
    assert.ok(caption.frameIn >= (captions[index - 1]?.frameOut ?? within.frameIn) && caption.frameOut <= within.frameOut);
  }
});

test('a script that cannot fit is not squeezed in', () => {
  const result = scriptCaptions(Array.from({ length: 50 }, () => '긴 문장을 넣습니다').join('\n'), { durationFrames: 90 });
  assert.deepEqual(result.captions, []); assert.equal(result.dropped, 50); assert.ok(result.perSecond > 11);
  assert.deepEqual(scriptCaptions('   ', { durationFrames: 90 }).captions, []);
});

test('speech is what lies between pauses, without coughs', () => {
  assert.deepEqual(speechRuns([{ frameIn: 0, frameOut: 20 }, { frameIn: 60, frameOut: 90 }, { frameIn: 95, frameOut: 120 }], { frameIn: 0, frameOut: 200 }), [{ frameIn: 20, frameOut: 60 }, { frameIn: 120, frameOut: 200 }]);
  assert.deepEqual(speechRuns([], { frameIn: 5, frameOut: 50 }), [{ frameIn: 5, frameOut: 50 }]);
  assert.deepEqual(speechRuns([{ frameIn: 0, frameOut: 100 }], { frameIn: 0, frameOut: 100 }), [{ frameIn: 0, frameOut: 100 }]);
});

test('ten minutes of script are placed at once', () => {
  const script = Array.from({ length: 220 }, (_, index) => `${index}번 문장은 이만큼 길고 또 이어집니다`).join('\n'), pauses = Array.from({ length: 300 }, (_, index) => ({ frameIn: 40 + index * 59, frameOut: 52 + index * 59 }));
  let captions; const spent = busyTime(() => { ({ captions } = scriptCaptions(script, { durationFrames: 18000, pauses })); }); assert.equal(captions.length, 220); assert.ok(spent < 1500, `${spent} ms`);
});
