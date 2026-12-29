/**
 * Finds things by a few typed letters: effects, commands, files. Made for fast typing in Korean, so `ㅋ` finds 쿵,
 * `ㄷㄷ` finds 두둥, a syllable that is still being typed (`두두`, `쿠`) finds what it can still become, and English typed
 * with the Hangul keyboard on (`ㅔㅐㅔ` for pop) is read as the keys that were pressed. Nothing here is a model; it is
 * plain comparison of letters.
 */
const LEADS = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const VOWELS = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
const TAILS = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];
/** Letters made of two key presses, so that a half-typed one still matches the whole. */
const PAIRS = { ㅘ: 'ㅗㅏ', ㅙ: 'ㅗㅐ', ㅚ: 'ㅗㅣ', ㅝ: 'ㅜㅓ', ㅞ: 'ㅜㅔ', ㅟ: 'ㅜㅣ', ㅢ: 'ㅡㅣ', ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' };
/** The Latin key under each Hangul key (two-set layout). */
const KEYS = { ㅂ: 'q', ㅈ: 'w', ㄷ: 'e', ㄱ: 'r', ㅅ: 't', ㅛ: 'y', ㅕ: 'u', ㅑ: 'i', ㅐ: 'o', ㅔ: 'p', ㅁ: 'a', ㄴ: 's', ㅇ: 'd', ㄹ: 'f', ㅎ: 'g', ㅗ: 'h', ㅓ: 'j', ㅏ: 'k', ㅣ: 'l', ㅋ: 'z', ㅌ: 'x', ㅊ: 'c', ㅍ: 'v', ㅠ: 'b', ㅜ: 'n', ㅡ: 'm', ㅃ: 'Q', ㅉ: 'W', ㄸ: 'E', ㄲ: 'R', ㅆ: 'T', ㅒ: 'O', ㅖ: 'P' };
const HANGUL = Object.fromEntries(Object.entries(KEYS).map(([jamo, key]) => [key, jamo]));
const isLead = letter => LEADS.includes(letter);
const split = letters => [...letters].map(letter => PAIRS[letter] ?? letter).join('');

/** Every letter of a text as pressed on the keyboard; a syllable's first letter is marked so words can be told apart. */
function letters(text) {
  const result = [];
  let boundary = true;
  for (const sign of String(text ?? '').normalize('NFC').toLowerCase()) {
    const code = sign.charCodeAt(0) - 0xac00;
    if (code >= 0 && code < 11172) {
      const lead = LEADS[Math.floor(code / 588)], rest = split(VOWELS[Math.floor(code / 28) % 21]) + split(TAILS[code % 28]);
      result.push({ letter: lead, syllable: true, word: boundary }); for (const letter of rest) result.push({ letter, syllable: false, word: false });
      boundary = false;
    } else if (/[\p{L}\p{N}]/u.test(sign)) {
      // A single jamo such as ㅋㅋ stands for itself.
      for (const letter of split(sign)) { result.push({ letter, syllable: true, word: boundary }); boundary = false; }
    } else boundary = true;
  }
  return result;
}
const plain = text => letters(text).map(item => item.letter).join('');

/** Hangul typed while English was meant, and the other way round: `ㅔㅐㅔ` → `pop`, `znd` → `쿵` as letters. */
const otherKeyboard = text => [...text].map(letter => KEYS[letter]?.toLowerCase() ?? HANGUL[letter] ?? letter).join('');

/** 3: from the first word on, 2: from any word, 1: anywhere on a syllable, 0: not there. */
function place(target, wanted, leadsOnly) {
  let best = 0;
  const source = leadsOnly ? target.filter(item => item.syllable) : target;
  for (let start = 0; start + wanted.length <= source.length; start++) {
    if (!source[start].syllable) continue;
    let at = 0; while (at < wanted.length && source[start + at].letter === wanted[at]) at++;
    if (at === wanted.length) best = Math.max(best, start === 0 ? 3 : source[start].word ? 2 : 1);
  }
  return best;
}

/** How well one word of the query fits one text; whole letters count more than first letters only. */
function fit(target, query) {
  const wanted = [...plain(query)];
  if (!wanted.length) return 0;
  let score = place(target, wanted, false) * 2;
  if (wanted.every(isLead)) score = Math.max(score, place(target, wanted, true) * 2 - 1);
  if (!score) { const other = [...split(otherKeyboard(query.normalize('NFC').toLowerCase().match(/[가-힣]/) ? plain(query) : query.toLowerCase()))]; if (other.length > 1 && other.join('') !== wanted.join('')) score = place(target, other, false) / 2; }
  return score;
}

/**
 * A finder over `items`. `texts(item)` gives what an item is found by, its name first; a hit in the name counts most.
 * Every word of the query has to be found. Equal hits keep the order of the list, so frequent things can stand first.
 */
export function createFinder(items, texts) {
  const entries = items.map((item, index) => ({ item, index, texts: texts(item).filter(Boolean).map(letters) }));
  return query => {
    const words = String(query ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return items.slice();
    const found = [];
    for (const { item, index, texts: targets } of entries) {
      let total = 0;
      for (const word of words) {
        let best = 0;
        for (const [order, target] of targets.entries()) { const score = fit(target, word); if (score) best = Math.max(best, score + (order ? 0 : 10)); }
        if (!best) { total = 0; break; }
        total += best;
      }
      if (total) found.push({ item, index, total });
    }
    return found.sort((a, b) => b.total - a.total || a.index - b.index).map(({ item }) => item);
  };
}
