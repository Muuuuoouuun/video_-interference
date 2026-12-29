import { availableParallelism } from 'node:os';

/** Parallel single-threaded media tasks: up to `limit`, never more than the machine's cores. */
export const mediaConcurrency = (limit = 4) => Math.max(1, Math.min(limit, availableParallelism()));

/**
 * Runs task(item, index, signal) with at most `limit` in flight and returns results in input order.
 * The first failure aborts the shared signal, waits for every started task to settle, then rethrows,
 * so no native process is left writing into a folder the caller is about to remove.
 */
export async function mapLimit(items, limit, task, signal) {
  signal?.throwIfAborted();
  if (!items.length) return [];
  const results = new Array(items.length), controller = new AbortController();
  const forward = () => controller.abort(signal.reason);
  signal?.addEventListener('abort', forward, { once: true });
  let next = 0;
  async function worker() {
    while (!controller.signal.aborted && next < items.length) {
      const index = next++;
      try { results[index] = await task(items[index], index, controller.signal); }
      catch (error) { controller.abort(error); }
    }
  }
  try {
    const workers = Math.max(1, Math.min(limit, items.length));
    await Promise.all(Array.from({ length: workers }, worker));
    controller.signal.throwIfAborted();
    return results;
  } finally { signal?.removeEventListener('abort', forward); }
}
