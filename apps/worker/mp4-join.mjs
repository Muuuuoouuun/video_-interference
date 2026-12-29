import { open, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

/**
 * Joins finished pieces of H.264 pictures and AAC sound into one MP4. Nothing is encoded and nothing is decoded: the
 * bytes of every picture are copied and only the index in front of them is written anew. So a movie of ten minutes is
 * as quick to join as the disk can copy it, every picture stands exactly on its frame, and since the index comes first
 * and its size is known beforehand, a download can begin before the file is written.
 *
 * A piece is a stretch of whole groups of pictures: it begins with a picture that needs no other and nothing in it needs
 * one outside. Pieces belong together only when their encoder wrote the same header. Both is checked, never assumed.
 */
const FPS = 30, STEP = 512, VIDEO_SCALE = FPS * STEP, MOVIE_SCALE = 30_000;
/** Pictures and sound take turns in the file, a second of each at a time. */
const TURN = 1;
/** Bytes that are read or written at once. */
const BLOCK = 4 << 20;

export class JoinError extends Error { name = 'JoinError'; }
const refuse = message => { throw new JoinError(message); };

const u8 = (...values) => Buffer.from(values);
const u16 = (...values) => { const buffer = Buffer.alloc(values.length * 2); values.forEach((value, index) => buffer.writeUInt16BE(value, index * 2)); return buffer; };
const u32 = (...values) => { const buffer = Buffer.alloc(values.length * 4); values.forEach((value, index) => buffer.writeUInt32BE(value >>> 0, index * 4)); return buffer; };
const u64 = value => { const buffer = Buffer.alloc(8); buffer.writeBigUInt64BE(BigInt(value)); return buffer; };
const box = (type, ...content) => { const size = content.reduce((sum, part) => sum + part.length, 8); return Buffer.concat([u32(size), Buffer.from(type, 'latin1'), ...content], size); };
const full = (type, version, flags, ...content) => box(type, u32(version * 2 ** 24 + flags), ...content);

function boxes(buffer, start = 0, end = buffer.length) {
  const list = [];
  for (let at = start; at + 8 <= end;) {
    let size = buffer.readUInt32BE(at), body = at + 8;
    if (size === 1) { size = Number(buffer.readBigUInt64BE(at + 8)); body += 8; } else if (size === 0) size = end - at;
    if (size < body - at || at + size > end) refuse('MP4의 구조를 읽지 못했습니다.');
    list.push({ type: buffer.toString('latin1', at + 4, at + 8), at, body, end: at + size });
    at += size;
  }
  return list;
}
const inside = (buffer, parent, ...path) => path.reduce((place, type) => place && boxes(buffer, place.body, place.end).find(item => item.type === type), parent);
const bytes = (buffer, place) => buffer.subarray(place.at, place.end);

/** The index of a file. Only this part is read, wherever it stands. */
async function readIndex(handle) {
  const { size } = await handle.stat(), head = Buffer.alloc(16);
  for (let at = 0; at + 8 <= size;) {
    await handle.read(head, 0, 16, at);
    const type = head.toString('latin1', 4, 8), short = head.readUInt32BE(0), length = short === 1 ? Number(head.readBigUInt64BE(8)) : short || size - at;
    if (length < 8) break;
    if (type === 'moov' && at + length <= size) { const index = Buffer.alloc(length); await handle.read(index, 0, length, at); return { buffer: index, place: { type, at: 0, body: 8, end: length } }; }
    at += length;
  }
  return refuse('MP4의 목록이 없습니다. 파일이 끝까지 쓰이지 않았을 수 있습니다.');
}

/** Reads one track of a file: its sample entry and, for every sample in the order it is stored, place, size and time. */
function readTrack({ buffer, place }, kind) {
  const track = boxes(buffer, place.body, place.end).filter(item => item.type === 'trak').find(item => { const handler = inside(buffer, item, 'mdia', 'hdlr'); return handler && buffer.toString('latin1', handler.body + 8, handler.body + 12) === kind; });
  if (!track) return null;
  const table = inside(buffer, track, 'mdia', 'minf', 'stbl'), header = inside(buffer, track, 'mdia', 'mdhd'), movie = inside(buffer, place, 'mvhd');
  if (!header || !movie || ['stsd', 'stts', 'stsc', 'stsz'].some(type => !inside(buffer, table, type)) || !inside(buffer, table, 'stco') && !inside(buffer, table, 'co64')) refuse('MP4의 목록이 완전하지 않습니다.');
  const part = type => inside(buffer, table, type), read = at => buffer.readUInt32BE(at), scaleOf = item => read(item.body + (buffer[item.body] === 1 ? 20 : 12));
  const scale = scaleOf(header), sizes = part('stsz'), count = read(sizes.body + 8), same = read(sizes.body + 4);
  const size = new Float64Array(count), offset = new Float64Array(count), time = new Float64Array(count), key = new Uint8Array(count);
  for (let index = 0; index < count; index++) size[index] = same || read(sizes.body + 12 + index * 4);

  const wide = part('co64'), chunks = wide ?? part('stco'), chunkCount = read(chunks.body + 4), groups = part('stsc'), groupCount = read(groups.body + 4);
  for (let chunk = 0, group = 0, sample = 0; chunk < chunkCount && sample < count; chunk++) {
    while (group + 1 < groupCount && chunk + 1 >= read(groups.body + 8 + (group + 1) * 12)) group++;
    let at = wide ? Number(buffer.readBigUInt64BE(chunks.body + 8 + chunk * 8)) : read(chunks.body + 8 + chunk * 4);
    for (let left = read(groups.body + 12 + group * 12); left > 0 && sample < count; left--, sample++) { offset[sample] = at; at += size[sample]; }
  }
  const lengths = part('stts');
  for (let entry = 0, sample = 0, at = 0; entry < read(lengths.body + 4); entry++) {
    const delta = read(lengths.body + 12 + entry * 8);
    for (let left = read(lengths.body + 8 + entry * 8); left > 0 && sample < count; left--, sample++) { time[sample] = at; at += delta; }
  }
  const shifts = part('ctts');
  if (shifts) for (let entry = 0, sample = 0; entry < read(shifts.body + 4); entry++) {
    const shift = buffer.readInt32BE(shifts.body + 12 + entry * 8);
    for (let left = read(shifts.body + 8 + entry * 8); left > 0 && sample < count; left--, sample++) time[sample] += shift;
  }
  const keys = part('stss');
  if (keys) for (let entry = 0; entry < read(keys.body + 4); entry++) key[read(keys.body + 8 + entry * 4) - 1] = 1; else key.fill(1);

  // The edit list says which moment of the track is the start of the movie, and how long nothing is shown before it.
  const edits = inside(buffer, track, 'edts', 'elst');
  let starts = 0, empty = 0;
  if (edits) {
    const long = buffer[edits.body] === 1;
    for (let entry = 0, at = edits.body + 8; entry < read(edits.body + 4); entry++, at += long ? 20 : 12) {
      const length = long ? Number(buffer.readBigUInt64BE(at)) : read(at), from = long ? Number(buffer.readBigInt64BE(at + 8)) : buffer.readInt32BE(at + 4);
      if (from < 0) { empty += length / scaleOf(movie) * scale; continue; }
      starts = from; break;
    }
  }
  const description = part('stsd');
  if (read(description.body + 4) !== 1) refuse('한 트랙에 여러 형식이 섞인 파일입니다.');
  return { scale, count, size, offset, time, key, starts, empty, entry: Buffer.from(buffer.subarray(description.body + 8, description.end)) };
}

/** A sample entry with only what describes the format. Bitrates belong to the file it was read from. */
function sampleEntry(entry, fixed, kept) {
  const [{ type, body, end }] = boxes(entry), parts = boxes(entry, body + fixed, end).filter(item => kept.includes(item.type));
  return { type, bytes: box(type, entry.subarray(body, body + fixed), ...parts.map(item => bytes(entry, item))), format: Buffer.concat(parts.map(item => item.type === 'esds' ? soundFormat(bytes(entry, item)) : bytes(entry, item))) };
}
/** The part of an `esds` box that a decoder is set up with. The rest are bitrates. */
function soundFormat(esds) {
  for (let at = 12; at < esds.length - 1;) {
    const tag = esds[at++]; let length = 0, byte; do { byte = esds[at++]; length = length * 128 + (byte & 127); } while (byte & 128 && at < esds.length);
    if (tag === 5) return esds.subarray(at, at + length);
    at += tag === 3 ? 3 : tag === 4 ? 13 : length;
  }
  return refuse('소리 형식을 읽지 못했습니다.');
}

async function openSources(paths) {
  const sources = new Map();
  try {
    await Promise.all([...new Set(paths)].map(async path => { const handle = await open(path, 'r'); sources.set(path, { handle, tracks: {} }); sources.get(path).index = await readIndex(handle); }));
    return sources;
  } catch (error) { await closeSources(sources); throw error; }
}
const closeSources = sources => Promise.all([...sources.values()].map(source => source.handle.close().catch(() => {})));
const trackOf = (source, kind) => source.tracks[kind] ??= readTrack(source.index, kind) ?? refuse(kind === 'vide' ? '영상이 없는 파일입니다.' : '소리가 없는 파일입니다.');

/** The samples of pictures `from`–`to`, in the order they are stored. */
function pictures(track, from, to) {
  track.frame ??= Int32Array.from(track.time, time => Math.round((time - track.starts + track.empty) * FPS / track.scale));
  track.keys ??= new Map(Array.from(track.key.keys()).filter(index => track.key[index]).map(index => [track.frame[index], index]));
  const first = track.keys.get(from), end = to === undefined ? track.count : track.keys.get(to) ?? (to === Math.max(...track.frame.subarray(-32)) + 1 ? track.count : undefined);
  if (first === undefined || end === undefined || end <= first) refuse(`장면 묶음의 경계가 아닙니다: ${from}–${to}`);
  for (let index = first, last = to ?? from + track.count - first; index < end; index++) if (track.frame[index] < from || track.frame[index] >= last) refuse(`장면 묶음이 밖의 장면과 이어져 있습니다: ${from}–${to}`);
  if (to !== undefined && end - first !== to - from) refuse(`장면이 빠져 있습니다: ${from}–${to}`);
  return { first, end };
}

/** Runs of equal values, as the tables of an MP4 want them. */
function runs(length, value) {
  const list = [];
  for (let index = 0; index < length; index++) { const next = value(index), last = list.at(-1); if (last && last[1] === next) last[0]++; else list.push([1, next]); }
  return list;
}

function trackBox(id, { samples, scale, step, shift, seconds, entry, media, width = 0, height = 0, chunkSizes }, offsets, wide) {
  const duration = Math.round(seconds * MOVIE_SCALE), isVideo = media === 'vide', keys = [];
  if (isVideo) samples.key.forEach((value, index) => { if (value) keys.push(index + 1); });
  const lengths = Buffer.alloc(samples.size.length * 4); samples.size.forEach((value, index) => lengths.writeUInt32BE(value, index * 4));
  const chunks = [], shifts = isVideo ? runs(samples.size.length, index => samples.shift[index] + shift) : [];
  chunkSizes.forEach((count, index) => { if (count !== chunkSizes[index - 1]) chunks.push(index + 1, count, 1); });
  const places = Buffer.alloc(offsets.length * (wide ? 8 : 4)); offsets.forEach((value, index) => wide ? places.writeBigUInt64BE(BigInt(value), index * 8) : places.writeUInt32BE(value, index * 4));
  return box('trak',
    full('tkhd', 0, 3, u32(0, 0, id, 0, duration, 0, 0), u16(0, isVideo ? 0 : 1, isVideo ? 0 : 0x0100, 0), u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000, width * 65536, height * 65536)),
    box('edts', full('elst', 0, 0, u32(1, duration, shift), u16(1, 0))),
    box('mdia',
      full('mdhd', 0, 0, u32(0, 0, scale, samples.size.length * step), u16(0x55c4, 0)),
      full('hdlr', 0, 0, u32(0), Buffer.from(media, 'latin1'), u32(0, 0, 0), Buffer.from(isVideo ? 'VideoHandler\0' : 'SoundHandler\0', 'latin1')),
      box('minf',
        isVideo ? full('vmhd', 0, 1, u16(0, 0, 0, 0)) : full('smhd', 0, 0, u16(0, 0)),
        box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
        box('stbl',
          full('stsd', 0, 0, u32(1), entry),
          full('stts', 0, 0, u32(1, samples.size.length, step)),
          ...(isVideo ? [full('stss', 0, 0, u32(keys.length, ...keys))] : []),
          ...(shifts.length ? [full('ctts', 0, 0, u32(shifts.length), ...shifts.map(([count, value]) => u32(count, value)))] : []),
          full('stsc', 0, 0, u32(chunks.length / 3, ...chunks)),
          full('stsz', 0, 0, u32(0, samples.size.length), lengths),
          wide ? full('co64', 0, 0, u32(offsets.length), places) : full('stco', 0, 0, u32(offsets.length), places),
          // Sound needs the packet before the one where playing begins.
          ...(isVideo ? [] : [full('sgpd', 1, 0, Buffer.from('roll', 'latin1'), u32(2, 1), u16(0xffff)), full('sbgp', 0, 0, Buffer.from('roll', 'latin1'), u32(1, samples.size.length, 1))]),
        ))));
}

