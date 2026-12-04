/**
 * The calls nobody else will end: one that rang and was not answered becomes `missed`, and an
 * answered one whose voice session died with its task becomes `failed`.
 *
 * Runs on every task: each transition is one conditional update, so exactly one task gets the row
 * and announces it.
 */

import { expireRingingCalls, failOrphanedCalls } from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import { log } from '../logger.js';
import { publishCall } from './events.js';

const INTERVAL_MS = 5_000;
/** A voice session may be resuming or settling: only a session gone this long has orphaned a call. */
const ORPHAN_GRACE_MS = 60_000;

let timer: NodeJS.Timeout | null = null;
let running: Promise<void> | null = null;

export async function sweepCalls(): Promise<void> {
  const db = getDb();
  const settled = [
    ...(await expireRingingCalls(db)),
    ...(await failOrphanedCalls(db, ORPHAN_GRACE_MS)),
  ];
  await Promise.all(settled.map(publishCall));
}

export function startCallSweep(): void {
  if (timer) return;
  timer = setInterval(() => {
    if (running) return;
    running = sweepCalls()
      .catch((err: unknown) => log.general.warn({ err }, 'Call sweep failed'))
      .finally(() => {
        running = null;
      });
  }, INTERVAL_MS);
  timer.unref?.();
}

export async function stopCallSweep(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = null;
  await running;
}
