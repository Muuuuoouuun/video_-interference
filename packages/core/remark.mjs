/**
 * Reads a short remark as one edit, by plain rules on this computer: no model, no guess about what it does not know.
 * It is meant for the button beside a remark ("이 구간 삭제" → 삭제), so it is careful: every word has to be one it
 * understands. When anything is left over, the remark says more than that, and the answer is null.
 */

const SPACE = /[\s.,!~…·ㅋㅎㅠㅜ^;]+/g;
/** Where something happens. The stretch or moment the remark belongs to already says that. */
const PLACE = '(?:(?:선택(?:한|된)?|해당|이|그|저|요|여기)?(?:구간|부분|장면|컷|대목|영상|화면|곳|데|거|것)|여기|저기|거기|요기|이|현재|지금)(?:에서부터|에서|부터|까지|은|는|을|를|이|가|에|도|의|로|으로|만)?';
/** Words that change nothing. */
const FILLER = '좀|조금만|그냥|전부|모두|다|싹|통째로|완전히|완전|아예|일단|한번|제발|please|this|here|the|part|scene';
/** How a wish ends in Korean, after the word that says what to do. */
const ENDING = '해주시면감사하겠습니다|해주시면좋겠습니다|해주시면좋겠어요|해주면좋겠어요|해주면좋겠어|하면좋겠어요|하면좋겠어|하는게좋겠어요|하는게좋겠어|하는게좋을듯|해주실수있나요|해주세요|해주십시오|해주셈|해줘요|해줘|해줄래|해주라|해야돼|해야함|해야해|해야지|해요|해라|해|했으면좋겠어요|했으면좋겠어|하기|하자|하세요|하십시오|함|할것|주시면감사하겠습니다|주시면좋겠습니다|주시면좋겠어요|주면좋겠어요|주면좋겠어|주세요|주십시오|주셈|주라|줘요|줘|줄래|부탁드립니다|부탁드려요|부탁합니다|부탁해요|부탁해|부탁|바랍니다|바람|필요|요청|처리|적용|하고|요|으로|로|시켜|되게|하게|게';

/** Each kind of edit with the words that mean it. A word may be followed by any ending above. */
const CUT = '잘라내|잘라버려|잘라|자르기|자르자|자르|짤라내|짤라|컷팅|컷|삭제|제거|지워버려|지워|지우기|지우자|지우|빼버려|빼내|빼기|빼자|빼|날려버려|날려|없애버려|없애|들어내|덜어내|cut|delete|remove|trimout';
const KEEP = '남겨두|남겨|남기기|남기자|남기|살려|살리기|살리자|써|쓰기|쓰자|사용|유지|keep|only';
const MUTE = '음소거|뮤트|무음|소리없이|(?:소리|음량|볼륨|오디오|사운드)(?:를|을|는|은)?(?:꺼|끄기|끄자|끄|없애|빼|제거|삭제|죽여|지워)|mute';
const SOUND = '(?:소리|음량|볼륨|오디오|사운드|volume)(?:를|을|는|은|이|가)?';
/** How much, when no number is given. */
const DEGREE = '(?:더욱|더|조금만|조금|약간만|약간|살짝|많이|훨씬|확|아주|좀){0,3}';
const PAUSE = '(?:무음|침묵|공백|정적|쉬는|빈|말없는|말안하는|조용한|숨쉬는|멈칫하는)(?:구간|부분|곳|데|틈|사이|시간)?(?:들)?(?:을|를|은|는|만)?';
const NUMBER = '(\\d+(?:\\.\\d+)?)';

