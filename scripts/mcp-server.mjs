import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { extractVersionFrames, versionPicture } from '../apps/worker/version-picture.mjs';
import { versionName } from '../packages/core/drafts.mjs';
import { planProblems, readPlanTime, writePlanTime } from '../packages/core/edit-plan.mjs';
import { briefFor, findVersion, readWorkspace, sendPlan, versionsOf } from './workspace-reader.mjs';

/**
 * Lets an AI tool on this computer read the feedback and hand in drafts by itself (Model Context Protocol over
 * standard input and output). It opens the project read-only, never sends anything by itself, and a plan only ever
 * becomes a new draft in the running app. Video and sound files are never part of an answer.
 */
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, fallback) => { const index = process.argv.indexOf(`--${name}`); return index > 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback; };
const storage = resolve(option('storage', process.env.VI_STORAGE_ROOT || join(root, 'storage'))), port = option('port', process.env.PORT || '4318');

const TIME = '"분:초.소수"(예 "1:23.5")';
const VERSION = { type: 'string', description: '버전 이름(예: "원본", "시안 1"). 없으면 앱에서 열려 있는 버전' };
const STILLS = 12, COLUMNS = 3, CELL = { width: 480, height: 270, label: 26 };
const TOOLS = [
  {
    name: 'read_feedback', title: '피드백 읽기', annotations: { readOnlyHint: true, openWorldHint: false },
    description: '앱에 열린 영상의 길이, 사용자가 시간에 맞춰 남긴 피드백, 이미 넣은 편집, 말이 멈춘 곳, 장면이 바뀌는 곳, 버전 목록을 글로 읽습니다. 편집안을 만들기 전에 먼저 부르세요.',
    inputSchema: { type: 'object', additionalProperties: false, properties: { version: VERSION, include_transcripts: { type: 'boolean', description: '음성 메모의 자동 받아쓰기 포함(틀릴 수 있음)' } } },
  },
  {
    name: 'look_at', title: '장면 보기', annotations: { readOnlyHint: true, openWorldHint: false },
    description: `글만으로 판단할 수 없을 때, 정한 시각의 화면을 최대 ${STILLS}장까지 한 장의 작은 그림으로 봅니다. 영상 전체를 훑는 데 쓰지 마세요.`,
    inputSchema: { type: 'object', additionalProperties: false, required: ['times'], properties: { version: VERSION, times: { type: 'array', minItems: 1, maxItems: STILLS, items: { type: 'string', description: TIME } } } },
  },
  {
    name: 'propose_edits', title: '편집안 보내기', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    description: '편집 목록을 앱에 새 시안으로 보냅니다. 렌더 없이 바로 재생되고, 쓸지는 사용자가 앱에서 정합니다. 원본과 다른 시안은 바뀌지 않습니다. 모든 시간은 base 버전의 시간입니다. 앞에서 삭제해도 뒤 편집의 시간을 바꾸지 마세요. 앱이 켜져 있어야 합니다.',
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['title', 'edits'], properties: {
        title: { type: 'string', maxLength: 80, description: '시안 이름. 짧게' },
        base: { type: 'string', description: 'read_feedback이 알려 준 기준 버전의 base 값' },
        edits: {
          type: 'array', minItems: 1, maxItems: 200, items: {
            type: 'object', additionalProperties: false, required: ['do', 'from', 'to'], properties: {
              do: { type: 'string', enum: ['cut', 'keep', 'speed', 'volume', 'text'], description: 'cut 삭제 · keep 이 구간들만 남기기 · speed 배속(rate) · volume 음량(gain) · text 자막(text)' },
              from: { type: 'string', description: `시작 ${TIME}` }, to: { type: 'string', description: `끝 ${TIME}` },
              rate: { type: 'number', description: 'speed: 0.25~4, 원본 속도 기준' }, gain: { type: 'number', description: 'volume: 0~2, 0은 음소거' },
              text: { type: 'string', description: 'text: 자막 문구, 300자까지' }, position: { type: 'string', enum: ['bottom', 'center', 'top'], description: 'text: 위치, 기본 bottom' },
              size: { type: 'number', description: 'text: 글자 크기 배율 0.5~3, 기본 1' }, color: { type: 'string', description: 'text: 글자 색 "#FFFFFF"' },
              why: { type: 'string', description: '이유. 사용자가 보고 판단할 수 있게 짧게' }, feedbackId: { type: 'string', description: '이 편집이 처리한 피드백의 id' },
            },
          },
        },
      },
    },
  },
];
const INSTRUCTIONS = '사용자가 자기 영상을 보며 시간에 맞춰 남긴 피드백을 read_feedback으로 읽고, 편집안을 propose_edits로 보내면 앱에 새 시안이 생깁니다. 글을 먼저 읽고, 필요할 때만 look_at으로 몇 장면을 보세요. 확실하지 않은 것은 편집하지 말고 사용자에게 물어 주세요.';

const text = (value, isError = false) => ({ content: [{ type: 'text', text: value }], ...(isError ? { isError: true } : {}) });
const escapeXml = value => value.replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]);

