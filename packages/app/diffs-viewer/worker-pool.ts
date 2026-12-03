/**
 * The syntax-highlighting worker pool of `@pierre/diffs`, shared by every patch on screen.
 *
 * Adapted from third-party code (see THIRD_PARTY_NOTICES.md): one pool for the page, counted by its
 * users, torn down a while after the last one leaves. Both themes are loaded into it and each patch
 * says which it reads in, so a change of light or dark repaints with no new pool and no message to
 * the workers.
 */
import { WorkerPoolManager } from '@pierre/diffs/worker';
import { DIFF_THEMES } from './patch-options';

/** How long an unused pool is kept before its workers are stopped. */
const IDLE_TTL_MS = 30_000;

function poolSize(): number {
  const cores = Math.max(1, navigator.hardwareConcurrency || 4);
  return Math.max(2, Math.min(6, Math.floor(cores / 2)));
}

interface SharedPool {
  readonly pool: WorkerPoolManager;
  consumers: number;
  idle: ReturnType<typeof setTimeout> | undefined;
}

let shared: SharedPool | undefined;

function create(workerUrl: string): SharedPool {
  const pool = new WorkerPoolManager(
    {
      workerFactory: () => new Worker(workerUrl),
      poolSize: poolSize(),
      totalASTLRUCacheSize: 240,
    },
    { theme: DIFF_THEMES, tokenizeMaxLineLength: 1_000 },
  );
  // A worker that cannot load (the file is missing, a strict policy) leaves the pool without one:
  // the library then highlights on the main thread, which is slower and not wrong.
  void pool.initialize().catch(() => {});
  return { pool, consumers: 0, idle: undefined };
}

/** Takes the page's pool, and gives it back by calling the function returned. */
export function acquirePool(workerUrl: string): { pool: WorkerPoolManager; release(): void } {
  const entry = shared ?? create(workerUrl);
  shared = entry;
  clearTimeout(entry.idle);
  entry.idle = undefined;
  entry.consumers += 1;
  let released = false;
  return {
    pool: entry.pool,
    release() {
      if (released) return;
      released = true;
      entry.consumers -= 1;
      if (entry.consumers !== 0) return;
      entry.idle = setTimeout(() => {
        entry.pool.terminate();
        if (shared === entry) shared = undefined;
      }, IDLE_TTL_MS);
    },
  };
}
