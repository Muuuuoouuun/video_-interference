/**
 * How a caption looks. The app draws one from these rules while it is being written, and the worker draws the image
 * that the saved draft and the MP4 use. Widths are estimated, so both agree without measuring a font.
 */
export const CAPTION_FONT = 'Apple SD Gothic Neo, Noto Sans CJK KR, sans-serif';
export const CAPTION_REGION = Object.freeze({ x: 0.1, y: 0.78, w: 0.8, h: 0.15 });
export const CAPTION_LOOKS = Object.freeze(['box', 'outline']);
export const CAPTION_SIZE_MIN = 0.5, CAPTION_SIZE_MAX = 3;
const BASE_SIZE = 0.055, SMALLEST = 14, LINE = 1.28, PAD_X = 0.55, PAD_Y = 0.3, FEW_LINES = 3;

/** Width in ems of the bold faces above. */
function charWidth(char) {
  const code = char.codePointAt(0);
  if (code > 0x1f000) return 1.2;
  if (code > 0x2e7f && (code < 0xff61 || code > 0xffdc)) return 0.94;
  if (/\s/u.test(char)) return 0.28;
  if (/[iljI.,:;'|!()[\]`]/.test(char)) return 0.32;
  if (/[ftr"*\-]/.test(char)) return 0.42;
  if (/[mwMW@%&]/.test(char)) return 0.92;
  return /[A-Z]/.test(char) ? 0.7 : 0.6;
}
const widthOf = text => Array.from(text).reduce((sum, char) => sum + charWidth(char), 0);

/** Breaks at spaces where it can, inside a word only where one is too long for a line. */
function wrap(text, limit) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.trim().split(/\s+/u)) {
      const joined = line ? `${line} ${word}` : word;
      if (widthOf(joined) <= limit) { line = joined; continue; }
      if (line) lines.push(line);
      line = '';
      for (const char of word) if (line && widthOf(line + char) > limit) { lines.push(line); line = char; } else line += char;
    }
    lines.push(line);
  }
  return lines;
}
/** Lines of similar length: the narrowest wrap that needs no extra line. */
function balanced(text, limit) {
  const lines = wrap(text, limit);
  if (lines.length < 2 || lines.length > FEW_LINES || text.includes('\n')) return lines;
  let low = limit / 2, high = limit, best = lines;
  for (let step = 0; step < 7; step++) {
    const middle = (low + high) / 2, next = wrap(text, middle);
    if (next.length === lines.length) { best = next; high = middle; } else low = middle;
  }
  return best;
}

const clamp = (value, min, max) => Math.max(min, Math.min(Math.max(min, max), value));
/**
 * Places a caption in whole pixels of the frame. The box hugs the text. `region` says where it goes and how wide a
 * line may get; near the bottom or top of the picture more lines grow towards the middle.
 */
export function captionLayout({ text, size = 1, region = CAPTION_REGION }, { width, height }) {
  const content = String(text ?? '').replace(/\r\n?/g, '\n').trim(), room = Math.max(8, region.w * width);
  let fontSize = Math.max(SMALLEST, Math.round(Math.min(width, height) * BASE_SIZE * size)), lines;
  for (;;) {
    // Two pixels of slack: a region that was fitted to its box must not wrap differently because of rounding.
    lines = balanced(content, Math.max(1, (room + 2) / fontSize - 2 * PAD_X));
    const tall = (lines.length * LINE + 2 * PAD_Y) * fontSize > height * 0.9;
    if (fontSize <= SMALLEST || !tall && (lines.length <= FEW_LINES || lines.length <= content.split('\n').length)) break;
    fontSize = Math.max(SMALLEST, Math.floor(fontSize * 0.93));
  }
  const w = Math.min(width, Math.max(2, Math.round(Math.max(...lines.map(widthOf)) * fontSize + 2 * PAD_X * fontSize))), h = Math.min(height, Math.max(2, Math.round((lines.length * LINE + 2 * PAD_Y) * fontSize)));
  const middle = region.y + region.h / 2, one = (LINE + 2 * PAD_Y) * fontSize, centre = middle * height;
  // One line sits in the middle of its region. Further lines leave the edge nearest to the border of the picture where it is.
  const top = middle > 0.6 ? centre + one / 2 - h : middle < 0.4 ? centre - one / 2 : centre - h / 2;
  return {
    x: Math.round(clamp((region.x + region.w / 2) * width - w / 2, 0, width - w)), y: Math.round(clamp(top, 0, height - h)), w, h, fontSize,
    lines: lines.map((line, index) => ({ text: line, x: w / 2, y: Math.round(((PAD_Y + LINE * (index + 0.5) + 0.36) * fontSize) * 100) / 100 })),
  };
}

/**
 * The region that puts a caption's box at a place in the picture: the opposite of `captionLayout`, for dragging it.
 * `x` and `y` are the wanted top left corner in pixels.
 */
export function captionRegionAt(layout, { x, y }, { width, height }) {
  const { w, h, fontSize } = layout, one = (LINE + 2 * PAD_Y) * fontSize;
  const left = clamp(x, 0, width - w), top = clamp(y, 0, height - h), centre = (left + w / 2) / width;
  const wide = Math.min(1, Math.max(w / width, Math.min(CAPTION_REGION.w, 2 * Math.min(centre, 1 - centre)))), tall = Math.min(CAPTION_REGION.h, 2 * Math.min(one, h) / height);
  // Where further lines grow depends on the region itself, so the first rule that agrees with its own result counts.
  const middles = [[top + h - one / 2, value => value > 0.6], [top + one / 2, value => value < 0.4], [top + h / 2, value => value >= 0.4 && value <= 0.6]];
  const middle = (middles.find(([at, fits]) => fits(at / height)) ?? middles[2])[0] / height;
  const size = Math.max(0.002, Math.min(tall, 2 * middle, 2 * (1 - middle)));
  return { x: clamp(centre - wide / 2, 0, 1 - wide), y: clamp(middle - size / 2, 0, 1 - size), w: wide, h: size };
}

const xml = text => String(text).replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]);
export function captionSvg(layout, { color = '#FFFFFF', look = 'box' } = {}) {
  const { w, h, fontSize, lines } = layout;
  const face = `text-anchor="middle" font-family="${CAPTION_FONT}" font-weight="700" font-size="${fontSize}"`;
  const write = paint => lines.map(line => `<text x="${line.x}" y="${line.y}" ${face} ${paint}>${xml(line.text)}</text>`).join('');
  const dark = parseInt(color.slice(1, 3), 16) * 0.3 + parseInt(color.slice(3, 5), 16) * 0.59 + parseInt(color.slice(5, 7), 16) * 0.11 < 90;
  const back = dark ? '#FFFFFF' : '#101014';
  const under = look === 'outline' ? write(`fill="${back}" stroke="${back}" stroke-width="${Math.round(fontSize * 0.17 * 100) / 100}" stroke-linejoin="round"`)
    : `<rect width="${w}" height="${h}" rx="${Math.round(fontSize * 0.26)}" fill="${back}" fill-opacity="${dark ? 0.9 : 0.82}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${under}${write(`fill="${color}"`)}</svg>`;
}