/**
 * Works out the whole file without writing it. `pieces` are `{ path, from, to }` in 30 fps pictures of their file, in
 * order; without `to` a piece goes on to its end. `sound` is one file or a list of `{ path, from, to }` in packets of
 * 1024 samples, the first packet being the encoder's run-in. Close the plan when it is no longer read from.
 */
export async function planMovie({ pieces, sound }) {
  const sounds = (Array.isArray(sound) ? sound : sound ? [sound] : []).map(item => typeof item === 'string' ? { path: item } : item);
  if (!pieces.length) refuse('이어 붙일 장면이 없습니다.');
  const sources = await openSources([...pieces, ...sounds].map(item => item.path));
  try {
    const video = { size: [], key: [], shift: [] }, audio = { size: [] }, from = { vide: [], soun: [] };
    let look, tone, frames = 0, width = 0, height = 0, rate = 0;
    for (const piece of pieces) {
      const track = trackOf(sources.get(piece.path), 'vide'), { first, end } = pictures(track, piece.from ?? 0, piece.to), entry = track.look ??= sampleEntry(track.entry, 78, ['avcC', 'colr', 'pasp']);
      if (entry.type !== 'avc1') refuse('H.264가 아닌 영상입니다.');
      if (look && !look.format.equals(entry.format)) refuse('인코더 설정이 다른 조각은 이어 붙일 수 없습니다.');
      if (!look) { look = entry; width = entry.bytes.readUInt16BE(32); height = entry.bytes.readUInt16BE(34); }
      for (let index = first; index < end; index++) {
        video.shift.push(frames + track.frame[index] - (piece.from ?? 0) - video.size.length);
        video.size.push(track.size[index]); video.key.push(track.key[index]); from.vide.push([piece.path, track.offset[index]]);
      }
      frames += end - first;
    }
    for (const piece of sounds) {
      const track = trackOf(sources.get(piece.path), 'soun'), entry = track.tone ??= sampleEntry(track.entry, 28, ['esds']), end = piece.to ?? track.count;
      if (entry.type !== 'mp4a') refuse('AAC가 아닌 소리입니다.');
      if (tone && !tone.format.equals(entry.format)) refuse('인코더 설정이 다른 소리는 이어 붙일 수 없습니다.');
      if (end > track.count || (piece.from ?? 0) >= end) refuse(`소리에 없는 부분입니다: ${piece.from}–${piece.to}`);
      tone = entry; rate = track.scale; for (let index = piece.from ?? 0; index < end; index++) { audio.size.push(track.size[index]); from.soun.push([piece.path, track.offset[index]]); }
    }
    const seconds = frames / FPS, runIn = 1024;
    if (sounds.length && (audio.size.length - 1) * 1024 / rate < seconds - 0.05) refuse('소리가 영상보다 짧습니다.');

    // Turns of a second: how many samples of each track stand together, and where the bytes come from.
    const tracks = [{ media: 'vide', samples: video, scale: VIDEO_SCALE, step: STEP, shift: Math.max(0, -Math.min(...runs(video.shift.length, index => video.shift[index]).map(([, value]) => value))), seconds, entry: look.bytes, width, height, chunkSizes: [], at: 0 }];
    for (const [index, value] of video.shift.entries()) video.shift[index] = value * STEP;
    tracks[0].shift *= STEP;
    if (sounds.length) tracks.push({ media: 'soun', samples: audio, scale: rate, step: 1024, shift: runIn, seconds, entry: tone.bytes, chunkSizes: [], at: 0 });
    const reads = [], places = tracks.map(() => []);
    let length = 0;
    for (let turn = 1; tracks.some(track => track.at < track.samples.size.length); turn++) for (const [index, track] of tracks.entries()) {
      const end = Math.min(track.samples.size.length, Math.ceil(turn * TURN * track.scale / track.step));
      if (end <= track.at) continue;
      track.chunkSizes.push(end - track.at); places[index].push(length);
      for (; track.at < end; track.at++) {
        const [path, offset] = from[track.media][track.at], size = track.samples.size[track.at], last = reads.at(-1);
        if (last && last.path === path && last.offset + last.length === offset) last.length += size; else reads.push({ path, offset, length: size });
        length += size;
      }
    }
    const type = box('ftyp', Buffer.from('isom', 'latin1'), u32(512), Buffer.from('isomiso2avc1mp41', 'latin1'));
    const build = (start, wide) => box('moov', full('mvhd', 0, 0, u32(0, 0, MOVIE_SCALE, Math.round(seconds * MOVIE_SCALE), 0x10000), u16(0x0100, 0), u32(0, 0, 0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000, 0, 0, 0, 0, 0, 0, tracks.length + 1)), ...tracks.map((track, index) => trackBox(index + 1, track, places[index].map(place => place + start), wide)));
    // The places depend on the size of the index, and that only on how many there are and how wide they are written.
    const wide = length > 0xf0000000, front = type.length + build(0, wide).length + (wide ? 16 : 8);
    const head = Buffer.concat([type, build(front, wide), wide ? Buffer.concat([u32(1), Buffer.from('mdat', 'latin1'), u64(length + 16)]) : Buffer.concat([u32(length + 8), Buffer.from('mdat', 'latin1')])]);
    return { size: head.length + length, frames, head, reads, handles: sources, close: () => closeSources(sources) };
  } catch (error) { await closeSources(sources); throw error; }
}

