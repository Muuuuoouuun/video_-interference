import test from 'node:test';
import assert from 'node:assert/strict';
import { findPhrases, markPhrase, phraseIndex } from '../packages/core/phrases.mjs';

/** Talk as the app hears it: loud words with quiet breaths between them. Even numbers are words, odd ones breaths, in frames. */
const talk = (...lengths) => lengths.flatMap((length, index) => Array.from({ length }, (_, at) => index % 2 ? -62 : -18 - at % 5));
const covers = (phrases, frames) => { assert.equal(phrases[0].frameIn, 0); assert.equal(phrases.at(-1).frameOut, frames); for (let index = 1; index < phrases.length; index++) assert.equal(phrases[index].frameIn, phrases[index - 1].frameOut); for (const { frameIn, frameOut } of phrases) assert.ok(frameOut > frameIn); };
const edges = phrases => phrases.slice(1).map(phrase => phrase.frameIn);

test('a phrase is what is said between two breaths, and every frame belongs to one', () => {
  const levels = talk(90, 20, 60, 12, 75), phrases = findPhrases(levels); covers(phrases, 257);
  assert.equal(phrases.length, 3);
  for (const [edge, from, to] of [[edges(phrases)[0], 90, 110], [edges(phrases)[1], 170, 182]]) assert.ok(edge > from && edge < to, `${edge} lies inside the breath ${from}–${to}`);
  assert.equal(findPhrases(talk(90, 5, 60)).length, 1, 'a gap inside a word is no breath');
  assert.equal(findPhrases(talk(90, 20, 10, 20, 90)).length, 2, 'a single word goes with its neighbour');
  assert.deepEqual(findPhrases([]), []); assert.deepEqual(findPhrases([-20]), [{ frameIn: 0, frameOut: 1 }]);
});

test('without speech the picture divides the time, and nothing gets endlessly long', () => {
  const silent = new Array(900).fill(-90), music = Array.from({ length: 900 }, (_, frame) => -20 - frame % 3);
  for (const levels of [silent, music]) {
    const phrases = findPhrases(levels, [120, 130, 400]); covers(phrases, 900);
    assert.ok(edges(phrases).includes(120) && edges(phrases).includes(400)); assert.ok(!edges(phrases).includes(130), 'a flash is not a scene');
    assert.ok(phrases.every(phrase => phrase.frameOut - phrase.frameIn <= 270));
  }
  assert.equal(findPhrases(talk(90, 20, 90), [40]).length, 2, 'who speaks decides, not the cuts in between');
  const breathless = Array.from({ length: 400 }, (_, frame) => frame > 188 && frame < 193 ? -45 : -18), [first, second, ...more] = findPhrases(breathless); assert.equal(more.length, 0);
  assert.ok(first.frameOut > 188 && first.frameOut < 193 && second.frameIn === first.frameOut, 'a division lies at the quietest moment near the middle');
  covers(findPhrases([], [100], 450), 450);
});

test('the phrase of a frame is found at every edge', () => {
  const phrases = [{ frameIn: 0, frameOut: 30 }, { frameIn: 30, frameOut: 31 }, { frameIn: 31, frameOut: 90 }];
  assert.deepEqual([0, 29, 30, 31, 89, 90, 500].map(frame => phraseIndex(phrases, frame)), [0, 0, 1, 2, 2, 2, 2]);
});

test('one key marks the phrase under the playhead, and again takes the next one along', () => {
  const phrases = [0, 100, 180, 300].map((frameIn, index, all) => ({ frameIn, frameOut: all[index + 1] ?? 400 }));
  let marked = markPhrase(phrases, 120); assert.deepEqual(marked, { frameIn: 100, frameOut: 180 });
  marked = markPhrase(phrases, 120, marked); assert.deepEqual(marked, { frameIn: 100, frameOut: 300 });
  marked = markPhrase(phrases, 120, marked, -1); assert.deepEqual(marked, { frameIn: 0, frameOut: 300 });
  assert.deepEqual(markPhrase(phrases, 120, markPhrase(phrases, 120, marked), 1), { frameIn: 0, frameOut: 400 }, 'it stops at the ends');
  assert.deepEqual(markPhrase(phrases, 120, { frameIn: 90, frameOut: 170 }), { frameIn: 100, frameOut: 180 }, 'a stretch pulled by hand is replaced');
  assert.deepEqual(markPhrase(phrases, 350, { frameIn: 100, frameOut: 180 }), { frameIn: 300, frameOut: 400 }, 'somewhere else it begins anew');
  assert.equal(markPhrase([], 5), null);
});
