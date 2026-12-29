import test from 'node:test';
import assert from 'node:assert/strict';
import { createTimelinePlayer } from '../packages/core/timeline-player.mjs';
import { fileTimeline, playbackRuns, shownSourceFrame, sourcePosition, timelineJoints, wholeTimeline } from '../packages/core/live-version.mjs';

const FPS = 30;
/** A browser with its own clock: 60 screen refreshes a second, files that need time to seek and to start. */
function createStage({ seekMs = 60, startMs = 50, fileFrames = 1200, frames = true } = {}) {
  let time = 0, order = 0, refreshers = [];
  const queue = [], elements = [];
  const later = (callback, ms) => { const item = { at: time + ms, order: order++, callback }; queue.push(item); return item; };
  const drop = item => { const index = queue.indexOf(item); if (index >= 0) queue.splice(index, 1); };
  class Element extends EventTarget {
    constructor(name) { super(); Object.assign(this, { name, dataset: {}, volume: 1, muted: false, paused: true, ended: false, seeking: false, error: null, readyState: 0, videoWidth: 1280, videoHeight: 720, plays: 0, seeks: 0 }); this.rate = 1; this.base = 0; this.since = null; elements.push(this); }
    settle() { if (this.since !== null && time > this.since) { this.base += (time - this.since) / 1000 * this.rate; this.since = time; if (this.base >= fileFrames / FPS) { this.base = fileFrames / FPS; this.since = null; this.paused = true; this.ended = true; this.fire('timeupdate', 'pause', 'ended'); } } }
    get duration() { return fileFrames / FPS; }
    get playbackRate() { return this.rate; }
    set playbackRate(value) { this.settle(); this.rate = value; }
    get currentTime() { this.settle(); return this.base; }
    set currentTime(value) {
      this.settle(); this.base = value; this.since = null; this.seeking = true; this.ended = false; this.seeks++;
      drop(this.pending); this.fire('seeking');
      this.pending = later(() => { this.seeking = false; if (!this.paused) this.since = time; this.dispatchEvent(new Event('timeupdate')); this.dispatchEvent(new Event('seeked')); }, seekMs);
    }
    fire(...types) { for (const type of types) later(() => this.dispatchEvent(new Event(type)), 0); }
    load() { later(() => { this.readyState = 1; this.dispatchEvent(new Event('loadedmetadata')); this.readyState = 4; this.dispatchEvent(new Event('loadeddata')); this.dispatchEvent(new Event('canplay')); }, 5); }
    play() {
      this.plays++;
      if (!this.paused) return Promise.resolve();
      this.paused = false; this.ended = false; this.fire('play');
      return new Promise((resolve, reject) => { this.reject = reject; this.starting = later(() => { this.reject = null; if (!this.seeking) this.since = time; this.dispatchEvent(new Event('playing')); resolve(); }, startMs); });
    }
    pause() { this.settle(); if (this.paused) return; this.paused = true; this.since = null; drop(this.starting); this.reject?.(Object.assign(new Error('interrupted'), { name: 'AbortError' })); this.reject = null; this.fire('timeupdate', 'pause'); }
  }
  const environment = {
    requestFrame: callback => { const item = { callback }; if (frames) refreshers.push(item); return item; },
    cancelFrame: item => { refreshers = refreshers.filter(other => other !== item); }, setTimer: later, clearTimer: drop, now: () => time,
  };
  return {
    environment, elements, get time() { return time; },
    element: name => { const element = new Element(name); element.load(); return element; },
    /** Runs the clock and calls `look` for every refresh of the screen. */
    async run(ms, look) {
      const end = time + ms; let refresh = Math.floor(time / (1000 / 60)) + 1;
      while (true) {
        await new Promise(resolve => setImmediate(resolve));
        queue.sort((a, b) => a.at - b.at || a.order - b.order);
        const next = Math.min(queue[0]?.at ?? Infinity, refresh * 1000 / 60);
        if (next > end) break;
        if (queue[0] && queue[0].at <= next) { const item = queue.shift(); time = Math.max(time, item.at); item.callback(); continue; }
        time = next; refresh++;
        for (const element of elements) element.settle();
        const due = refreshers; refreshers = [];
        for (const item of due) item.callback();
        // Sound and events keep coming in a hidden tab, about four times a second.
        if (refresh % 15 === 0) for (const element of elements) if (!element.paused && !element.seeking) element.fire('timeupdate');
        look?.(elements.find(element => element.dataset.front === 'true'));
      }
      time = end; await new Promise(resolve => setImmediate(resolve));
    },
  };
}
const segments = (...parts) => { let output = 0; return parts.map(([sourceIn, sourceOut, speed = 1, volume = 1]) => { const outputIn = output; output += Math.round((sourceOut - sourceIn) / speed); return { sourceIn, sourceOut, outputIn, outputOut: output, speed, volume }; }); };
const lengthOf = map => map.at(-1).outputOut;
async function open(map, options, playerOptions = {}) {
  const stage = createStage(options), first = stage.element('A'), second = stage.element('B');
  const player = createTimelinePlayer({ ...stage.environment, ...playerOptions }), seen = [];
  for (const type of ['loadedmetadata', 'loadeddata', 'canplay', 'seeking', 'seeked', 'play', 'playing', 'pause', 'waiting', 'ended', 'ratechange', 'error']) player.addEventListener(type, () => seen.push(type));
  player.attach(first, second); player.load({ timelineMap: map, durationFrames: lengthOf(map) });
  await stage.run(300);
  return { stage, player, first, second, seen };
}