async function stills(data, { version: wanted, times }) {
  if (!Array.isArray(times) || !times.length || times.length > STILLS) return text(`times에 시각을 1~${STILLS}개 적어 주세요.`, true);
  const version = findVersion(data, wanted), frames = times.map(readPlanTime), bad = times.filter((_, index) => frames[index] === null || frames[index] >= version.durationFrames);
  if (bad.length) return text(`영상(${writePlanTime(version.durationFrames)}) 안의 시각이 아닙니다: ${bad.join(', ')}`, true);
  const directory = await mkdtemp(join(tmpdir(), 'video-interference-stills-'));
  try {
    const { paths } = await extractVersionFrames({ picture: versionPicture(version, data.files), frames, directory, filter: `scale=${CELL.width}:${CELL.height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${CELL.width}:${CELL.height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`, outputArgs: ['-q:v', '4'] });
    if (paths.includes(null)) return text('이 시각의 화면을 꺼내지 못했습니다.', true);
    const columns = Math.min(COLUMNS, frames.length), rows = Math.ceil(frames.length / columns), width = columns * CELL.width, height = rows * (CELL.height + CELL.label);
    const place = index => ({ left: index % columns * CELL.width, top: Math.floor(index / columns) * (CELL.height + CELL.label) });
    const labels = frames.map((frame, index) => `<text x="${place(index).left + 10}" y="${place(index).top + CELL.height + 18}">${escapeXml(writePlanTime(frame))}</text>`).join('');
    const image = await sharp({ create: { width, height, channels: 3, background: '#16181d' } })
      .composite([...paths.map((input, index) => ({ input, ...place(index) })), { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g font-family="monospace" font-size="15" fill="#ffffff">${labels}</g></svg>`), left: 0, top: 0 }])
      .jpeg({ quality: 78 }).toBuffer();
    return { content: [{ type: 'text', text: `${versionName(version)}의 ${frames.map(writePlanTime).join(', ')} 화면입니다. 왼쪽 위부터 차례대로입니다.` }, { type: 'image', data: image.toString('base64'), mimeType: 'image/jpeg' }] };
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function callTool(name, input = {}) {
  const data = await readWorkspace(storage);
  if (name === 'read_feedback') {
    const version = findVersion(data, input.version), open = data.state.project.activeVersionId;
    const list = versionsOf(data).map(item => `- ${versionName(item)} (${writePlanTime(item.durationFrames)})${item.id === open ? ' · 앱에서 열려 있음' : ''}`);
    return text(`${(await briefFor(data, storage, version, { voice: input.include_transcripts === true, tool: 'propose_edits' })).text}\n\n## 버전\n${list.join('\n')}`);
  }
  if (name === 'look_at') return stills(data, input);
  const sent = await sendPlan(port, input);
  if (sent.problems) return text(planProblems(sent.problems), true);
  return text(`앱에 시안 ‘${sent.label}’을 만들었습니다. 편집 ${sent.editCount}개, 길이 ${writePlanTime(sent.baseDurationFrames)} → ${writePlanTime(sent.durationFrames)}. 사용자에게 앱에서 재생해 보고 정하라고 알려 주세요.`);
}

// Two generations of the protocol: requests that carry their version themselves, and the older opening handshake.
const PREFIX = 'io.modelcontextprotocol/', MODERN = ['2026-07-28'], LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER = { name: 'video-interference', title: 'Video Interference', version: '0.1.0' };
const failure = (code, message, data) => Object.assign(new Error(message), { code, data });
const CACHED = { ttlMs: 3_600_000, cacheScope: 'private' };

async function answer(method, params = {}) {
  const version = params?._meta?.[`${PREFIX}protocolVersion`], modern = version !== undefined;
  if (modern && !MODERN.includes(version)) throw failure(-32022, 'Unsupported protocol version', { supported: [...MODERN, ...LEGACY], requested: version });
  const complete = (result, cached = false) => modern ? { resultType: 'complete', ...result, ...(cached ? CACHED : {}), _meta: { [`${PREFIX}serverInfo`]: SERVER } } : result;
  if (method === 'initialize') return { protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities: { tools: {} }, serverInfo: SERVER, instructions: INSTRUCTIONS };
  if (method === 'server/discover') return complete({ supportedVersions: [...MODERN, ...LEGACY], capabilities: { tools: {} }, instructions: INSTRUCTIONS }, true);
  if (method === 'ping') return complete({});
  if (method === 'tools/list') return complete({ tools: TOOLS }, true);
  if (method === 'tools/call') {
    if (!TOOLS.some(tool => tool.name === params.name)) throw failure(-32602, `Unknown tool: ${params.name}`);
    // What went wrong goes back to the AI as an answer, so it can correct itself or tell the person.
    return complete(await callTool(params.name, params.arguments).catch(error => text(error.message, true)));
  }
  throw failure(-32601, `Method not found: ${method}`);
}

const canceled = new Set();
const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
async function receive(line) {
  let message;
  try { message = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  const { id, method, params } = message ?? {};
  if (method === 'notifications/cancelled') canceled.add(params?.requestId);
  if (id === undefined || id === null || typeof method !== 'string') return;
  let reply;
  try { reply = { id, result: await answer(method, params) }; }
  catch (error) { reply = { id, error: { code: error.code ?? -32603, message: error.message, ...(error.data ? { data: error.data } : {}) } }; }
  if (!canceled.delete(id)) send(reply);
}
// When the tool closes its end, what was already asked is still answered and then the process ends by itself.
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => { if (line.trim()) void receive(line); });
