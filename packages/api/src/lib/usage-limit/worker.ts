/**
 * Resumes the turns waiting out a usage limit once it resets (ADR 0051).
 *
 * Not leader-gated: a wait is claimed with `FOR UPDATE SKIP LOCKED` under an owner-checked lease,
 * as the effect outbox claims its rows, so N API tasks never run the same one. Unlike an effect, a
 * resume is at most once. With the switch off (`config.ts`) nothing starts and nothing is claimed.
 */

import { randomUUID } from 'node:crypto';
import { getDb, type ApiDatabase } from '../../db/index.js';
import {
  claimDueUsageLimitWait,
  failAbandonedUsageLimitResumes,
  finishUsageLimitWait,
} from '../../db/chat/usageLimitWaitRepository.js';
import { log } from '../logger.js';
import { usageLimitAutoResumeEnabled } from './config.js';
import { resumeUsageLimitedTurn, tellResumeFailed, type ResumeOutcome } from './resume.js';

const POLL_INTERVAL_MS = 30_000;
/** Turns one drain may run, one after another. */
const BATCH_SIZE = 5;

export type UsageLimitDrainResult = Record<ResumeOutcome, number>;

const errorTypeOf = (error: unknown) => (error instanceof Error ? error.name : typeof error);

/** Claim and resume due waits, one at a time. Safe to call from any number of instances. */
export async function drainUsageLimitWaits(
  db: ApiDatabase,
  options: { leaseOwner?: string; limit?: number; signal?: AbortSignal } = {},
): Promise<UsageLimitDrainResult> {
  const result: UsageLimitDrainResult = { resumed: 0, failed: 0, superseded: 0, deferred: 0 };
  if (!usageLimitAutoResumeEnabled()) return result;
  const leaseOwner = options.leaseOwner ?? `usage-limit:${process.pid}:${randomUUID()}`;

  for (const abandoned of await failAbandonedUsageLimitResumes(db)) {
    result.failed += 1;
    await tellResumeFailed(abandoned);
  }

  for (let taken = 0; taken < (options.limit ?? BATCH_SIZE); taken++) {
    if (options.signal?.aborted) break;
    const wait = await claimDueUsageLimitWait(db, leaseOwner);
    if (!wait) break;
    let outcome: ResumeOutcome;
    try {
      outcome = await resumeUsageLimitedTurn(wait, leaseOwner);
    } catch (error: unknown) {
      // The type only: a failed query's message carries the conversation's text.
      log.general.warn(
        { waitId: wait.id, errorType: errorTypeOf(error) },
        'Could not resume a usage-limited turn',
      );
      outcome = 'failed';
    }
    result[outcome] += 1;
    if (outcome === 'deferred') continue;
    const owned = await finishUsageLimitWait(db, wait.id, leaseOwner, outcome);
    if (owned && outcome === 'failed') await tellResumeFailed(wait);
  }
  return result;
}

let timer: ReturnType<typeof setInterval> | undefined;
let stopping: AbortController | undefined;
let inFlight: Promise<void> | undefined;

function tick(): void {
  if (!stopping || inFlight) return;
  inFlight = drainUsageLimitWaits(getDb(), { signal: stopping.signal })
    .then((result) => {
      if (result.resumed > 0 || result.failed > 0) {
        log.general.info(result, 'Usage limit resume batch complete');
      }
    })
    .catch((error: unknown) =>
      log.general.error({ errorType: errorTypeOf(error) }, 'Usage limit resume drain failed'),
    )
    .finally(() => {
      inFlight = undefined;
    });
}

export function startUsageLimitResumeWorker(): void {
  if (timer || !usageLimitAutoResumeEnabled()) return;
  stopping = new AbortController();
  timer = setInterval(tick, POLL_INTERVAL_MS);
  timer.unref?.();
}

export async function stopUsageLimitResumeWorker(): Promise<void> {
  clearInterval(timer);
  timer = undefined;
  stopping?.abort();
  stopping = undefined;
  await inFlight;
}
