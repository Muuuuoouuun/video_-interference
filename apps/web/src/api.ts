import type { ApiError } from '../../../packages/core/types';

const OFFLINE = '로컬 작업 서버에 연결하지 못했습니다. 앱이 실행 중인지 확인한 뒤 다시 시도해 주세요.';
const TIMEOUT = '로컬 작업 서버의 응답이 지연되고 있습니다. 연결을 확인해 주세요.';

export class ConnectionError extends Error {}

// Bound short control requests, not native scans, exports or long polls.
// An interrupted POST may have reached the worker. Never replay it here.
function deadline(path: string) {
  if (path === '/api/pulse' || path === '/api/health' || path === '/api/import-status') return 3500;
  if (path === '/api/state' || path === '/api/comments' || path === '/api/clips' || path === '/api/project') return 12_000;
  return 0;
}

/** A proxy error page or an empty body is reported with its HTTP status instead of a JSON parse error. */
function readResult<T>(status: number, ok: boolean, text: string, fallback: string): T {
  let value: unknown;
  if (text) { try { value = JSON.parse(text); } catch { value = undefined; } }
  if (!ok) {
    const message = (value as ApiError | undefined)?.error;
    if (!message && status >= 500) throw new ConnectionError(`${OFFLINE} (HTTP ${status})`);
    throw new Error(message || `${fallback} (HTTP ${status})`);
  }
  if (value === undefined) throw new Error(`${fallback} 서버 응답을 읽지 못했습니다.`);
  return value as T;
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const ms = deadline(path);
  const timeout = ms ? AbortSignal.timeout(ms) : undefined;
  const stop = signal && timeout ? AbortSignal.any([signal, timeout]) : signal ?? timeout;
  const payload = body === undefined ? undefined : JSON.stringify(body);
  let response: Response, text: string;
  try {
    response = await fetch(path, { method, signal: stop, headers: payload === undefined ? undefined : { 'Content-Type': 'application/json' }, body: payload });
    text = await response.text();
  } catch {
    signal?.throwIfAborted();
    throw new ConnectionError(timeout?.aborted ? TIMEOUT : OFFLINE);
  }
  return readResult<T>(response.status, response.ok, text, '작업을 완료하지 못했습니다.');
}

export const isAbortError = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

export interface UploadOptions { onProgress?: (sentBytes: number, totalBytes: number) => void; signal?: AbortSignal }

/** XHR instead of fetch: browsers report request-body progress only for XHR uploads. */
export function upload<T>(path: string, file: Blob, name: string, role?: string, { onProgress, signal }: UploadOptions = {}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('업로드를 취소했습니다.', 'AbortError')); return; }
    const request = new XMLHttpRequest();
    let stall: number | undefined;
    const abort = () => request.abort();
    const settle = () => { window.clearTimeout(stall); signal?.removeEventListener('abort', abort); };
    const watch = (ms: number) => {
      window.clearTimeout(stall);
      stall = window.setTimeout(() => {
        settle();
        reject(new ConnectionError(TIMEOUT));
        request.abort();
      }, ms);
    };
    request.open('POST', path);
    request.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    request.setRequestHeader('X-File-Name', encodeURIComponent(name));
    if (role) request.setRequestHeader('X-Asset-Role', role);
    request.upload.onprogress = event => {
      watch(45_000);
      onProgress?.(event.loaded, event.lengthComputable ? event.total : file.size);
    };
    // After the last upload byte the worker can still be encoding a long
    // video. Bound that phase separately from a stalled network transfer.
    request.upload.onload = () => watch(path === '/api/attachments' ? 120_000 : 30 * 60_000);
    request.onload = () => { settle(); try { resolve(readResult<T>(request.status, request.status >= 200 && request.status < 300, request.responseText, '파일을 가져오지 못했습니다.')); } catch (error) { reject(error); } };
    request.onerror = () => { settle(); reject(new ConnectionError(OFFLINE)); };
    request.onabort = () => { settle(); reject(new DOMException('업로드를 취소했습니다.', 'AbortError')); };
    signal?.addEventListener('abort', abort, { once: true });
    watch(45_000);
    try { request.send(file); } catch (error) { settle(); reject(error); }
  });
}