const SPEED_WORDS = { 반: 0.5, 절반: 0.5, 한배반: 1.5, 두: 2, 세: 3, 네: 4 };
// Nobody strings together more than a few of these; the limits keep a strange text from being tried in every possible way.
const whole = (...parts) => new RegExp(`^(?:${PLACE}|${FILLER}){0,6}(?:${parts.join('|')})(?:${ENDING}){0,4}(?:${FILLER}){0,2}$`, 'i');
const CUT_ONLY = whole(CUT), MUTE_ONLY = whole(MUTE), PAUSES_ONLY = whole(`${PAUSE}(?:${FILLER}){0,2}(?:${CUT})`);
const KEEP_ONLY = new RegExp(`^(?:${FILLER}){0,2}(?:(?:선택(?:한|된)?|해당|이|그)?(?:구간|부분|장면|컷)|여기|이거|이것|이곳)만(?:${FILLER}){0,2}(?:(?:${KEEP})(?:${ENDING}){0,4})?$`, 'i');
const FACTOR = whole(`(?:속도(?:를|는)?)?(?:${NUMBER}(?:배속|배|[x×])|(반|절반|한배반|두|세|네)(?:배속|배)|[x×]${NUMBER})(?:으로|로)?(?:빠르게|빨리|속도로|감기|재생|플레이|돌려|speed)?`);
const FASTER = whole(`(?:속도(?:를|는)?|재생)?${DEGREE}(?:빠르게|빨리감기|빨리돌려|빨리|스피드업|speedup|faster)`), SLOWER = whole(`(?:속도(?:를|는)?|재생)?${DEGREE}(?:느리게|천천히|슬로우모션|슬로모션|슬로우|슬로|slowmotion|slower|slow)`);
const LEVEL = whole(`${SOUND}${NUMBER}(?:%|퍼센트|프로)(?:으로|로|까지|만)?(?:줄여|낮춰|키워|높여|올려|내려|맞춰|조절)?`);
const QUIETER = whole(`${SOUND}${DEGREE}(?:줄여|줄이기|줄이자|줄이|작게|낮춰|낮게|낮추|내려|quieter)`), LOUDER = whole(`${SOUND}${DEGREE}(?:키워|키우기|키우자|키우|크게|높여|높이|올려|louder)`);
const CAPTION = /^(?:여기에?|이\s*(?:구간|부분|장면)에?)?\s*(?:자막|캡션|caption|subtitle)(?:으로|은|을|에)?\s*(?:[:：]\s*(?<told>.+)|["“'‘](?<quoted>[^"”'’]+)["”'’]\s*(?<rest>.*))$/is;
const CAPTION_AFTER = /^["“'‘](?<quoted>[^"”'’]+)["”'’]\s*(?:이?라고\s*)?(?:자막|캡션)(?<rest>.*)$/is;
const WRITTEN = new RegExp(`^(?:을|를|으로|로|이라고|라고)?(?:${FILLER}){0,2}(?:(?:넣어|넣기|넣자|달아|달기|추가|써|적어|띄워|표시|올려|깔아|삽입)?(?:${ENDING}){0,4})$`, 'i');
/** Whoever forbids, corrects or asks has to be read by a person. */
const DOUBT = /(?:하지|자르지|잘라내지|지우지|빼지|넣지|줄이지|키우지|건드리지)\s*(?:마|말|않)|말고|말아|아니고|아니라|\?|？|(?:까요|나요|을까|할까|될까|려나|어때|괜찮)|\bdon['’]?t\b|\bnot\b/i;
/** A longer text is an explanation, not a command. Captions may be longer. */
const LONGEST = 40;

const between = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

/**
 * The one edit a remark asks for, or null. `edit.type` is `cut`, `trim`, `speed` (`factor`), `audio` (`volume`),
 * `subtitle` (`text`) or `pauses`: cut only the quiet moments inside. `sure` is false where the remark names no amount
 * ("소리 줄여줘"): the edit then holds a usual one, to be shown before anybody takes it.
 */
export function readRemark(text) {
  if (typeof text !== 'string') return null;
  const said = text.normalize('NFC').trim(), caption = readCaption(said);
  if (caption) return { edit: { type: 'subtitle', text: caption }, sure: true };
  const words = said.replace(SPACE, (gap, at) => /\d\.\d/.test(said.slice(at - 1, at + 2)) ? '.' : '');
  if (!words || words.length > LONGEST || DOUBT.test(said)) return null;
  // "무음 제거" means the pauses, "무음" alone the whole stretch.
  if (PAUSES_ONLY.test(words)) return { edit: { type: 'pauses' }, sure: true };
  if (MUTE_ONLY.test(words)) return { edit: { type: 'audio', volume: 0 }, sure: true };
  if (KEEP_ONLY.test(words)) return { edit: { type: 'trim' }, sure: true };
  if (CUT_ONLY.test(words)) return { edit: { type: 'cut' }, sure: true };
  const speed = words.match(FACTOR);
  if (speed) {
    const factor = Number(speed[1] ?? speed[3] ?? SPEED_WORDS[speed[2]]);
    return between(factor, 0.25, 4) && factor !== 1 ? { edit: { type: 'speed', factor }, sure: true } : null;
  }
  const level = words.match(LEVEL);
  if (level) return between(Number(level[1]), 0, 200) ? { edit: { type: 'audio', volume: Number(level[1]) / 100 }, sure: true } : null;
  if (FASTER.test(words)) return { edit: { type: 'speed', factor: 1.5 }, sure: false };
  if (SLOWER.test(words)) return { edit: { type: 'speed', factor: 0.5 }, sure: false };
  if (QUIETER.test(words)) return { edit: { type: 'audio', volume: 0.5 }, sure: false };
  if (LOUDER.test(words)) return { edit: { type: 'audio', volume: 1.5 }, sure: false };
  return null;
}

function readCaption(said) {
  const found = said.match(CAPTION) ?? said.match(CAPTION_AFTER);
  if (!found) return null;
  const { told, quoted, rest = '' } = found.groups;
  if (told !== undefined) {
    // What follows a colon is the caption, word for word. Quotes around all of it only mark where it begins and ends.
    const inside = told.trim().match(/^["“'‘]([^"”'’]+)["”'’]\s*(.*)$/s);
    if (inside) return WRITTEN.test(inside[2].replace(SPACE, '')) ? take(inside[1]) : null;
    return take(told);
  }
  return WRITTEN.test(rest.replace(SPACE, '')) && !DOUBT.test(rest) ? take(quoted) : null;
}
const take = words => { const text = words.trim(); return text && text.length <= 300 ? text : null; };

/** What the button beside a remark says. `seconds` is how long the stretch is that the edit would work on. */
export function remarkLabel({ type, factor, volume, text }, seconds) {
  const length = Number.isFinite(seconds) ? ` ${seconds < 10 ? seconds.toFixed(1) : Math.round(seconds)}초` : '';
  if (type === 'cut') return `${length.trim()}${length ? ' ' : ''}자르기`;
  if (type === 'trim') return '이 구간만 남기기';
  if (type === 'pauses') return '무음 자르기';
  if (type === 'speed') return `${factor}배속으로`;
  if (type === 'audio') return volume === 0 ? '음소거' : `소리 ${Math.round(volume * 100)}%로`;
  return `자막 넣기: ${text.length > 14 ? `${text.slice(0, 13)}…` : text}`;
}
