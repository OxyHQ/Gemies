/**
 * The monthly fee of a gemie's phone line (docs/calls-api.md, "The line"), charged to the owner out
 * of that gemie's phone credit, once a calendar month, by the renewal job below.
 *
 * - The plan may waive it (`gemie-phone-line-fee-waived`).
 * - A line in a country that is not switched on is not charged: nobody can use it.
 * - When the credit does not cover it, the line is **flagged** (`fee_failed`): it neither calls nor
 *   answers until it is paid, and the owner is told. Nothing is ever released at a carrier.
 * - The owner may cancel at any time at no cost: renewal stops, and the month already paid stays
 *   usable to its end.
 * - A price is the oldest lot's, as it was when that lot was bought; a price that breaks the margin
 *   guard is not charged (and raises `calls.margin_breach`).
 */

import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm';
import { findAgentById } from '../../db/agents/agentRepository.js';
import { chargeLineFee } from '../../db/calls/phoneWalletRepository.js';
import { getDb } from '../../db/index.js';
import { gemieCallNumbers } from '../../db/schema/calls.js';
import { DEFAULT_CALL_PROVIDER } from '../../domain/call.js';
import { periodOf } from '../../domain/phone-billing.js';
import { log } from '../logger.js';
import { sendNotification } from '../notification-service.js';
import { countryGate } from './gate.js';
import { countryOfNumber } from './phone-numbers.js';
import { planTerms } from './phone-ledger.js';
import { sellableRate } from './phone-rates.js';

type NumberRow = typeof gemieCallNumbers.$inferSelect;

/** Whether a gemie's line answers and calls now. */
export function lineUsable(
  row: Pick<NumberRow, 'lineStatus' | 'linePaidThrough'>,
  now: Date,
): boolean {
  if (row.lineStatus === 'active') return true;
  // Cancelled: the month already paid for is still theirs.
  return row.lineStatus === 'cancelled' && (row.linePaidThrough?.getTime() ?? 0) > now.getTime();
}

const monthKey = (at: Date) => at.toISOString().slice(0, 7);

/** Renew every line that is due. Safe to run on every task: the charge is keyed by gemie and month. */
export async function renewLines(now: Date = new Date()): Promise<void> {
  const db = getDb();
  const due = await db
    .select()
    .from(gemieCallNumbers)
    .where(
      and(
        eq(gemieCallNumbers.lineStatus, 'active'),
        or(isNull(gemieCallNumbers.linePaidThrough), lte(gemieCallNumbers.linePaidThrough, now)),
      ),
    )
    // The ones tried longest ago first, so a line that cannot be renewed never starves the rest.
    .orderBy(asc(gemieCallNumbers.updatedAt))
    .limit(50);
  for (const line of due)
    await renewLine(line, now)
      .then(async (outcome) => {
        if (outcome === 'skipped')
          await db
            .update(gemieCallNumbers)
            .set({ updatedAt: sql`now()` })
            .where(eq(gemieCallNumbers.agentId, line.agentId));
      })
      .catch((err: unknown) =>
        log.credits.error({ err, agentId: line.agentId }, 'A phone line could not be renewed'),
      );
}

export async function renewLine(
  line: NumberRow,
  now: Date,
): Promise<'paid' | 'waived' | 'flagged' | 'skipped'> {
  const db = getDb();
  const country = countryOfNumber(line.phoneNumber);
  if (!(await countryGate(country)).enabled) return 'skipped';
  const agent = await findAgentById(db, line.agentId);
  if (!agent) return 'skipped';
  const owner = agent.ownerOxyAccountId ?? agent.author;
  const period = periodOf(now);
  const paid = () =>
    db
      .update(gemieCallNumbers)
      .set({ linePaidThrough: period.end })
      .where(eq(gemieCallNumbers.agentId, line.agentId));

  if ((await planTerms(owner)).lineFeeWaived) {
    await paid();
    return 'waived';
  }
  const rate = await sellableRate(
    {
      kind: 'line_fee',
      provider: line.provider ?? DEFAULT_CALL_PROVIDER,
      country: country ?? '',
      destinationType: null,
    },
    { where: 'line fee' },
  ).catch(() => null);
  // No price that may be charged: the line is not charged, and not flagged for it.
  if (!rate) return 'skipped';
  const outcome = await chargeLineFee(db, {
    agentId: line.agentId,
    ownerOxyUserId: owner,
    eurMicros: rate.retailEurMicros,
    dedupKey: `line:${line.agentId}:${monthKey(now)}`,
  });
  if (outcome === 'insufficient') {
    await db
      .update(gemieCallNumbers)
      .set({ lineStatus: 'fee_failed' })
      .where(eq(gemieCallNumbers.agentId, line.agentId));
    await sendNotification({
      userId: owner,
      type: 'oxy_service',
      title: 'Gemie phone line paused',
      body: 'This gemie’s phone credit did not cover the monthly line fee, so its line is paused. Top up its phone credit to bring it back.',
      data: { event: 'gemie_phone_line_fee_failed', gemieId: line.agentId },
    }).catch((err: unknown) => log.credits.warn({ err }, 'A line-fee notice was not sent'));
    return 'flagged';
  }
  await paid();
  return 'paid';
}

/** A line paused for its fee comes back when the credit covers it again. */
export async function reviveFlaggedLine(agentId: string, now: Date = new Date()): Promise<boolean> {
  const db = getDb();
  const [line] = await db
    .select()
    .from(gemieCallNumbers)
    .where(eq(gemieCallNumbers.agentId, agentId));
  if (!line || line.lineStatus !== 'fee_failed') return false;
  await db
    .update(gemieCallNumbers)
    .set({ lineStatus: 'active', linePaidThrough: null })
    .where(eq(gemieCallNumbers.agentId, agentId));
  await renewLine({ ...line, lineStatus: 'active', linePaidThrough: null }, now);
  return true;
}

/** The owner cancels the line, at no cost: it stops renewing, and the month paid stays usable. */
export async function cancelLine(agentId: string): Promise<boolean> {
  const rows = await getDb()
    .update(gemieCallNumbers)
    .set({ lineStatus: 'cancelled' })
    .where(and(eq(gemieCallNumbers.agentId, agentId), eq(gemieCallNumbers.lineStatus, 'active')))
    .returning({ agentId: gemieCallNumbers.agentId });
  return rows.length > 0;
}

let timer: NodeJS.Timeout | null = null;
const RENEWAL_INTERVAL_MS = 10 * 60_000;

export function startLineRenewals(): void {
  if (timer) return;
  timer = setInterval(() => {
    void renewLines().catch((err: unknown) => log.credits.warn({ err }, 'Line renewal failed'));
  }, RENEWAL_INTERVAL_MS);
  timer.unref?.();
}

export function stopLineRenewals(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
