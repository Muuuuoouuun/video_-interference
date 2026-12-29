import { bell, clamp, driven, fall, filter, finish, gate, glide, louder, noise, randomFrom, room, samplesOf, shaped, stage, strike, swell, through, tone } from './sound-synth.mjs';

const TAU = Math.PI * 2;
/** Partials of struck things: [ratio, level, seconds it rings]. */
const GLASS = [[1, 1, 0.5], [2.76, 0.45, 0.28], [5.4, 0.22, 0.13], [8.93, 0.1, 0.06]];
const VIBES = [[1, 1, 0.55], [3.98, 0.32, 0.18], [9.2, 0.08, 0.05]];
const WOOD = [[1, 1, 0.09], [2.57, 0.35, 0.05], [4.6, 0.2, 0.03]];
const GONG = [[1, 1, 0.45], [1.48, 0.6, 0.35], [2.09, 0.5, 0.28], [2.56, 0.35, 0.22], [3.9, 0.3, 0.12], [5.3, 0.16, 0.07]];
const note = steps => 440 * 2 ** (steps / 12);
const air = (random, seconds, frequency, q, level) => louder(filter(noise(seconds, random), 'band', frequency, q), level);

function whoosh(random, seconds, peak, low, high, { q = 1.1, body = 0.5, side = 0.55, sharp = 2 } = {}) {
  const move = time => -side + 2 * side * clamp(time / seconds, 0, 1), sweep = through([0, low], [peak, high], [seconds, low * 1.3]);
  return stage(seconds + 0.25)
    .add(air(random, seconds, sweep, q, swell(peak, seconds, sharp)), { side: move })
    .add(air(random, seconds, time => sweep(time) * 2.3, 2, swell(peak, seconds, sharp + 1)), { side: move, level: 0.35 })
    .add(air(random, seconds, time => sweep(time) * 0.28, 0.8, swell(peak * 1.05, seconds, sharp)), { side: time => move(time) * 0.5, level: body });
}
/** A heavy hit. The deep tone is felt on big speakers; its overtones and the knock keep it audible on a phone. */
function thud(random, { from = 120, to = 42, ring = 0.32, slap = 0.7, knock = 1.15, seconds = 1.1 } = {}) {
  const sound = stage(seconds), pitch = time => to + (from - to) * Math.exp(-time / 0.045);
  sound.add(driven(tone(seconds, { frequency: pitch, level: strike(ring, 0.0015) }), 3.2));
  sound.add(driven(tone(seconds, { frequency: time => pitch(time) * 3.02 + 60 * Math.exp(-time / 0.02), level: strike(ring * 0.42, 0.001) }), 2.6), { level: knock });
  sound.add(louder(filter(noise(0.12, random), 'low', 3800), fall(0.014)), { level: slap * 1.2 });
  sound.add(louder(filter(noise(0.5, random), 'band', glide(620, 240, 0.2), 0.7), strike(0.085, 0.0015)), { level: knock * 1.5 });
  return sound;
}
function clap(random, level = 1) {
  const centre = 1100 + random() * 1300, voice = filter(noise(0.09, random), 'band', centre, 1.4), late = 0.004 + random() * 0.007;
  return louder(voice, time => level * (fall(0.0035)(time) + fall(0.013, late)(time)));
}
function brass(seconds, frequency, { level = 1, open = 2600, attack = 0.03, release = 0.08, vibrato = 0 } = {}) {
  const pitch = detune => time => frequency * detune * (1 + vibrato * Math.sin(TAU * 5.4 * time) * clamp((time - 0.18) / 0.2, 0, 1));
  const voices = [0.997, 1.0035, 1].map((detune, index) => tone(seconds, { frequency: pitch(detune), shape: 'saw', phase: index * 0.37 })), sum = voices[0].map((_, index) => (voices[0][index] + voices[1][index] + voices[2][index]) / 3);
  const loud = time => clamp(time / attack, 0, 1) * clamp((seconds - time) / release, 0, 1);
  return louder(filter(sum, 'low', time => 400 + open * loud(time) * (0.55 + 0.45 * Math.exp(-time / 0.25)), 0.9), time => level * loud(time));
}
function cymbal(random, seconds, ring) {
  const metal = [3170, 4210, 5230, 6410, 7490, 8830].map((frequency, index) => tone(seconds, { frequency, shape: 'square', phase: index * 0.17 }));
  const ringing = shaped(metal[0], (_, index) => metal.reduce((sum, voice) => sum + voice[index], 0) / 6), hiss = noise(seconds, random);
  return louder(filter(shaped(ringing, (value, index) => value * 0.5 + hiss[index] * 0.8), 'high', 4200, 0.8), strike(ring, 0.001));
}
function snare(random, level = 1, ring = 0.055) {
  const rattle = louder(filter(noise(0.22, random), 'high', 1500, 0.8), strike(ring, 0.0008)), skin = tone(0.22, { frequency: glide(260, 175, 0.04), level: strike(0.045, 0.001) });
  return shaped(rattle, (value, index) => level * (value * 0.8 + skin[index] * 0.9));
}
function key(random, frequency, level = 1) {
  const tap = louder(filter(noise(0.07, random), 'band', frequency, 1.6), fall(0.006)), base = tone(0.07, { frequency: 170 + random() * 60, level: strike(0.012, 0.0008) });
  return shaped(tap, (value, index) => level * (value * 1.3 + base[index] * 0.5));
}
/** Square-wave notes like an old game console: `[start, steps from A4, length]`. A held note dies away instead of being switched off. */
function chip(seconds, notes, { ring = 0.09, level = 1 } = {}) {
  const sound = stage(seconds);
  for (const [start, steps, length] of notes) {
    const release = length > 0.3 ? length * 0.8 : 0.004, shape = time => Math.min(1, time / 0.004, Math.max(0, (length - time) / release)) ** 1.4 * (0.55 + 0.45 * Math.exp(-time / ring));
    sound.add(filter(tone(length, { frequency: note(steps), shape: 'square', level: shape }), 'low', 9000), { time: start, level });
  }
  return sound;
}

