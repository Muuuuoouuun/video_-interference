import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPTION_REGION, captionLayout, captionRegionAt, captionSvg } from '../packages/core/caption.mjs';

const wide = { width: 1280, height: 720 }, tall = { width: 720, height: 1280 };
const LONG = '이 구간은 말이 길어서 두 줄로 나뉘는 자막입니다. 어디서 줄이 바뀌는지 봅니다.';

test('the box hugs the text and stays inside the picture', () => {
  for (const frame of [wide, tall, { width: 320, height: 180 }]) for (const text of ['네', '배움이 이어지는 순간', LONG, 'https://example.com/' + 'a'.repeat(90)]) for (const size of [0.5, 1, 3]) {
    const box = captionLayout({ text, size }, frame);
    assert.ok(Number.isInteger(box.x) && Number.isInteger(box.y) && Number.isInteger(box.w) && Number.isInteger(box.h));
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= frame.width && box.y + box.h <= frame.height, `${text} ${size}`);
  }
  assert.ok(captionLayout({ text: '네' }, wide).w < 120, 'a short word has a short box');
});

test('no word is lost, lines break at spaces and come out similar in length', () => {
  const { lines } = captionLayout({ text: LONG }, wide);
  assert.equal(lines.length, 2); assert.equal(lines.map(line => line.text).join(' '), LONG);
  assert.ok(Math.abs(lines[0].text.length - lines[1].text.length) <= 6);
  const long = '긴 자막 '.repeat(60).trim(), many = captionLayout({ text: long }, wide);
  assert.equal(many.lines.map(line => line.text).join(' '), long, 'text that needs many lines gets smaller, not shorter');
  assert.deepEqual(captionLayout({ text: '첫 줄\n둘째 줄' }, wide).lines.map(line => line.text), ['첫 줄', '둘째 줄']);
});

test('portrait videos get captions of the same size as landscape ones', () => {
  assert.equal(captionLayout({ text: '자막' }, wide).fontSize, captionLayout({ text: '자막' }, tall).fontSize);
});

test('more lines leave the edge near the border where it is', () => {
  const bottom = text => captionLayout({ text }, wide), top = text => captionLayout({ text, region: { x: 0.1, y: 0.07, w: 0.8, h: 0.15 } }, wide);
  assert.ok(Math.abs((bottom('가').y + bottom('가').h) - (bottom('가\n나').y + bottom('가\n나').h)) <= 1);
  assert.equal(top('가').y, top('가\n나').y);
});

test('a dragged caption lands where it was let go, whatever its place and length', () => {
  for (const frame of [wide, tall]) for (const text of ['네', '배움이 이어지는 순간', '첫 줄\n둘째 줄\n셋째 줄', LONG]) for (let step = 0; step <= 40; step++) {
    const box = captionLayout({ text }, frame), want = { x: (frame.width - box.w) * ((step * 7) % 41) / 40, y: (frame.height - box.h) * step / 40 };
    const region = captionRegionAt(box, want, frame), moved = captionLayout({ text, region }, frame);
    assert.ok(region.x >= 0 && region.y >= 0 && region.x + region.w <= 1 + 1e-9 && region.y + region.h <= 1 + 1e-9 && region.h > 0);
    assert.deepEqual(moved.lines, box.lines, `${text} keeps its lines`);
    assert.ok(Math.abs(moved.x - want.x) <= 1 && Math.abs(moved.y - want.y) <= 1.5, `${text}: ${JSON.stringify({ want, got: { x: moved.x, y: moved.y } })}`);
  }
});

test('the drawing escapes text and keeps dark letters readable', () => {
  const box = captionLayout({ text: '<b>&"x"' }, wide), svg = captionSvg(box);
  assert.ok(svg.includes('&lt;b&gt;&amp;&quot;x&quot;') && !svg.includes('<b>')); assert.ok(svg.includes('fill="#101014"'));
  assert.ok(captionSvg(box, { color: '#101014' }).includes('fill="#FFFFFF" fill-opacity'));
  assert.ok(!captionSvg(box, { look: 'outline' }).includes('<rect')); assert.ok(CAPTION_REGION.y > 0.5);
});
