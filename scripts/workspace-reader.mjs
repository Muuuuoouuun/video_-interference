import { stat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { describeEdits, listVersions, versionName } from '../packages/core/drafts.mjs';
import { planBrief } from '../packages/core/plan-brief.mjs';
import { scanVideo } from '../apps/worker/video-scan.mjs';

/** A read-only snapshot never runs the worker's startup recovery, so a live worker's jobs stay untouched. */
export async function readWorkspace(storage) {
  const path = join(storage, 'project.sqlite');
  try { await stat(path); } catch { throw new Error(`앱 저장 폴더에서 프로젝트를 찾지 못했습니다: ${path}`); }
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const record = db.prepare('SELECT data FROM workspace WHERE id = 1').get();
    if (!record) throw new Error('저장된 프로젝트가 없습니다. 앱에서 영상을 먼저 열어 주세요.');
    const data = JSON.parse(record.data);
    if (!data.state) throw new Error('저장된 프로젝트가 없습니다. 앱에서 영상을 먼저 열어 주세요.');
    return data;
  } finally { db.close(); }
}

export const versionsOf = ({ state }) => listVersions(state.versions, state.drafts);
/** The version somebody means by its name ("원본", "시안 1") or number, or the one that is open in the app. */
export function findVersion({ state }, wanted) {
  if (wanted === undefined || wanted === '') {
    const open = state.versions.find(version => version.id === state.project.activeVersionId);
    if (!open) throw new Error('앱에서 열려 있는 버전을 찾지 못했습니다.');
    return open;
  }
  const list = versionsOf({ state }), text = String(wanted).trim();
  const found = list.find(version => versionName(version) === text) ?? (/^v?\d+$/i.test(text) ? list.find(version => version.number === Number(text.replace(/^v/i, ''))) : undefined);
  if (!found) throw new Error(`‘${text}’ 버전을 찾지 못했습니다. 있는 버전: ${list.map(versionName).join(', ')}`);
  return found;
}

/** The project as text an AI can plan edits from. Pauses and scene changes are read or measured here, never stored. */
export async function briefFor(data, storage, version, options) {
  const scan = await scanVideo({ data, storage, keep: false }).catch(() => undefined);
  return planBrief(data.state, version, { ...options, scan, edits: describeEdits(version, data.snapshots?.[version.id] ?? []) });
}

/** Hands a plan to the running app, which opens it as a draft of its own and switches nothing on screen. */
export async function sendPlan(port, plan, versionId) {
  let response;
  try { response = await fetch(`http://127.0.0.1:${port}/api/edit-plans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan, open: false, ...(versionId ? { versionId } : {}) }) }); }
  catch { throw new Error(`앱에 연결하지 못했습니다(포트 ${port}). 앱을 켠 뒤 다시 보내 주세요.`); }
  let value;
  try { value = await response.json(); } catch { throw new Error(`앱의 답을 읽지 못했습니다. (HTTP ${response.status})`); }
  if (response.ok || value.problems) return value;
  throw new Error(value.error || `앱이 편집안을 받지 못했습니다. (HTTP ${response.status})`);
}
