import { join } from 'node:path';
import { ingest } from '../apps/worker/engine.mjs';

/** Same review encoder, thumbnails, scene scores and private file metadata as the editor. */
export async function benchmarkImport(sourcePath, work) {
  const previewPath = join(work, 'review.mp4'), file = { sourcePath, previewPath };
  const start = performance.now();
  const info = await ingest(sourcePath, previewPath, join(work, 'thumb.jpg'), {
    sceneScoresPath: join(work, 'scores.txt'), onReview: review => { file.review = review; },
  });
  return {
    asset: { ...info, id: 'source' }, files: { source: file }, previewPath,
    importMs: Math.round(performance.now() - start),
  };
}
