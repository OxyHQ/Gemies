/** A gemie's phone as its owner reads it (`domain/gemie-phone.ts`). */

import { and, eq, lte } from 'drizzle-orm';
import { findNumberOfGemie } from '../../db/calls/sipRepository.js';
import { listLedger, readBalance, setSpendCap } from '../../db/calls/phoneWalletRepository.js';
import { getDb } from '../../db/index.js';
import { callRates } from '../../db/schema/calls.js';
import { CallRefusal, DEFAULT_CALL_PROVIDER } from '../../domain/call.js';
import type { GemiePhoneLineStatus, GemiePhoneState } from '../../domain/gemie-phone.js';
import { MICROS } from '../../domain/phone-billing.js';
import { EMERGENCY_NOTICE } from './emergency.js';
import { cancelLine, lineUsable } from './line-fees.js';
import { ownsGemie } from './ownership.js';
import { countryOfNumber } from './phone-numbers.js';
import { planTerms } from './phone-ledger.js';
import { rateAt } from './phone-rates.js';

const eur = (micros: number) => micros / MICROS;

async function owned(ownerOxyUserId: string, gemieId: string): Promise<void> {
  if (!(await ownsGemie(ownerOxyUserId, gemieId)))
    throw new CallRefusal('not_found', 'There is no such gemie.');
}

export async function gemiePhoneState(
  ownerOxyUserId: string,
  gemieId: string,
  now: Date = new Date(),
): Promise<GemiePhoneState> {
  await owned(ownerOxyUserId, gemieId);
  const db = getDb();
  const [number, terms, balance, ledger] = await Promise.all([
    findNumberOfGemie(db, gemieId),
    planTerms(ownerOxyUserId),
    readBalance(db, gemieId, now),
    listLedger(db, gemieId, 25),
  ]);
  const country = number ? countryOfNumber(number.phoneNumber) : null;
  const fee = country
    ? await rateAt(db, {
        kind: 'line_fee',
        provider: number?.provider ?? DEFAULT_CALL_PROVIDER,
        country,
        destinationType: null,
      })
    : null;
  const status: GemiePhoneLineStatus = !number
    ? 'none'
    : number.lineStatus === 'fee_failed'
      ? 'paused'
      : number.lineStatus === 'cancelled' && !lineUsable(number, now)
        ? 'cancelled'
        : number.lineStatus === 'cancelled'
          ? 'cancelled'
          : 'active';
  const included = terms.allowanceSecondsPerPeriod;
  const usedSeconds = Math.min(balance.allowanceSecondsUsed, included);
  const rates = await db
    .select()
    .from(callRates)
    .where(
      and(
        eq(callRates.kind, 'usage'),
        eq(callRates.provider, DEFAULT_CALL_PROVIDER),
        lte(callRates.effectiveFrom, now),
      ),
    );
  // The latest version of each route.
  const latest = new Map<string, (typeof rates)[number]>();
  for (const row of rates.sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime()))
    latest.set(`${row.country}:${row.destinationType}`, row);
  return {
    gemieId,
    line: {
      phoneNumber: number?.phoneNumber ?? null,
      status,
      paidThrough: number?.linePaidThrough?.toISOString() ?? null,
      monthlyFeeEur: fee ? eur(fee.retailEurMicros) : null,
      feeWaivedByPlan: terms.lineFeeWaived,
    },
    credit: { credits: balance.credits, held: balance.held },
    allowance: {
      includedMinutes: Math.floor(included / 60),
      usedMinutes: Math.ceil(usedSeconds / 60),
      remainingMinutes: Math.max(0, Math.floor((included - usedSeconds) / 60)),
      resetsAt: balance.period.end.toISOString(),
    },
    spendCap: { monthlyCapCredits: balance.spendCapCredits, spentCredits: balance.creditsSpent },
    rates: [...latest.values()].map((row) => ({
      country: row.country,
      destinationType: row.destinationType as 'landline' | 'mobile' | 'inbound',
      eurPerMinute: eur(row.retailEurMicros),
    })),
    emergencyCalls: { supported: false, notice: EMERGENCY_NOTICE },
    ledger: ledger.map((entry) => ({
      id: entry.id,
      kind: entry.kind,
      credits: entry.credits,
      description: entry.description,
      at: entry.createdAt.toISOString(),
    })),
  };
}

export async function setGemiePhoneSpendCap(
  ownerOxyUserId: string,
  gemieId: string,
  monthlyCapCredits: number | null,
): Promise<void> {
  await owned(ownerOxyUserId, gemieId);
  await setSpendCap(getDb(), { agentId: gemieId, ownerOxyUserId, capCredits: monthlyCapCredits });
}

/** Cancel the line at no cost: it stops renewing, and the month already paid stays usable. */
export async function cancelGemiePhoneLine(ownerOxyUserId: string, gemieId: string): Promise<void> {
  await owned(ownerOxyUserId, gemieId);
  await cancelLine(gemieId);
}
