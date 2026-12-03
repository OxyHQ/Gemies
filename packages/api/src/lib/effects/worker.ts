/**
 * Runs the effect outbox after commit (ADR 0049).
 *
 * Not leader-gated, and that is a property of the claim rather than an omission: rows are taken with
 * `FOR UPDATE SKIP LOCKED` under an owner-checked lease, so N API tasks share the queue and a task
 * that dies mid-effect has its lease lapse into somebody else's claim. A single leader would give
 * neither the parallelism nor the recovery (the same reasoning as the moderation outbox). The sweep
 * that deletes finished rows stays under the existing leader election, in `db/expirySweeper.ts`.
 *
 * The loop always runs, flag on or off (`config.ts`): rows written while it was on must still drain
 * after it is turned off, and an idle poll is one indexed read of an empty claim set.
 */

import { randomUUID } from 'node:crypto';
import { getDb, type ApiDatabase } from '../../db/index.js';
import {
  claimEffects,
  completeEffect,
  failEffect,
  type ClaimedEffect,
} from '../../db/coordination/effectOutboxRepository.js';
import {
  EFFECT_LEASE_MS,
  PermanentEffectError,
  effectRetryDelayMs,
} from '../../domain/effect-outbox.js';
import { log } from '../logger.js';
import { EFFECT_HANDLERS } from './handlers.js';

const POLL_INTERVAL_MS = 2_000;
const BATCH_SIZE = 10;
/** Shorter than the lease, so a hung handler is failed here before another worker reclaims the row. */
const ATTEMPT_TIMEOUT_MS = Math.floor(EFFECT_LEASE_MS / 2);

export interface EffectWorkerResult {
  processed: number;
  failed: number;
  deadLettered: number;
}

function timeout(ms: number): { promise: Promise<never>; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Effect attempt timed out after ${ms}ms`)), ms);
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

const errorTypeOf = (error: unknown) => (error instanceof Error ? error.name : typeof error);

async function run(effect: ClaimedEffect): Promise<void> {
  const handler = EFFECT_HANDLERS[effect.kind] as (
    payload: unknown,
    effect: { id: string; dedupeKey: string },
  ) => Promise<void>;
  if (!handler) throw new PermanentEffectError(`No handler for effect kind '${effect.kind}'`);
  const deadline = timeout(ATTEMPT_TIMEOUT_MS);
  try {
    await Promise.race([handler(effect.payload, effect), deadline.promise]);
  } finally {
    deadline.cancel();
  }
}

/** Claim and run one batch. Bounded, at-least-once, and safe to call from any number of instances. */
export async function drainEffects(
  db: ApiDatabase,
  options: {
    leaseOwner?: string;
    limit?: number;
    signal?: AbortSignal;
    random?: () => number;
  } = {},
): Promise<EffectWorkerResult> {
  const leaseOwner = options.leaseOwner ?? `effects:${process.pid}:${randomUUID()}`;
  const result: EffectWorkerResult = { processed: 0, failed: 0, deadLettered: 0 };
  if (options.signal?.aborted) return result;
  const claimed = await claimEffects(db, { leaseOwner, limit: options.limit ?? BATCH_SIZE });

  for (const effect of claimed) {
    // Shutdown stops starting effects; the ones already claimed lapse back to pending.
    if (options.signal?.aborted) break;
    try {
      await run(effect);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      const permanent = error instanceof PermanentEffectError;
      const outcome = await failEffect(db, effect, leaseOwner, message, {
        permanent,
        delayMs: effectRetryDelayMs(effect.attempts, options.random?.()),
      });
      result.failed += 1;
      // The error's TYPE only: a failed query's message carries its parameters, which for a
      // notification is the reply's own text. The whole message is in the row's `last_error`.
      const errorType = errorTypeOf(error);
      const { id: effectId, kind, attempts } = effect;
      if (outcome.deadLettered) {
        result.deadLettered += 1;
        // A dead letter is work that will not happen without a person: error level, not a warning.
        log.general.error({ effectId, kind, attempts, errorType }, 'Effect dead-lettered');
      } else {
        log.general.warn({ effectId, kind, attempts, errorType }, 'Effect failed, will retry');
      }
      continue;
    }
    if (await completeEffect(db, effect.id, leaseOwner)) {
      result.processed += 1;
    } else {
      // The lease lapsed while the handler ran and another instance may run it again. The handler is
      // idempotent, so nothing is repaired here; it is only worth knowing it happened.
      result.failed += 1;
      log.general.warn(
        { effectId: effect.id, kind: effect.kind },
        'Effect lease lost before completion',
      );
    }
  }
  return result;
}

let timer: ReturnType<typeof setInterval> | undefined;
let stopping: AbortController | undefined;
let inFlight: Promise<void> | undefined;

/** Run a drain now, unless one is already running in this process. */
export function wakeEffectWorker(): void {
  if (!stopping || inFlight) return;
  inFlight = drainEffects(getDb(), { signal: stopping.signal })
    .then(({ processed, failed, deadLettered }) => {
      if (processed > 0 || failed > 0) {
        log.general.info({ processed, failed, deadLettered }, 'Effect outbox batch complete');
      }
    })
    .catch((error: unknown) =>
      log.general.error({ errorType: errorTypeOf(error) }, 'Effect outbox drain failed'),
    )
    .finally(() => {
      inFlight = undefined;
    });
}

export function startEffectWorker(): void {
  if (timer) return;
  stopping = new AbortController();
  timer = setInterval(wakeEffectWorker, POLL_INTERVAL_MS);
  timer.unref?.();
  wakeEffectWorker();
}

export async function stopEffectWorker(): Promise<void> {
  clearInterval(timer);
  timer = undefined;
  stopping?.abort();
  stopping = undefined;
  await inFlight;
}
