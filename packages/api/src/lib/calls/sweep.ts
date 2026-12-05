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

import {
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
  await sweepInboundRooms().catch((err: unknown) =>
    log.general.warn({ err }, 'Inbound LiveKit rooms could not be swept'),
  );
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