test('runs split only where the file jumps, and joints say what is missing', () => {
  const map = segments([0, 90], [90, 150, 2], [210, 300]);
  assert.deepEqual(playbackRuns(map).map(run => [run.sourceIn, run.sourceOut, run.segments.length]), [[0, 150, 2], [210, 300, 1]]);
  assert.deepEqual(timelineJoints(map, 400), [{ at: 120, sourceIn: 150, sourceOut: 210 }, { at: 210, sourceIn: 300, sourceOut: 400 }]);
  assert.deepEqual(timelineJoints(segments([30, 60]), 60), [{ at: 0, sourceIn: 0, sourceOut: 30 }]);
  assert.deepEqual(fileTimeline({ durationFrames: 50, timelineMap: map }), wholeTimeline(50), 'a rendered file already contains its edits');
  assert.equal(fileTimeline({ live: true, durationFrames: 210, timelineMap: map }), map);
});

test('a speed change shows the newest frame that has started, and a player position stays inside it', () => {
  const map = segments([20, 120, 2], [120, 180, 0.5]);
  assert.deepEqual([0, 1, 2, 49].map(frame => shownSourceFrame(map, frame)), [21, 23, 25, 119]);
  assert.deepEqual([50, 51, 52, 53].map(frame => shownSourceFrame(map, frame)), [120, 120, 121, 121]);
  for (let frame = 0; frame < lengthOf(map); frame++) assert.equal(Math.floor(sourcePosition(map, frame)), shownSourceFrame(map, frame));
  assert.equal(shownSourceFrame(map, lengthOf(map)), null);
});

test('a file without edits behaves like the video element itself', async () => {
  const { stage, player, first, second, seen } = await open(wholeTimeline(1200));
  assert.deepEqual(seen.filter(type => type.startsWith('load') || type === 'canplay'), ['loadedmetadata', 'loadeddata', 'canplay']);
  player.currentTime = 100 / FPS + 0.001;
  assert.equal(player.seeking, true); assert.equal(player.currentTime, 100 / FPS + 0.001);
  await stage.run(100);
  assert.equal(player.seeking, false); assert.ok(Math.abs(first.currentTime - (100 / FPS + 0.001)) < 1e-9);
  const started = player.play(); assert.equal(player.paused, false);
  await stage.run(1050); await started;
  assert.ok(Math.abs(player.currentTime - (100 / FPS + 1.001)) < 0.03, String(player.currentTime));
  player.pause(); await stage.run(20);
  assert.equal(player.paused, true); assert.equal(first.paused, true); assert.equal(second.plays, 0, 'the second element is never touched');
  assert.equal(seen.filter(type => type === 'pause').length, 1);
});

