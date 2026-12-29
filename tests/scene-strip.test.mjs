import test from 'node:test';
import assert from 'node:assert/strict';
import { stripTiles, stripViewport } from '../packages/core/scene-strip.mjs';
import { wholeTimeline } from '../packages/core/live-version.mjs';

const whole = frames => [{ frameIn: 0, frameOut: frames, start: 0 }];
const strip = (total, cells) => Array.from({ length: cells }, (_, index) => Math.floor((index + .5) * total / cells));
const covers = (tiles, pieces) => {
  for (const piece of pieces) {
    const own = tiles.filter(tile => tile.start >= piece.start && tile.start < piece.start + piece.frameOut - piece.frameIn);
    assert.equal(own[0].frameIn, piece.frameIn); assert.equal(own.at(-1).frameOut, piece.frameOut);
    own.forEach((tile, index) => { if (index) assert.equal(tile.frameIn, own[index - 1].frameOut); assert.equal(tile.start - tile.frameIn, piece.start - piece.frameIn); });
  }
};

test('portrait thumbnails omit side padding and use more of the same sprite', () => {
  const sprite = { cellWidth: 160, cellHeight: 90, frames: strip(1200, 48) };
  const view = (width, height) => stripViewport({ width, height }, sprite);
  assert.deepEqual(view(1080, 1920), { x: 56, y: 0, width: 48, height: 90, slots: 24 });
  assert.deepEqual(view(1920, 1080), { x: 0, y: 0, width: 160, height: 90, slots: 12 });
  assert.equal(view(1080, 1080).slots, 16);
  assert.equal(view(2160, 1080).y, 6);
  assert.equal(view(2, 1920).width, 2);
  assert.equal(stripViewport({ width: 720, height: 1280 }, { ...sprite, frames: [0] }).slots, 1);
});

test('an untouched version shows its strip cell by cell', () => {
  const tiles = stripTiles({ timelineMap: wholeTimeline(1200), durationFrames: 1200, frames: strip(1200, 12), pieces: whole(1200) });
  assert.deepEqual(tiles.map(tile => tile.cell), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.ok(tiles.every(tile => !tile.joint)); covers(tiles, whole(1200));
});

test('a cut starts a new picture of the scene behind it', () => {
  const timelineMap = [{ sourceIn: 0, sourceOut: 100, outputIn: 0, outputOut: 100, speed: 1, volume: 1 }, { sourceIn: 700, sourceOut: 1200, outputIn: 100, outputOut: 600, speed: 1, volume: 1 }];
  const frames = strip(1200, 48), tiles = stripTiles({ timelineMap, durationFrames: 600, frames, pieces: whole(600) });
  covers(tiles, whole(600));
  const joint = tiles.find(tile => tile.joint);
  assert.equal(joint.frameIn, 100); assert.equal(tiles.filter(tile => tile.joint).length, 1);
  for (const tile of tiles) { const source = tile.frameIn < 100 ? tile.frameIn : tile.frameIn + 600, middle = source + (tile.frameOut - tile.frameIn) / 2; assert.ok(Math.abs(frames[tile.cell] - middle) <= 14, 'every tile shows a picture of its own scene'); }
  assert.ok(tiles.every(tile => tile.frameOut - tile.frameIn >= 50 / 3), 'no stripes beside a joint');
});

test('a change of speed is no joint, and an inserted video moves the tiles behind it', () => {
  const timelineMap = [{ sourceIn: 0, sourceOut: 300, outputIn: 0, outputOut: 300, speed: 1, volume: 1 }, { sourceIn: 300, sourceOut: 900, outputIn: 300, outputOut: 600, speed: 2, volume: 1 }];
  const pieces = [{ frameIn: 0, frameOut: 220, start: 0 }, { frameIn: 220, frameOut: 600, start: 310 }];
  const tiles = stripTiles({ timelineMap, durationFrames: 600, frames: strip(900, 48), pieces });
  covers(tiles, pieces); assert.ok(tiles.every(tile => !tile.joint));
});

test('a version of one frame has one tile', () => {
  assert.deepEqual(stripTiles({ timelineMap: wholeTimeline(1), durationFrames: 1, frames: [0], pieces: whole(1) }), [{ frameIn: 0, frameOut: 1, start: 0, cell: 0, joint: false }]);
});
