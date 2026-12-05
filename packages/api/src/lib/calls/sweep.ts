/**
 * The calls nobody else will end:
 *
 * - an app call that rang unanswered becomes `missed`, and an answered one whose voice session
 *   died with its task becomes `failed`;
 * - a phone proposal nobody approved becomes `expired`;
 * - a phone call whose provider callbacks never arrived is read from the provider, and its credit
 *   hold settled.
 *
 * Runs on every task: each transition is one conditional update, so exactly one task gets the row
 * and announces it.
 */

import { listStaleHolds, settleHold } from '../../db/calls/phoneWalletRepository.js';
import { startLineRenewals, stopLineRenewals } from './line-fees.js';
import { isPhoneBilling, planTerms } from './phone-ledger.js';
import {
  findCallById,
  expireProposals,
  expireRingingCalls,
  failOrphanedCalls,
  listOverduePhoneCalls,
  listUnbilledCalls,
  type CallRow,
} from '../../db/calls/callRepository.js';
import { getDb } from '../../db/index.js';
import { CALL_LIMITS } from '../../domain/call.js';
import { log } from '../logger.js';
import { auditCall } from './audit.js';
import { publishCall } from './events.js';
import { settlePhoneCall } from './phone-billing.js';
import { applyProviderReport, endPhoneCall } from './phone-channel.js';
import { sweepInboundRooms } from './providers/livekit/inbound-rooms.js';
import { providerOfCall } from './providers/selection.js';

const INTERVAL_MS = 5_000;
/** A voice session may be resuming or settling: only a session gone this long has orphaned a call. */
const ORPHAN_GRACE_MS = 60_000;
/** How long the provider's own report is waited for before it is asked. */
const CALLBACK_GRACE_MS = 2 * 60_000;

let timer: NodeJS.Timeout | null = null;
let running: Promise<void> | null = null;

/** Ask the provider what became of a call it should have reported. */
async function readBack(call: CallRow): Promise<void> {
  // Never placed: there is nothing to ask about, and nothing to pay.
  if (!call.providerCallSid) {
    await endPhoneCall(call.id, 'failed', 'error', 'system');
    await settlePhoneCall(call.id, 0);
    return;
  }
  const provider = providerOfCall(call);
  // Its credentials are not here: there is nobody to ask, and nothing to log every few seconds.
  if ((await provider.availability()) !== 'available') return;
  const report = await provider.fetchReport(call.providerCallSid, {
    providerUsdPerMinute: call.usdPerMinute,
    answeredAt: call.answeredAt,
    endedAt: call.endedAt,
  });
  if (!report) return;
  if (report.state === 'in_progress') {
    // Past its time limit and still up: take the line down.
    await provider.hangup(call.providerCallSid);
    await endPhoneCall(call.id, 'ended', 'max_duration', 'system');
    return;
  }
  await applyProviderReport(call, report);
  // A call already ended here still has its hold to settle.
  await settlePhoneCall(call.id, report.usage.billableSeconds);
}

async function sweepPhoneCalls(): Promise<void> {
  const db = getDb();
  const behind = [
    ...(await listOverduePhoneCalls(db, CALL_LIMITS.phoneMaxDurationMs, CALLBACK_GRACE_MS)),
    ...(await listUnbilledCalls(db, CALLBACK_GRACE_MS)),
  ];
  for (const call of behind)
    await readBack(call).catch((err: unknown) =>
      log.general.warn({ err, callId: call.id }, 'A phone call could not be read back'),
    );
}

/**
 * A hold nothing is going to settle: its call ended, or never got as far as dialling, and the call's
 * own billing is settled or was never recorded. Held longer than any call can last, it is given back.
 */
async function sweepStaleHolds(): Promise<void> {
  const db = getDb();
  const stale = await listStaleHolds(db, CALL_LIMITS.phoneMaxDurationMs + 2 * CALLBACK_GRACE_MS);
  for (const hold of stale) {
    const call = await findCallById(db, hold.callId);
    // The call's own settlement (`listUnbilledCalls`) owns a hold its row still points at, until it
    // has been claimed for long enough that whoever claimed it must have died.
    if (
      call &&
      isPhoneBilling(call.billing) &&
      call.billedAt === null &&
      call.billing.holdId === hold.id
    )
      continue;
    // A call that was answered is charged for the time it was up, never released for free; one that
    // never was gives its hold back.
    const billing = call && isPhoneBilling(call.billing) ? call.billing : null;
    const seconds =
      call?.answeredAt && billing
        ? Math.min(
            Math.max(
              0,
              ((call.endedAt ?? new Date()).getTime() - call.answeredAt.getTime()) / 1000,
            ),
            CALL_LIMITS.phoneMaxDurationMs / 1000,
          )
        : 0;
    const terms = billing && seconds > 0 ? await planTerms(call!.oxyUserId) : null;
    await settleHold(db, {
      holdId: hold.id,
      seconds,
      rateKey: billing?.rateKey ?? '',
      retailEurMicrosPerMinute: billing?.retailEurMicrosPerMinute ?? 1,
      allowanceSecondsPerPeriod: terms?.allowanceSecondsPerPeriod ?? 0,
      final: seconds > 0 ? 'settled' : 'released',
    }).catch((err: unknown) =>
      log.credits.error({ err, holdId: hold.id }, 'A stale phone hold could not be released'),
    );
  }
}

export async function sweepCalls(): Promise<void> {
  const db = getDb();
  const settled = [
    ...(await expireRingingCalls(db)),
    ...(await failOrphanedCalls(db, ORPHAN_GRACE_MS)),
  ];
  await Promise.all(settled.map(publishCall));
  for (const expired of await expireProposals(db)) {
    await auditCall(expired, 'system', 'call.expired');
    await publishCall(expired);
  }
  await sweepPhoneCalls();
  await sweepStaleHolds().catch((err: unknown) =>
    log.credits.warn({ err }, 'Stale phone holds could not be swept'),
  );
  await sweepInboundRooms().catch((err: unknown) =>
    log.general.warn({ err }, 'Inbound LiveKit rooms could not be swept'),
  );
}

export function startCallSweep(): void {
  if (timer) return;
  // The monthly line fees are renewed on the same lifecycle (`line-fees.ts`).
  startLineRenewals();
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
  stopLineRenewals();
  if (timer) clearInterval(timer);
  timer = null;
  await running;
}