/**
 * The built-in effects by the words creators use for them. `accent` is the moment, in seconds, that should fall on the
 * picture it belongs to: a whoosh is loudest after its start, a riser ends on it. `covers` marks one that replaces the
 * original sound while it plays; `placed` is how long it is at first when it can be drawn out. `seconds` is its length,
 * so that it can be placed before anybody has made its sound.
 */
export const SOUND_EFFECTS = [
  { id: 'swish', name: '휙', group: '전환', words: '휙 스윽 슥 넘김 전환 swish swoosh', seconds: 0.59, accent: 0.13, make: random => room(whoosh(random, 0.34, 0.13, 900, 4200, { body: 0.25 }), { seconds: 0.35, mix: 0.1 }) },
  { id: 'whoosh', name: '슈욱', group: '전환', words: '슈욱 슉 바람 전환 빠르게 whoosh', seconds: 0.87, accent: 0.3, make: random => room(whoosh(random, 0.62, 0.3, 380, 2300), { seconds: 0.5, mix: 0.14 }) },
  { id: 'whoosh-long', name: '슈우웅', group: '전환', words: '슈우웅 후웅 긴 바람 큰 전환 whoosh long', seconds: 1.5, accent: 0.62, make: random => room(whoosh(random, 1.25, 0.62, 170, 1500, { q: 0.9, body: 0.9, side: 0.75 }), { seconds: 0.9, mix: 0.2 }) },
  { id: 'whoosh-hit', name: '슈욱 쿵', group: '전환', words: '슈욱 쿵 훅 등장 타격 전환 whoosh hit', seconds: 1.7, accent: 0.42, make: random => { const sound = stage(1.7), wind = whoosh(random, 0.46, 0.42, 260, 3000, { sharp: 3 }), hit = thud(random, { seconds: 1.1, ring: 0.36, slap: 0.8 }); sound.add(wind.left, { side: -0.5, level: 0.8 }).add(wind.right, { side: 0.5, level: 0.8 }).add(hit.left, { time: 0.42, side: -0.2 }).add(hit.right, { time: 0.42, side: 0.2 }); return room(sound, { seconds: 1.1, mix: 0.22, bright: 3000 }); } },
  { id: 'riser', name: '긴장 고조', group: '전환', words: '긴장 고조 상승 점점 라이저 riser build', seconds: 2.7, accent: 2.2, make: random => { const sound = stage(2.7), grow = time => time < 2.2 ? (time / 2.2) ** 2.2 : Math.exp(-(time - 2.2) / 0.02); sound.add(louder(filter(noise(2.3, random), 'band', glide(240, 7000, 2.2, 1.3), 1.1), grow)); for (const [steps, side] of [[-21, -0.5], [-14, 0.5], [-9, 0]]) sound.add(louder(filter(tone(2.3, { frequency: glide(note(steps), note(steps + 12), 2.2, 1.6), shape: 'saw' }), 'low', glide(300, 5200, 2.2)), time => grow(time) * (0.75 + 0.25 * Math.sin(TAU * (3 + time * 5) * time))), { level: 0.32, side }); return room(sound, { seconds: 1, mix: 0.22 }); } },
  { id: 'tape-stop', name: '뚝 멈춤', group: '전환', words: '뚝 멈춤 테이프 정지 느려짐 tape stop', seconds: 1, accent: 0, make: random => { const sound = stage(1), slow = time => Math.max(0.02, 1 - time / 0.72) ** 1.4; for (const [steps, side] of [[-12, -0.3], [-5, 0.3], [0, 0], [4, 0.1]]) sound.add(louder(filter(tone(0.75, { frequency: time => note(steps) * slow(time), shape: 'saw' }), 'low', time => 300 + 4200 * slow(time)), gate(0.75, 0.01)), { level: 0.3, side }); return sound.add(louder(filter(noise(0.75, random), 'low', time => 200 + 3800 * slow(time)), time => 0.16 * slow(time)), {}); } },

  { id: 'impact', name: '쿵', group: '강조', words: '쿵 쾅 타격 충격 impact boom hit', seconds: 1.5, accent: 0, make: random => room(thud(random, { seconds: 1.5, ring: 0.4, slap: 0.8 }), { seconds: 1.2, mix: 0.24, bright: 2600 }) },
  { id: 'dudung', name: '두둥', group: '강조', words: '두둥 북 등장 긴장 drum dudung taiko', seconds: 2, accent: 0.2, make: random => { const sound = stage(2), first = thud(random, { from: 150, to: 74, ring: 0.2, slap: 0.35, seconds: 0.7 }), second = thud(random, { from: 140, to: 62, ring: 0.5, slap: 0.55, seconds: 1.4 }); sound.add(first.left, { level: 0.62, side: -0.25 }).add(second.left, { time: 0.2, side: 0.15 }); return room(sound, { seconds: 1.5, mix: 0.3, bright: 2400 }); } },
  { id: 'sub-drop', name: '우웅', group: '강조', words: '우웅 저음 묵직 낙하 충격 sub drop bass', seconds: 1.7, accent: 0, make: random => { const sound = stage(1.7); const pitch = glide(118, 34, 1.3, 0.7); sound.add(driven(tone(1.7, { frequency: pitch, level: strike(0.7, 0.004) }), 3)); sound.add(filter(tone(1.7, { frequency: time => pitch(time) * 2, shape: 'saw', level: strike(0.5, 0.004) }), 'low', glide(3400, 420, 1.3)), { level: 1.3 }); return sound.add(louder(filter(noise(0.1, random), 'low', 3200), fall(0.015)), { level: 0.6 }); } },
  { id: 'pop', name: '뿅', group: '강조', words: '뿅 짠 등장 튀어나옴 팝업 pop up', seconds: 0.3, accent: 0.02, make: () => stage(0.3).add(tone(0.26, { frequency: glide(420, 1650, 0.085, 0.8), level: strike(0.065, 0.004) })).add(tone(0.26, { frequency: glide(840, 3300, 0.085, 0.8), level: strike(0.035, 0.004) }), { level: 0.22 }) },
  { id: 'bubble', name: '퐁', group: '강조', words: '퐁 뽁 방울 거품 자막 bubble pop', seconds: 0.2, accent: 0.005, make: () => stage(0.2).add(tone(0.18, { frequency: glide(380, 980, 0.045, 1.4), level: strike(0.032, 0.0025) })) },
  { id: 'snap', name: '탁', group: '강조', words: '탁 딱 손가락 박수 스냅 snap clap', seconds: 0.45, accent: 0, make: random => room(stage(0.45).add(clap(random)).add(louder(filter(noise(0.05, random), 'band', 2500, 2.5), fall(0.007)), { level: 0.9 }), { seconds: 0.35, mix: 0.2 }) },
  { id: 'ding', name: '딩', group: '강조', words: '딩 띵 종 알림 포인트 ding bell', seconds: 1.7, accent: 0, make: () => room(stage(1.7).add(bell(1.6, note(19), GLASS)), { seconds: 0.9, mix: 0.12 }) },
  { id: 'chime', name: '띠링', group: '강조', words: '띠링 알림 메시지 도착 chime notification', seconds: 1.5, accent: 0, make: () => room(stage(1.5).add(bell(1.3, note(14), VIBES), { side: -0.2 }).add(bell(1.3, note(19), VIBES), { time: 0.095, side: 0.2 }), { seconds: 0.7, mix: 0.12 }) },
  { id: 'sparkle', name: '반짝', group: '강조', words: '반짝 반짝반짝 별 예쁨 빛 sparkle twinkle', seconds: 1.6, accent: 0.05, make: random => { const sound = stage(1.6), scale = [27, 29, 31, 34, 36, 39, 41, 43]; for (let index = 0; index < 15; index++) sound.add(bell(0.7, note(scale[Math.floor(random() * scale.length)]), [[1, 1, 0.16], [2.8, 0.2, 0.05]]), { time: 0.02 + 0.058 * index + random() * 0.02, side: random() * 1.6 - 0.8, level: (0.45 + random() * 0.55) * Math.exp(-index / 11) }); return room(sound, { seconds: 1, mix: 0.25, bright: 9000 }); } },
  { id: 'magic', name: '샤라랑', group: '강조', words: '샤라랑 마법 변신 요정 magic wand', seconds: 1.9, accent: 0.55, make: random => { const sound = stage(1.9), scale = [0, 2, 4, 7, 9]; for (let index = 0; index < 17; index++) sound.add(bell(0.9, note(10 + scale[index % 5] + 12 * Math.floor(index / 5)), [[1, 1, 0.24], [2.76, 0.25, 0.08]]), { time: 0.033 * index, side: -0.7 + 1.4 * index / 16, level: 0.5 + 0.5 * index / 16 }); return room(sound.add(air(random, 0.9, glide(3000, 9000, 0.6), 1.2, swell(0.55, 0.9)), { level: 0.12 }), { seconds: 1.2, mix: 0.25, bright: 9000 }); } },
  { id: 'tada', name: '짜잔', group: '강조', words: '짜잔 짠 공개 완성 팡파르 tada fanfare', seconds: 1.9, accent: 0.17, make: random => { const sound = stage(1.9); for (const [steps, side] of [[-9, -0.4], [-5, 0.4], [-2, -0.2], [3, 0.2]]) sound.add(brass(0.12, note(steps), { attack: 0.012, release: 0.04 }), { side, level: 0.3 }).add(brass(1.15, note(steps), { open: 3600, release: 0.35, vibrato: 0.004 }), { time: 0.17, side, level: 0.34 }); return room(sound.add(cymbal(random, 1.3, 0.35), { time: 0.17, level: 0.2 }), { seconds: 1.2, mix: 0.2 }); } },

  { id: 'boing', name: '띠용', group: '반응', words: '띠용 띠요옹 당황 놀람 스프링 boing spring', seconds: 1, accent: 0, make: () => { const wobble = time => 210 * (1 + 0.75 * Math.exp(-time / 0.28) * Math.sin(TAU * (15 - 5 * time) * time)); return stage(1).add(driven(tone(0.95, { frequency: wobble, shape: 'triangle', level: strike(0.26, 0.003) }), 2.2)).add(tone(0.95, { frequency: time => wobble(time) * 2.01, level: strike(0.17, 0.003) }), { level: 0.35 }); } },
  { id: 'slide-down', name: '또로롱', group: '반응', words: '또로롱 뚜우욱 떨어짐 실망 미끄럼 slide whistle down', seconds: 0.95, accent: 0, make: random => stage(0.95).add(tone(0.85, { frequency: time => glide(1750, 420, 0.8, 1.2)(time) * (1 + 0.012 * Math.sin(TAU * 7 * time)), level: gate(0.85, 0.03) })).add(tone(0.85, { frequency: time => glide(3500, 840, 0.8, 1.2)(time), level: gate(0.85, 0.03) }), { level: 0.12 }).add(air(random, 0.85, glide(1750, 420, 0.8, 1.2), 3, gate(0.85, 0.03)), { level: 0.35 }) },
  { id: 'slide-up', name: '뚜우웅↑', group: '반응', words: '뚜우웅 올라감 기대 점프 slide whistle up', seconds: 0.8, accent: 0.62, make: random => stage(0.8).add(tone(0.72, { frequency: time => glide(430, 1900, 0.66, 1.25)(time) * (1 + 0.012 * Math.sin(TAU * 7 * time)), level: gate(0.72, 0.025) })).add(air(random, 0.72, glide(430, 1900, 0.66, 1.25), 3, gate(0.72, 0.03)), { level: 0.35 }) },
  { id: 'correct', name: '딩동댕', group: '반응', words: '딩동댕 정답 성공 맞음 correct right', seconds: 2, accent: 0, make: () => { const sound = stage(2); [3, 7, 10, 15].forEach((steps, index) => sound.add(bell(1.2, note(steps), VIBES), { time: 0.14 * index, side: -0.3 + 0.2 * index, level: index === 3 ? 1.1 : 0.9 })); return room(sound, { seconds: 0.8, mix: 0.12 }); } },
  { id: 'wrong', name: '땡', group: '반응', words: '땡 오답 실패 탈락 아님 wrong fail bell', seconds: 1.3, accent: 0, make: random => room(stage(1.3).add(bell(1.2, 415, GONG)).add(louder(filter(noise(0.05, random), 'band', 2600, 1), fall(0.006)), { level: 0.5 }), { seconds: 0.6, mix: 0.1 }) },
  { id: 'buzzer', name: '삐익 오답', group: '반응', words: '삐익 삑 부저 오답 경고 틀림 buzzer error', seconds: 0.75, accent: 0, make: () => { const sound = stage(0.75), level = gate(0.62, 0.006); for (const frequency of [146, 155.5, 293]) sound.add(filter(tone(0.62, { frequency, shape: 'saw', level }), 'low', 3200), { level: 0.4 }); return sound; } },
  { id: 'trombone', name: '뿌우우 실망', group: '반응', words: '뿌우 실망 망함 허무 빠밤빠밤 sad trombone fail', seconds: 3, accent: 0, make: () => { const sound = stage(3); [[0, -11, 0.36], [0.4, -12, 0.36], [0.8, -13, 0.36], [1.2, -14, 1.45]].forEach(([time, steps, length], index) => { const wah = through([0, 420], [0.09, 1500], [length, index === 3 ? 380 : 600]); sound.add(filter(brass(length, note(steps), { attack: 0.05, release: 0.12, open: 3000, vibrato: index === 3 ? 0.022 : 0.004 }), 'low', wah, 2.2), { time }); }); return room(sound, { seconds: 0.7, mix: 0.12 }); } },
  { id: 'crickets', name: '귀뚜라미', group: '반응', words: '귀뚜라미 귀뚤 정적 썰렁 어색 crickets awkward silence', seconds: 3, accent: 0, make: random => { const sound = stage(3); for (const [frequency, side, offset, pause] of [[4350, -0.5, 0, 0.72], [4820, 0.6, 0.31, 0.83]]) for (let start = offset; start < 2.75; start += pause * (0.95 + random() * 0.1)) for (let pulse = 0; pulse < 4; pulse++) sound.add(tone(0.034, { frequency: frequency * (1 + 0.004 * pulse), level: time => Math.sin(Math.PI * clamp(time / 0.034, 0, 1)) ** 2 }), { time: start + pulse * 0.047, side, level: 0.6 + 0.13 * pulse }); return room(sound, { seconds: 0.6, mix: 0.1, bright: 9000 }); } },
  { id: 'drum-roll', name: '두구두구 짠', group: '반응', words: '두구두구 발표 기대 드럼롤 drum roll reveal', seconds: 3.4, accent: 2, make: random => { const sound = stage(3.4); for (let time = 0, hit = 0; time < 1.92; time += 0.043 + random() * 0.006, hit++) sound.add(snare(random, 0.25 + 0.5 * (time / 2) ** 1.5 + random() * 0.08, 0.04), { time, side: hit % 2 ? 0.12 : -0.12 }); const hit = thud(random, { seconds: 1, ring: 0.25 }); return room(sound.add(snare(random, 1.2, 0.08), { time: 2 }).add(hit.left, { time: 2, level: 0.8 }).add(cymbal(random, 1.4, 0.45), { time: 2, level: 0.6 }), { seconds: 0.9, mix: 0.16 }); } },
  { id: 'rimshot', name: '두둥탁', group: '반응', words: '두둥탁 개그 농담 드럼 rimshot ba dum tss joke', seconds: 1.8, accent: 0.42, make: random => { const sound = stage(1.8), kick = thud(random, { from: 130, to: 52, ring: 0.14, seconds: 0.5, slap: 0.4 }); sound.add(snare(random, 0.9, 0.06), { side: -0.2 }).add(tone(0.4, { frequency: glide(210, 120, 0.12), level: strike(0.11, 0.001) }), { time: 0.17, side: 0.25, level: 1.1 }).add(kick.left, { time: 0.42 }).add(cymbal(random, 1.3, 0.38), { time: 0.42, level: 0.75, side: 0.2 }); return room(sound, { seconds: 0.5, mix: 0.12 }); } },
  { id: 'applause', name: '짝짝짝', group: '반응', words: '짝짝짝 박수 환호 축하 applause clapping', seconds: 3, accent: 0, make: random => { const sound = stage(3), crowd = time => Math.min(1, 0.35 + time / 0.3) * clamp((2.9 - time) / 1.1, 0, 1); for (let person = 0; person < 26; person++) { const pace = 0.17 + random() * 0.09, side = random() * 1.8 - 0.9, near = 0.25 + random() ** 2 * 0.75; for (let time = random() * 0.2; time < 2.8; time += pace * (0.9 + random() * 0.2)) sound.add(clap(random, near * crowd(time) * (0.7 + random() * 0.3)), { time, side }); } return room(sound, { seconds: 0.9, mix: 0.2 }); } },
  { id: 'heartbeat', name: '두근두근', group: '반응', words: '두근두근 심장 긴장 설렘 heartbeat', seconds: 3, accent: 0, make: random => { const sound = stage(3); for (const start of [0, 0.82, 1.64, 2.46]) for (const [delay, level, pitch] of [[0, 1, 58], [0.24, 0.7, 68]]) sound.add(driven(tone(0.35, { frequency: time => pitch + 46 * Math.exp(-time / 0.02), level: strike(0.065, 0.004) }), 2.2), { time: start + delay, level }).add(driven(tone(0.2, { frequency: time => pitch * 3.1 + 90 * Math.exp(-time / 0.015), level: strike(0.03, 0.002) }), 2.4), { time: start + delay, level: level * 1.5 }).add(louder(filter(noise(0.08, random), 'band', 420, 0.8), fall(0.018)), { time: start + delay, level: level * 2.4 }); return sound; } },

  { id: 'click', name: '딸깍', group: '생활', words: '딸깍 클릭 마우스 버튼 click mouse', seconds: 0.16, accent: 0, make: random => stage(0.16).add(key(random, 3400)).add(key(random, 4300, 0.55), { time: 0.075 }) },
  { id: 'typing', name: '타닥타닥', group: '생활', words: '타닥타닥 타자 키보드 글자 자막 typing keyboard', seconds: 2.2, accent: 0, make: random => { const sound = stage(2.2); for (let time = 0; time < 2.05; time += 0.075 + random() * 0.075) sound.add(key(random, 2100 + random() * 1700, 0.6 + random() * 0.4), { time, side: random() * 0.6 - 0.3 }); return room(sound, { seconds: 0.25, mix: 0.08 }); } },
  { id: 'shutter', name: '찰칵', group: '생활', words: '찰칵 카메라 사진 캡처 셔터 camera shutter', seconds: 0.4, accent: 0, make: random => { const sound = stage(0.4); for (const [time, frequency, level] of [[0, 2600, 1], [0.012, 4600, 0.6], [0.085, 1900, 0.9], [0.1, 3800, 0.55]]) sound.add(louder(filter(noise(0.08, random), 'band', frequency, 1.3), fall(0.011)), { time, level }); return room(sound.add(tone(0.08, { frequency: 190, level: strike(0.014) }), { time: 0.085, level: 0.6 }), { seconds: 0.25, mix: 0.1 }); } },
  { id: 'bleep', name: '삐—', group: '생활', words: '삐 삐처리 비속어 묵음 가림 검열 censor beep bleep', seconds: 6, accent: 0, covers: true, placed: 0.6, make: () => stage(6).add(tone(6, { frequency: 1000, level: gate(6, 0.004) })) },
  { id: 'clock', name: '째깍째깍', group: '생활', words: '째깍째깍 시계 시간 초침 clock tick', seconds: 4, accent: 0, make: random => { const sound = stage(4); for (let index = 0; index < 8; index++) sound.add(bell(0.16, index % 2 ? 1720 : 2150, WOOD.map(([ratio, level, ring]) => [ratio, level, ring * 0.24])), { time: index * 0.5 }).add(louder(filter(noise(0.03, random), 'band', 5200, 1.2), fall(0.003)), { time: index * 0.5, level: 0.8 }); return room(sound, { seconds: 0.3, mix: 0.1 }); } },
  { id: 'cash', name: '촤칭', group: '생활', words: '촤칭 돈 계산대 구매 수익 cash register money', seconds: 1.7, accent: 0.11, make: random => { const sound = stage(1.7); sound.add(louder(filter(noise(0.14, random), 'band', 5200, 0.9), time => swell(0.06, 0.13)(time)), { level: 0.6 }).add(key(random, 1500, 1.2)); for (const [steps, time, level] of [[27, 0.11, 1], [32, 0.15, 0.85]]) sound.add(bell(1.4, note(steps), [[1, 1, 0.4], [1.51, 0.4, 0.3], [2.76, 0.4, 0.16], [5.4, 0.15, 0.06]]), { time, level }); return room(sound, { seconds: 0.6, mix: 0.12, bright: 9000 }); } },
  { id: 'coin', name: '띠링 동전', group: '게임', words: '동전 코인 점수 획득 게임 coin point', seconds: 0.75, accent: 0, make: () => chip(0.75, [[0, 14, 0.075], [0.075, 19, 0.6]], { ring: 0.14 }) },
  { id: 'level-up', name: '레벨업', group: '게임', words: '레벨업 성장 획득 상승 게임 level up power', seconds: 1.1, accent: 0, make: () => chip(1.1, [[0, -2, 0.07], [0.07, 2, 0.07], [0.14, 5, 0.07], [0.21, 10, 0.07], [0.28, 14, 0.07], [0.35, 17, 0.07], [0.42, 22, 0.6]], { ring: 0.16 }) },
  { id: 'game-over', name: '게임 오버', group: '게임', words: '게임오버 실패 끝 망함 게임 game over lose', seconds: 1.5, accent: 0, make: () => chip(1.5, [[0, 3, 0.16], [0.18, -2, 0.16], [0.36, -5, 0.16], [0.54, -9, 0.8]], { ring: 0.2 }) },
  { id: 'laser', name: '삐융', group: '게임', words: '삐융 레이저 발사 총 laser zap', seconds: 0.5, accent: 0, make: () => room(stage(0.5).add(filter(tone(0.34, { frequency: glide(2600, 190, 0.3, 0.7), shape: 'square', level: strike(0.12, 0.002) }), 'low', 7000)), { seconds: 0.3, mix: 0.1 }) },
  { id: 'glitch', name: '찌직', group: '게임', words: '찌직 글리치 오류 화면깨짐 노이즈 glitch', seconds: 0.55, accent: 0, make: random => { const sound = stage(0.55); for (let time = 0; time < 0.42;) { const length = 0.012 + random() * 0.045, kind = random(), side = random() * 1.4 - 0.7; const voice = kind < 0.45 ? tone(length, { frequency: 90 + random() ** 2 * 2600, shape: 'square', level: gate(length, 0.001) }) : shaped(noise(length, random), (() => { let held = 0, count = 0; const every = 3 + Math.floor(random() * 22); return value => { if (count++ % every === 0) held = value; return held; }; })()); if (random() > 0.18) sound.add(voice, { time, side, level: 0.5 + random() * 0.5 }); time += length; } return sound; } },
  { id: 'static', name: '치이익', group: '게임', words: '치이익 지지직 텔레비전 라디오 잡음 static tv noise', seconds: 1.15, accent: 0, make: random => { const crackle = noise(1.1, random); return stage(1.15).add(louder(filter(crackle, 'band', 3200, 0.45), time => gate(1.1, 0.008)(time) * (0.75 + 0.25 * Math.sin(TAU * 61 * time))), {}); } },
  { id: 'scratch', name: '끼이익 레코드', group: '게임', words: '끼이익 레코드 스크래치 잠깐 정지 record scratch', seconds: 0.55, accent: 0, make: random => { const speed = time => time < 0.1 ? 0.5 + 9 * time : time < 0.24 ? 1.4 - 8 * (time - 0.1) : 0.3 + 5 * Math.max(0, time - 0.24), hiss = noise(0.42, random), sound = stage(0.55); return sound.add(louder(filter(hiss, 'band', time => 500 + 2700 * Math.abs(speed(time)), 2.4), time => gate(0.42, 0.006)(time) * (0.35 + 0.65 * Math.abs(speed(time))))).add(filter(tone(0.42, { frequency: time => 180 + 700 * Math.abs(speed(time)), shape: 'saw', level: time => gate(0.42, 0.006)(time) * 0.5 }), 'band', time => 700 + 1500 * Math.abs(speed(time)), 1.5)); } },
];

