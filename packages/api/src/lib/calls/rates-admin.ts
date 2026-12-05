/**
 * The only way to write a price (`call_rates`): a rate is never edited, a change is a new version.
 *
 * Refused, with a reason an operator can read:
 * - a price that does not clear the margin guard (`phone-rates.ts`), so a bad price never exists;
 * - a change to what people already pay that takes effect in under 30 days (`RATE_CHANGE_NOTICE_DAYS`);
 *   the first version of a price, and a change of cost alone, may take effect at once.
 *
 * A change to a retail price that people pay tells them, 30 days ahead (`oxy_service` notification),
 * and they may cancel their line at no cost (`POST /calls/phone/:gemieId/line/cancel`).
 * `bun src/scripts/set-call-rate.ts` is the command-line front of this function.
 */

import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { getDb } from '../../db/index.js';
import { agents } from '../../db/schema/agents.js';
import { callRates, gemieCallNumbers, gemiePhoneLots } from '../../db/schema/calls.js';
import type { CallProviderId, DestinationType } from '../../domain/call.js';
import { RATE_CHANGE_NOTICE_DAYS } from '../../domain/phone-billing.js';
import { log } from '../logger.js';
import { sendNotification } from '../notification-service.js';
import { judgeRate, marginContext, rateAt, type RateRow } from './phone-rates.js';

export class RateWriteRefused extends Error {
  constructor(
    readonly reason: 'margin' | 'notice' | 'no_fx' | 'invalid',
    message: string,
  ) {
    super(message);
    this.name = 'RateWriteRefused';
  }
}

export interface NewRate {
  readonly kind: 'usage' | 'line_fee';
  readonly provider: CallProviderId;
  readonly carrier?: string;
  readonly country: string;
  readonly destinationType: DestinationType | null;
  readonly retailEurMicros: number;
  readonly costPlatformUsdMicros: number;
  readonly costVoiceModelUsdMicros: number;
  readonly costCarrierUsdMicros: number;
  readonly status: 'proposal' | 'active';
  readonly effectiveFrom: Date;
  readonly notes?: string;
}

const DAY_MS = 86_400_000;

export async function writeCallRate(
  input: NewRate,
  options: { readonly now?: Date; readonly announce?: boolean } = {},
): Promise<RateRow> {
  const db = getDb();
  const now = options.now ?? new Date();
  if (!Number.isInteger(input.retailEurMicros) || input.retailEurMicros <= 0)
    throw new RateWriteRefused(
      'invalid',
      'The retail price must be a positive whole number of micro-euros.',
    );
  if ((input.kind === 'line_fee') !== (input.destinationType === null))
    throw new RateWriteRefused(
      'invalid',
      'A line fee has no destination type; a usage rate must have one.',
    );

  const candidate = {
    ...input,
    country: input.country.toUpperCase(),
    id: 'candidate',
    carrier: input.carrier ?? null,
    notes: input.notes ?? null,
    createdAt: now,
  } satisfies RateRow;
  const context = await marginContext(db);
  const verdict = judgeRate(candidate, context);
  if (!verdict)
    throw new RateWriteRefused('no_fx', 'There is no USD to EUR exchange rate in call_fx_rates.');
  if (!verdict.ok)
    throw new RateWriteRefused(
      'margin',
      `Net of VAT the price is EUR ${(verdict.netEurMicros / 1e6).toFixed(4)}, but ${(context.minMargin * 100).toFixed(0)}% over its cost of EUR ${(verdict.costEurMicros / 1e6).toFixed(4)} needs at least EUR ${(verdict.requiredNetEurMicros / 1e6).toFixed(4)}.`,
    );

  const key = {
    kind: input.kind,
    provider: input.provider,
    country: input.country,
    destinationType: input.destinationType,
  } as const;
  const current = await rateAt(db, key, now);
  const priceChanges = current !== null && current.retailEurMicros !== input.retailEurMicros;
  if (
    priceChanges &&
    input.effectiveFrom.getTime() < now.getTime() + RATE_CHANGE_NOTICE_DAYS * DAY_MS
  )
    throw new RateWriteRefused(
      'notice',
      `A change to a price people already pay takes effect in ${RATE_CHANGE_NOTICE_DAYS} days or more; effective_from is too soon.`,
    );

  const [row] = await db
    .insert(callRates)
    .values({
      kind: input.kind,
      provider: input.provider,
      carrier: input.carrier ?? null,
      country: input.country.toUpperCase(),
      destinationType: input.destinationType,
      retailEurMicros: input.retailEurMicros,
      costPlatformUsdMicros: input.costPlatformUsdMicros,
      costVoiceModelUsdMicros: input.costVoiceModelUsdMicros,
      costCarrierUsdMicros: input.costCarrierUsdMicros,
      status: input.status,
      effectiveFrom: input.effectiveFrom,
      notes: input.notes ?? null,
    })
    .returning();
  if (!row) throw new Error('A rate was not written');
  if (priceChanges && options.announce !== false)
    await announceRateChange(row, current).catch((err: unknown) =>
      log.credits.error({ err, rateId: row.id }, 'A price change could not be announced'),
    );
  return row;
}

/** Tell everybody who pays this price, in good time: owners with credit in a gemie, or a line, in the country. */
export async function announceRateChange(next: RateRow, previous: RateRow): Promise<number> {
  const db = getDb();
  const owners = new Set<string>();
  const lots = await db
    .selectDistinct({ owner: gemiePhoneLots.ownerOxyUserId })
    .from(gemiePhoneLots)
    .where(sql`${gemiePhoneLots.remaining} > 0`);
  for (const { owner } of lots) owners.add(owner);
  const lines = await db
    .selectDistinct({ owner: agents.ownerOxyAccountId })
    .from(gemieCallNumbers)
    .innerJoin(agents, eq(agents.id, gemieCallNumbers.agentId))
    .where(and(eq(gemieCallNumbers.lineStatus, 'active'), isNotNull(agents.ownerOxyAccountId)));
  for (const { owner } of lines) if (owner) owners.add(owner);
  const when = next.effectiveFrom.toISOString().slice(0, 10);
  const price = (micros: number) => `EUR ${(micros / 1e6).toFixed(2)}`;
  let told = 0;
  for (const owner of owners) {
    await sendNotification({
      userId: owner,
      type: 'oxy_service',
      title: 'Gemie phone: a price is changing',
      body: `From ${when}, ${next.kind === 'line_fee' ? 'the monthly line' : 'usage'} for ${next.country} goes from ${price(previous.retailEurMicros)} to ${price(next.retailEurMicros)}${next.kind === 'line_fee' ? ' a month' : ' a minute'}, VAT included. You can cancel the line at any time at no cost.`,
      data: { event: 'gemie_phone_price_change', rateId: next.id, effectiveFrom: when },
    }).catch((err: unknown) => log.credits.warn({ err }, 'A price-change notice was not sent'));
    told++;
  }
  return told;
}