/** The bytes `start`–`end` of a planned file, as a download asks for them. */
export async function* movieBytes({ head, reads, handles, size }, start = 0, end = size, { signal } = {}) {
  if (start < head.length) yield head.subarray(start, Math.min(end, head.length));
  let at = head.length, buffer = Buffer.allocUnsafe(BLOCK), used = 0;
  for (const { path, offset, length } of reads) {
    if (at >= end) break;
    let skip = Math.max(0, start - at);
    const stop = Math.min(length, end - at);
    while (skip < stop) {
      signal?.throwIfAborted();
      const wanted = Math.min(stop - skip, BLOCK - used), { bytesRead } = await handles.get(path).handle.read(buffer, used, wanted, offset + skip);
      if (!bytesRead) refuse('영상 조각이 중간에 끝났습니다.');
      used += bytesRead; skip += bytesRead;
      if (used === BLOCK) { yield buffer; buffer = Buffer.allocUnsafe(BLOCK); used = 0; }
    }
    at += length;
  }
  if (used) yield buffer.subarray(0, used);
}

/** Writes the joined MP4. A file under `outputPath` is always a complete one. */
export async function joinMovie({ pieces, sound, outputPath, signal, onProgress }) {
  const plan = await planMovie({ pieces, sound }), partial = `${outputPath}.${randomUUID()}.tmp`;
  try {
    const target = await open(partial, 'wx');
    try {
      let written = 0;
      for await (const block of movieBytes(plan, 0, plan.size, { signal })) { await target.writeFile(block); written += block.length; onProgress?.(written / plan.size); }
      if (written !== plan.size) refuse(`파일의 크기가 맞지 않습니다: 예상 ${plan.size}, 실제 ${written}`);
    } finally { await target.close(); }
    await rename(partial, outputPath);
    return { frames: plan.frames, size: plan.size };
  } catch (error) { await rm(partial, { force: true }); throw error; } finally { await plan.close(); }
}
