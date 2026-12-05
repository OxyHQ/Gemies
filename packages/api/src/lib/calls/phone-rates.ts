/**
 * Prices (`call_rates`) and the rule that decides whether they may be charged: the **margin guard**.
 *
 * A paid call or a line fee is sold only at a price whose retail amount, NET of VAT, is at least
 * its cost in euros times `1 + min_margin` (docs/calls-api.md, "Paying for a gemie's phone"). A
 * missing price, a missing exchange rate or a price that breaks the guard refuses the paid call: it
 * never undercharges. A breach is an `error`-level `calls.margin_breach` event; it never changes a
 * price, which is Nate's and is only ever changed with 30 days' notice (`rates-admin.ts`).
 */

import { and, asc, desc, eq, isNull, lte } from 'drizzle-orm';
import { getDb } from '../../db/index.js';
import type { Executor } from '../../db/index.js';
import { callFxRates, callRates, callSettings, callVatRates } from '../../db/schema/calls.js';
import { CallRefusal, type CallProviderId, type DestinationType } from '../../domain/call.js';
import {
  DEFAULT_MIN_MARGIN,
  checkMargin,
  rateKeyOf,
  type MarginVerdict,
} from '../../domain/phone-billing.js';
import { log } from '../logger.js';

export type RateRow = typeof callRates.$inferSelect;

export interface RateKey {
  readonly kind: 'usage' | 'line_fee';
  readonly provider: CallProviderId;
  readonly country: string;
  /** Null on a line fee. */
  readonly destinationType: DestinationType | null;
}

export async function rateById(db: Executor, id: string): Promise<RateRow | null> {
  const [row] = await db.select().from(callRates).where(eq(callRates.id, id));
  return row ?? null;
}

/** The price of every route in force at `at`, by `rateKeyOf`: what a lot is bought at. */
export async function snapshotRates(
  db: Executor,
  at: Date = new Date(),
): Promise<Record<string, number>> {
  const rows = await db
    .select()
    .from(callRates)
    .where(lte(callRates.effectiveFrom, at))
    .orderBy(asc(callRates.effectiveFrom));
  const snapshot: Record<string, number> = {};
  for (const row of rows)
    snapshot[
      rateKeyOf({
        kind: row.kind,
        provider: row.provider,
        country: row.country,
        destinationType: row.destinationType,
      })
    ] = row.retailEurMicros;
  return snapshot;
}

/** The version of a rate in force at `at`: the latest that has begun. */
export async function rateAt(
  db: Executor,
  key: RateKey,
  at: Date = new Date(),
): Promise<RateRow | null> {
  const [row] = await db
    .select()
    .from(callRates)
    .where(
      and(
        eq(callRates.kind, key.kind),
        eq(callRates.provider, key.provider),
        eq(callRates.country, key.country.toUpperCase()),
        key.destinationType === null
          ? isNull(callRates.destinationType)
          : eq(callRates.destinationType, key.destinationType),
        lte(callRates.effectiveFrom, at),
      ),
    )
    .orderBy(desc(callRates.effectiveFrom))
    .limit(1);
  return row ?? null;
}

export interface MarginContext {
  readonly fxUsdToEur: number | null;
  readonly minMargin: number;
  /** VAT of a country, or the highest configured when there is no row: the cautious side. */
  vatOf(country: string): number;
}

export async function marginContext(db: Executor = getDb()): Promise<MarginContext> {
  const [fx] = await db
    .select()
    .from(callFxRates)
    .where(and(eq(callFxRates.base, 'USD'), eq(callFxRates.quote, 'EUR')));
  const [setting] = await db.select().from(callSettings).where(eq(callSettings.key, 'min_margin'));
  const vats = await db.select().from(callVatRates);
  const highest = vats.reduce((top, row) => Math.max(top, row.rate), 0);
  // A setting that is not a plain non-negative number is the default, never 0 (which would switch the guard off).
  const margin = typeof setting?.value === 'number' ? setting.value : Number.NaN;
  return {
    fxUsdToEur: fx && Number.isFinite(fx.rate) && fx.rate > 0 ? fx.rate : null,
    minMargin: Number.isFinite(margin) && margin >= 0 ? margin : DEFAULT_MIN_MARGIN,
    // The buyer's country is not known on a route, so the guard judges every price at the highest
    // VAT configured: the cautious side.
    vatOf: () => highest,
  };
}

/** The guard on one rate row, in the units the row is stored in. `null` when it cannot be judged. */
export function judgeRate(row: RateRow, context: MarginContext): MarginVerdict | null {
  if (context.fxUsdToEur === null) return null;
  return checkMargin({
    retailGrossEurMicros: row.retailEurMicros,
    vatRate: context.vatOf(row.country),
    costUsdMicros: {
      platform: row.costPlatformUsdMicros,
      voiceModel: row.costVoiceModelUsdMicros,
      carrier: row.costCarrierUsdMicros,
    },
    fxUsdToEur: context.fxUsdToEur,
    minMargin: context.minMargin,
  });
}

/** The structured event a breach raises, for the alerting that reads error-level logs. */
export function reportMarginBreach(
  row: Pick<RateRow, 'id' | 'kind' | 'provider' | 'country' | 'destinationType'>,
  verdict: MarginVerdict | null,
  context: { readonly where: string },
): void {
  log.credits.error(
    {
      event: 'calls.margin_breach',
      rateId: row.id,
      kind: row.kind,
      provider: row.provider,
      country: row.country,
      destinationType: row.destinationType,
      netRetailEurMicros: verdict ? Math.round(verdict.netEurMicros) : null,
      costEurMicros: verdict ? Math.round(verdict.costEurMicros) : null,
      requiredNetEurMicros: verdict ? Math.round(verdict.requiredNetEurMicros) : null,
      where: context.where,
    },
    'A phone price does not cover its cost with the required margin; paid calls on it are refused',
  );
}

const unavailable = () =>
  new CallRefusal('rate_not_available', 'Gemie phone cannot price that call right now.');

/**
 * The price a paid call is sold at, or a refusal. Never a price that breaks the guard, and never
 * a guess when there is no price.
 */
export async function sellableRate(
  key: RateKey,
  options: { readonly db?: Executor; readonly at?: Date; readonly where: string },
): Promise<RateRow> {
  const db = options.db ?? getDb();
  const row = await rateAt(db, key, options.at);
  if (!row) throw unavailable();
  const context = await marginContext(db);
  const verdict = judgeRate(row, context);
  if (!verdict) {
    log.credits.error(
      { event: 'calls.fx_missing', rateId: row.id },
      'No exchange rate to judge a phone price',
    );
    throw unavailable();
  }
  if (!verdict.ok) {
    reportMarginBreach(row, verdict, { where: options.where });
    throw unavailable();
  }
  return row;
}
