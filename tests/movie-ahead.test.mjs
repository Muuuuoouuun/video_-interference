import { strict as assert } from 'node:assert';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { createMovieAhead } from '../apps/worker/movie-ahead.mjs';

const turn = () => new Promise(resolve => setImmediate(resolve));
const until = async (check, what) => { for (let attempt = 0; attempt < 2000; attempt++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 1)); } assert.fail(`never happened: ${what}`); };

/** A movie whose parts are encoded by hand: every part is a word, and an encoder only ends when the test says so. */
function studio(film = 'a b c', wait = 20) {
  const kept = new Set(), encoders = [], log = [], here = { film, sound: 'song', allowed: true, room: true, clearable: true };
  const start = name => (_, options) => new Promise((resolve, reject) => {
    const child = Object.assign(new EventEmitter(), { name, signals: [], kill(signal) { this.signals.push(signal); if (signal === 'SIGKILL') this.end(options.signal.reason); }, end(error) { if (this.over) return; this.over = true; this.emit('close'); if (error) reject(error); else { kept.add(name); resolve(); } } });
    child.progress = options.onProgress; encoders.push(child); options.onStart(child);
  });
  const ahead = createMovieAhead({
    describe: () => here.allowed ? { copyPath: 'copy.mp4' } : null, directory: 'parts', graphicDirectory: 'graphics', wait, log: text => log.push(text), room: async () => here.room,
    inputs: async wanted => wanted,
    plan: async () => here.film === null ? null : { parts: [...new Set(here.film.split(' ').filter(Boolean))].map(name => ({ name, frames: 10 })), mix: { key: here.sound } },
    missing: async plan => ({ parts: plan.parts.filter(part => !kept.has(part.name)), sound: !kept.has(plan.mix.key) }),
    part: (plan, part, options) => start(part.name)(plan, options), sound: (plan, options) => start(plan.mix.key)(plan, options), tidy: async () => { log.push('tidy'); },
  });
  const current = async name => { await until(() => encoders.at(-1)?.name === name && !encoders.at(-1).over, `the encoder of ${name}`); return encoders.at(-1); };
  return { ahead, here, kept, encoders, log, current };
}

test('after a moment of quiet everything an MP4 lacks is made, one after another', async () => {
  const { ahead, current, encoders, log, kept } = studio('a b c', 500);
  assert.deepEqual(ahead.status(), { on: true, state: 'none', share: 0 });
  ahead.touch(); ahead.touch(); await turn(); assert.equal(encoders.length, 0, 'not while things still change');
  (await current('song')).end(); const first = await current('a'); first.progress(0.5);
  assert.equal(ahead.status().state, 'working'); assert.ok(Math.abs(ahead.status().share - 5 / 30) < 1e-9);
  first.end(); (await current('b')).end(); (await current('c')).end();
  await until(() => ahead.status().state === 'ready', 'ready'); assert.equal(ahead.status().share, 1);
  assert.deepEqual([...kept], ['song', 'a', 'b', 'c']); assert.deepEqual(log, ['tidy']);
  ahead.touch(); await until(() => ahead.status().state === 'ready', 'ready again'); assert.equal(encoders.length, 4, 'nothing is made twice');
});

test('an edit made while the plan is looked at is waited for before anything is called ready', async () => {
  const { ahead, kept } = studio('a', 200); kept.add('song').add('a');
  const looked = ahead.look(); ahead.touch(); await looked; assert.equal(ahead.status().state, 'waiting');
  await until(() => ahead.status().state === 'ready', 'ready after the quiet');
});

test('an edit halts the encoder at once; what is still needed goes on, and the rest is thrown away', async () => {
  const { ahead, here, current, encoders, kept } = studio('a b c'); kept.add('song');
  ahead.touch(); const a = await current('a');
  here.film = 'a x c'; ahead.touch(); assert.deepEqual(a.signals, ['SIGSTOP'], 'before anything else happens'); assert.equal(ahead.status().state, 'waiting');
  await until(() => a.signals.includes('SIGCONT'), 'the same part goes on'); assert.ok(!a.over); a.end();
  const c = await current('c'); assert.ok(!encoders.some(item => item.name === 'b'), 'the part that is gone is never begun');
  here.film = 'a x y'; ahead.touch(); await until(() => c.over, 'thrown away'); assert.deepEqual(c.signals, ['SIGSTOP', 'SIGKILL']); assert.ok(!kept.has('c'));
  (await current('x')).end(); (await current('y')).end(); await until(() => ahead.status().state === 'ready', 'ready');
});