test('a cut is crossed without showing what was cut, without a gap and without waiting', async () => {
  const map = segments([0, 60], [300, 390], [700, 820]);
  const { stage, player, seen } = await open(map);
  const shown = [];
  void player.play();
  await stage.run(9400, element => { if (!player.paused || shown.length) shown.push({ at: stage.time, frame: Math.floor(element.currentTime * FPS + 1e-6), seconds: player.currentTime, paused: element.paused }); });
  const frames = shown.map(item => item.frame), inside = frame => map.some(segment => frame >= segment.sourceIn && frame < segment.sourceOut);
  assert.deepEqual([...new Set(frames.filter(frame => !inside(frame)))], [], 'no frame of a removed scene reaches the screen');
  assert.ok(!seen.includes('waiting'), 'the next scene was ready in time');
  // Every scene shows all of its frames, give or take one at a cut.
  for (const segment of map) { const visible = new Set(frames.filter(frame => frame >= segment.sourceIn && frame < segment.sourceOut)); assert.ok(visible.size >= segment.sourceOut - segment.sourceIn - 1, `${segment.sourceIn}: ${visible.size}`); }
  let previous = -1, stalls = 0;
  for (const { seconds, paused } of shown.filter(item => !item.paused)) { assert.ok(seconds >= previous - 1e-6, `${seconds} after ${previous}`); if (seconds - previous < 0.004 && !paused) stalls++; previous = seconds; }
  assert.ok(stalls < 8, `the clock never stands still (${stalls})`);
  assert.equal(player.ended, true); assert.equal(player.paused, true); assert.equal(player.currentTime, lengthOf(map) / FPS);
  assert.deepEqual(seen.slice(-2), ['pause', 'ended']); assert.equal(frames.at(-1), 819, 'it ends on its own last frame');
});

test('the scene behind a cut stays silent and hidden until its turn', async () => {
  const { stage, player, first, second } = await open(segments([0, 60, 1, 0.5], [300, 420, 1, 0.8]));
  assert.equal(second.dataset.front, 'false'); void player.play(); let rolled = false;
  await stage.run(1900, element => { assert.equal(element, first); if (!second.paused) { rolled = true; assert.equal(second.dataset.front, 'next', 'drawn already, so no old picture flashes'); assert.equal(second.muted, true); assert.equal(second.volume, 0); } });
  assert.equal(rolled, true, 'it is already moving before the cut'); assert.equal(first.volume, 0.5);
  await stage.run(400, element => { if (element === second) { assert.equal(second.muted, false); assert.equal(second.volume, 0.8); assert.equal(first.muted, true); } });
  assert.equal(second.dataset.front, 'true'); assert.equal(first.paused, true);
  player.volume = 0.5; assert.equal(second.volume, 0.4); player.muted = true; assert.equal(second.muted, true); assert.equal(first.muted, true);
});

test('speed and level change inside one scene without leaving the element', async () => {
  const map = segments([0, 30], [30, 150, 2, 0.25], [150, 180]);
  const { stage, player, first, second } = await open(map);
  player.playbackRate = 1.5;
  void player.play(); const rates = new Map();
  await stage.run(2900, element => { assert.equal(element, first); if (first.paused || first.since === null) return; const frame = first.currentTime * FPS; rates.set(frame < 29 ? 'before' : frame > 32 && frame < 148 ? 'fast' : frame > 154 ? 'after' : 'edge', [Number(first.playbackRate.toFixed(3)), first.volume]); });
  assert.deepEqual([rates.get('before'), rates.get('fast'), rates.get('after')], [[1.5, 1], [3, 0.25], [1.5, 1]]);
  assert.equal(second.plays, 0); assert.equal(player.ended, true);
});

test('playback seeks into any scene, keeps playing and reports edited time', async () => {
  const map = segments([0, 60], [300, 390, 1.5], [700, 820]);
  const { stage, player, seen } = await open(map);
  void player.play(); await stage.run(500);
  player.currentTime = 80 / FPS + 0.001; assert.equal(player.seeking, true);
  await stage.run(80); assert.equal(player.seeking, false); assert.equal(player.paused, false);
  await stage.run(500);
  assert.ok(player.currentTime > 80 / FPS + 0.35 && player.currentTime < 80 / FPS + 0.55, String(player.currentTime));
  player.pause(); const at = player.currentTime; await stage.run(200); assert.equal(player.currentTime, at, 'the place does not move after a pause');
  assert.ok(seen.includes('seeked'));
  player.currentTime = 119 / FPS + 0.001; await stage.run(100);
  const front = stage.elements.find(element => element.dataset.front === 'true');
  assert.equal(Math.floor(front.currentTime * FPS), shownSourceFrame(map, 119));
});

test('a pause while the next scene already moves sends it back to its place', async () => {
  const { stage, player, first, second, seen } = await open(segments([0, 60], [300, 420]));
  void player.play(); await stage.run(1920); assert.equal(second.paused, false);
  player.pause(); await stage.run(200);
  assert.equal(first.paused, true); assert.equal(second.paused, true); assert.equal(second.dataset.front, 'false'); assert.ok(second.currentTime < 300 / FPS, 'it waits before its first frame again');
  void player.play(); await stage.run(900);
  assert.equal(second.dataset.front, 'true'); assert.ok(!seen.includes('waiting'));
});

