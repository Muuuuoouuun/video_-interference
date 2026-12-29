import assert from 'node:assert/strict';
import test from 'node:test';
import { createFinder } from '../packages/core/find-words.mjs';
import { SOUND_EFFECTS } from '../packages/core/sound-effects.mjs';
import { busyTime } from './busy-time.mjs';

const find = createFinder(SOUND_EFFECTS, effect => [effect.name, effect.words]), names = query => find(query).map(effect => effect.name);

test('one or two Hangul letters are enough', () => {
  assert.equal(names('쿵')[0], '쿵'); assert.equal(names('쿠')[0], '쿵'); assert.equal(names('ㅋ')[0], '쿵');
  assert.equal(names('ㄷㄷ')[0], '두둥'); assert.equal(names('두두')[0], '두둥'); assert.equal(names('띠링')[0], '띠링');
  assert.ok(names('ㅉㅉㅉ').includes('짝짝짝')); assert.ok(names('박수').includes('짝짝짝'));
});

test('a syllable that is still being typed finds what it can become', () => {
  for (const typed of ['ㅃ', '뾰', '뿅']) assert.ok(names(typed).includes('뿅'), `${typed}: ${names(typed)}`);
  for (const typed of ['ㅎ', '휘', '휙']) assert.ok(names(typed).includes('휙'), `${typed}: ${names(typed)}`);
});

test('English works too, also when the Hangul keyboard is on', () => {
  assert.ok(names('pop').includes('뿅') || names('pop').includes('퐁')); assert.deepEqual(names('ㅔㅐㅔ'), names('pop'));
  assert.deepEqual(names('POP'), names('pop')); assert.equal(names('znd')[0], '쿵');
});

test('a hit in the name stands before one in the other words, and every word has to fit', () => {
  const find2 = createFinder([{ n: '자막 지우기', w: '삭제' }, { n: '삭제', w: '' }, { n: '자막 넣기', w: '추가' }], item => [item.n, item.w]);
  assert.deepEqual(find2('삭제').map(item => item.n), ['삭제', '자막 지우기']);
  assert.deepEqual(find2('자막 추가').map(item => item.n), ['자막 넣기']); assert.deepEqual(find2('ㅈㅁ').map(item => item.n), ['자막 지우기', '자막 넣기']);
  assert.deepEqual(find2('없는말'), []); assert.equal(find2('  ').length, 3); assert.equal(find2(null).length, 3);
});

test('letters inside a syllable do not count as a beginning', () => {
  const find3 = createFinder(['각', '나'], item => [item]);
  assert.deepEqual(find3('ㄱ'), ['각']); assert.deepEqual(find3('ㅏ'), []);
});

test('searching all effects takes no noticeable time', () => {
  const spent = busyTime(() => { for (let index = 0; index < 200; index++) find('두둥'); }); assert.ok(spent / 200 < 4, `${spent / 200} ms`);
});