test('parts the last edit left alone come first, then the sound', async () => {
  const { ahead, here, current } = studio('a b');
  ahead.touch(); (await current('song')).end(); const a = await current('a');
  here.film = 'new b'; here.sound = 'other song'; ahead.touch(); await until(() => a.over, 'a is gone');
  (await current('b')).end(); (await current('other song')).end(); (await current('new')).end();
  await until(() => ahead.status().state === 'ready', 'ready');
});

test('an export stops everything but the part it waits for, and nothing is made twice afterwards', async () => {
  const { ahead, current, encoders, kept } = studio('a b c'); kept.add('song');
  ahead.touch(); const a = await current('a');
  ahead.hold('export'); assert.deepEqual(a.signals, ['SIGSTOP']);
  assert.equal(ahead.begun('b'), null, 'this one the export makes itself');
  const shares = [], done = ahead.begun('a', share => shares.push(share)); assert.deepEqual(a.signals, ['SIGSTOP', 'SIGCONT'], 'its half is not lost');
  ahead.touch(); await new Promise(resolve => setTimeout(resolve, 40)); assert.deepEqual(a.signals, ['SIGSTOP', 'SIGCONT'], 'an edit meanwhile does not disturb the export');
  a.progress(0.7); a.end(); assert.equal(await done, true); assert.deepEqual(shares, [0.7]);
  await turn(); assert.equal(encoders.length, 1, 'still held');
  kept.add('b'); void ahead.release('export'); (await current('c')).end();
  await until(() => ahead.status().state === 'ready', 'ready'); assert.deepEqual(encoders.map(item => item.name), ['a', 'c']);
});

test('a part that breaks while an export waits for it is reported, so the export makes it itself', async () => {
  const { ahead, current, kept } = studio('a'); kept.add('song');
  ahead.touch(); const a = await current('a'); ahead.hold('export'); const done = ahead.begun('a');
  a.end(new Error('disk full')); assert.equal(await done, false); assert.equal(ahead.status().state, 'failed');
});

test('nothing is made when none may be made, the disk is nearly full, or it is switched off', async () => {
  const { ahead, here, current, encoders, log, kept } = studio('a b'); kept.add('song');
  here.allowed = false; await ahead.look(); assert.equal(ahead.status().state, 'none');
  here.allowed = true; here.film = null; await ahead.look(); assert.equal(ahead.status().state, 'none');
  here.film = 'a b'; here.room = false; await ahead.look(); assert.equal(ahead.status().state, 'full'); assert.equal(encoders.length, 0);
  here.room = true; ahead.touch(); const a = await current('a');
  await ahead.enable(false); assert.ok(a.over); assert.deepEqual(ahead.status(), { on: false, state: 'none', share: 0 });
  ahead.touch(); await new Promise(resolve => setTimeout(resolve, 40)); assert.equal(encoders.length, 1);
  void ahead.enable(true); (await current('a')).end(); await current('b');
  await ahead.stop(); assert.ok(encoders.at(-1).over); ahead.touch(); await new Promise(resolve => setTimeout(resolve, 40)); assert.equal(encoders.length, 3); assert.deepEqual(log, []);
});

test('an encoder that fails is not started again and again, only after the next change', async () => {
  const { ahead, current, encoders, log, kept } = studio('a b'); kept.add('song');
  ahead.touch(); (await current('a')).end(new Error('no codec')); await until(() => ahead.status().state === 'failed', 'failed');
  await new Promise(resolve => setTimeout(resolve, 40)); assert.equal(encoders.length, 1); assert.match(log[0], /no codec/);
  ahead.touch(); (await current('a')).end(); (await current('b')).end(); await until(() => ahead.status().state === 'ready', 'ready');
});