test('a slow computer holds the last picture instead of playing what was cut', async () => {
  // Scenes shorter than a seek: the next one cannot be ready.
  const map = segments([0, 60], [300, 306], [600, 660]);
  const { stage, player, seen } = await open(map, { seekMs: 420 });
  void player.play(); const frames = new Set(); const states = new Set();
  await stage.run(6000, element => { frames.add(Math.floor(element.currentTime * FPS + 1e-6)); if (seen.at(-1) === 'waiting') states.add(player.readyState); });
  assert.deepEqual([...frames].filter(frame => !map.some(segment => frame >= segment.sourceIn && frame < segment.sourceOut)), []);
  assert.ok(seen.includes('waiting')); assert.ok([...states].every(state => state <= 2), 'music waits with it');
  assert.equal(player.ended, true);
});

test('a hidden tab still leaves each scene on time', async () => {
  const map = segments([0, 60], [300, 390], [700, 760]);
  const { stage, player } = await open(map, { frames: false });
  void player.play(); const wrong = [];
  await stage.run(7600, element => { const frame = Math.floor(element.currentTime * FPS + 1e-6); if (!map.some(segment => frame >= segment.sourceIn && frame < segment.sourceOut)) wrong.push([Math.round(stage.time), frame, element.name]); });
  assert.deepEqual(wrong, []); assert.equal(player.ended, true);
});

test('another edit of the same file loads without the file loading again and keeps the place', async () => {
  const { stage, player, first, seen } = await open(segments([0, 600]));
  player.currentTime = 200 / FPS + 0.001; await stage.run(100); seen.length = 0;
  void player.play(); await stage.run(200);
  player.load({ timelineMap: segments([0, 100], [150, 600]), durationFrames: 550 });
  await stage.run(200);
  assert.equal(player.paused, true); assert.deepEqual(seen.filter(type => type.startsWith('load') || type === 'canplay'), ['loadedmetadata', 'loadeddata', 'canplay']);
  assert.equal(Math.floor(player.currentTime * FPS + 0.001), 200); assert.equal(Math.floor(first.currentTime * FPS + 0.001), 250);
  player.load({ timelineMap: segments([0, 20]), durationFrames: 20 }); await stage.run(100);
  assert.equal(Math.floor(player.currentTime * FPS + 0.001), 19, 'a shorter edit ends the place at its last frame');
});

test('an edit whose first scene is gone never opens on it', async () => {
  const map = segments([90, 300]); const { stage, player, first } = await open(map);
  assert.equal(Math.floor(first.currentTime * FPS + 0.001), 90); assert.equal(player.currentTime, 0);
  void player.play(); await stage.run(7400); assert.equal(player.ended, true);
  void player.play(); await stage.run(400);
  assert.equal(player.ended, false); assert.ok(player.currentTime < 0.5, 'playing again starts over');
});

test('the browser refusing to play and the system pausing are both reported', async () => {
  const { stage, player, first, seen } = await open(wholeTimeline(600));
  first.play = () => Promise.reject(Object.assign(new Error('no gesture'), { name: 'NotAllowedError' }));
  await assert.rejects(player.play(), { name: 'NotAllowedError' }); assert.equal(player.paused, true);
  delete first.play; const started = player.play(); await stage.run(300); await started; seen.length = 0;
  first.pause(); await stage.run(20);
  assert.equal(player.paused, true); assert.deepEqual(seen, ['pause']);
});

test('sound above full level goes through the amplifier, prepared inside the click', async () => {
  const gains = [], prepared = [];
  const { stage, player, first } = await open(segments([0, 60, 1, 1.6], [60, 120, 1, 0.5]), undefined, { amplify: { prepare: items => prepared.push(items.length), set: (element, gain) => gains.push(gain) } });
  void player.play(); assert.deepEqual(prepared, [2]); await stage.run(600);
  assert.equal(first.volume, 1); assert.equal(gains.at(-1), 1.6);
  await stage.run(2000); assert.equal(first.volume, 0.5); assert.equal(gains.at(-1), 1);
});

test('graphics are told about every frame on screen, also right after a jump', async () => {
  const map = segments([0, 60], [300, 360]);
  const { stage, player } = await open(map); const frames = [];
  player.watch(frame => frames.push(frame));
  assert.deepEqual(frames, [0]);
  void player.play(); await stage.run(4400);
  assert.ok(new Set(frames).size >= 118, String(new Set(frames).size)); assert.ok(frames.every((frame, index) => !index || frame > frames[index - 1]));
  player.currentTime = 10 / FPS + 0.001; await stage.run(100); assert.equal(frames.at(-1), 10);
});