const seedOf = id => [...id].reduce((sum, letter) => Math.imul(sum, 31) + letter.charCodeAt(0) | 0, 7);
/** The finished samples of one effect: two channels at 48 kHz. */
export function makeEffect(id) {
  const effect = SOUND_EFFECTS.find(item => item.id === id);
  return effect ? finish(effect.make(randomFrom(seedOf(id)))) : null;
}

const FPS = 30, SAMPLES = 48000 / FPS, find = id => SOUND_EFFECTS.find(item => item.id === id), framesOf = effect => Math.ceil(effect.seconds * FPS - 1e-6);
/** An effect as a file on the timeline. The browser and the worker both make the same one from the id alone. */
export function effectMedia(id) {
  const effect = find(id);
  return effect ? { id: `effect_${id}`, kind: 'audio', name: effect.name, mediaUrl: `/media/effect_${id}`, mimeType: 'audio/wav', durationFrames: framesOf(effect), hasAudio: true, channels: 2, prepared: 'builtin', effect: id, createdAt: '2026-12-29T00:00:00.000Z' } : null;
}

/** Where a clip with this effect goes so that its accent falls on `frame`. What would lie in front of the video is left out. */
export function effectPlacement(id, frame) {
  const effect = find(id);
  if (!effect) return null;
  const lead = Math.round(effect.accent * FPS), trimIn = Math.max(0, lead - frame), length = effect.placed ? Math.round(effect.placed * FPS) : framesOf(effect);
  return { mediaId: `effect_${id}`, startFrame: frame - lead + trimIn, trimIn, durationFrames: length - trimIn, volume: 1, originalVolume: effect.covers ? 0 : 1 };
}

/** The sound file of `effectMedia`, with silence up to its last whole frame. */
export function effectFile(id) {
  const effect = find(id), sound = makeEffect(id);
  if (!sound) return null;
  const whole = channel => { const out = new Float32Array(framesOf(effect) * SAMPLES); out.set(channel); return out; };
  return waveFile({ left: whole(sound.left), right: whole(sound.right) });
}

/** The samples as a WAV file, 16 bit. */
export function waveFile({ left, right }, rate = 48000) {
  const bytes = left.length * 4, file = new Uint8Array(44 + bytes), view = new DataView(file.buffer), text = (offset, value) => [...value].forEach((letter, index) => { file[offset + index] = letter.charCodeAt(0); });
  text(0, 'RIFF'); view.setUint32(4, 36 + bytes, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, bytes, true);
  for (let index = 0; index < left.length; index++) { view.setInt16(44 + index * 4, Math.round(clamp(left[index], -1, 1) * 32767), true); view.setInt16(46 + index * 4, Math.round(clamp(right[index], -1, 1) * 32767), true); }
  return file;
}