test('a new step of a draft opens at the wanted picture with a single seek', async () => {
  const { stage, player, first } = await open(segments([0, 300])); player.currentTime = 200.03 / FPS; await stage.run(100);
  const seeks = first.seeks, next = segments([0, 100], [150, 300]);
  player.load({ timelineMap: next, durationFrames: lengthOf(next), frame: 150 }); player.currentTime = 150.03 / FPS; await stage.run(200);
  assert.equal(first.seeks, seeks, 'the same scene is on screen already, so nothing moves'); assert.equal(Math.floor(player.currentTime * FPS), 150); assert.equal(Math.floor(first.currentTime * FPS), 200);
  player.load({ timelineMap: next, durationFrames: lengthOf(next), frame: 20 }); player.currentTime = 20.03 / FPS; await stage.run(200);
  assert.equal(first.seeks, seeks + 1); assert.equal(Math.floor(first.currentTime * FPS), 20); assert.equal(player.seeking, false);
});

test('a picture that was cut out can be looked at without moving the playhead', async () => {
  const { stage, player, first, seen } = await open(segments([0, 100], [200, 300]));
  player.currentTime = 99.03 / FPS; await stage.run(200); seen.length = 0;
  player.peek(160); await stage.run(100); player.peek(170); await stage.run(100);
  assert.equal(Math.floor(first.currentTime * FPS), 170); assert.equal(Math.floor(player.currentTime * FPS), 99); assert.deepEqual(seen, [], 'nothing outside follows it');
  player.peek(null); await stage.run(100); assert.equal(Math.floor(first.currentTime * FPS), 99); assert.deepEqual(seen, ['seeking', 'seeked']);
  player.peek(null); await stage.run(50); assert.equal(seen.length, 2, 'there is nothing to return from');
  player.peek(180); await stage.run(100); void player.play(); await stage.run(30);
  assert.equal(Math.floor(first.currentTime * FPS), 99, 'playback starts at the playhead'); await stage.run(600); assert.ok(player.currentTime * FPS > 105); player.pause();
});

test('while the playhead is dragged pictures keep appearing with their captions, and the last one is the right one', async () => {
  const { stage, player, first, seen } = await open(segments([0, 300], [600, 1200]), { seekMs: 70 }), told = [], pictures = [];
  player.watch(frame => told.push(frame)); told.length = 0; seen.length = 0;
  // The picture that was found, read before the player sends the element on.
  const dispatch = first.dispatchEvent.bind(first);
  first.dispatchEvent = event => { const picture = Math.floor(first.currentTime * FPS + 0.001), answer = dispatch(event); if (event.type === 'seeked') pictures.push([picture, told.at(-1)]); return answer; };
  // A move every screen refresh, much quicker than a picture can be found, over the cut and on.
  for (let step = 1; step <= 90; step++) { player.currentTime = step * 6 / FPS; await stage.run(1000 / 60); }
  assert.ok(pictures.length >= 15, `${pictures.length} pictures in one and a half seconds`);
  for (const [picture, frame] of pictures) assert.equal(picture, frame < 300 ? frame : frame + 300, 'the captions are those of the picture on screen');
  assert.equal(seen.filter(type => type === 'seeked').length, 0, 'nobody is told that it is there before it is');
  await stage.run(300);
  assert.equal(Math.floor(first.currentTime * FPS + 0.001), 840); assert.equal(told.at(-1), 540); assert.equal(player.seeking, false); assert.equal(seen.filter(type => type === 'seeked').length, 1);
  assert.ok(Math.abs(player.currentTime - 18) < 0.05);
});

test('playing right after a drag begins where the playhead was let go, and looking back at the same picture shows it', async () => {
  const { stage, player, first } = await open(segments([0, 1200]), { seekMs: 80 });
  player.currentTime = 5; await stage.run(20); player.currentTime = 12; void player.play().catch(() => {});
  await stage.run(400); assert.ok(player.currentTime > 12 && player.currentTime < 12.5, `${player.currentTime}`); player.pause(); await stage.run(200);
  player.peek(60); await stage.run(20); player.peek(90); await stage.run(10); player.peek(60); await stage.run(300);
  assert.equal(Math.floor(first.currentTime * FPS + 0.001), 60);
});
