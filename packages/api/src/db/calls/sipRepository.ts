/** Reading the data the telephony layer routes by: trunks, dispatch rules, countries and numbers. */

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../index.js';
import { callCountries, gemieCallNumbers, sipDispatchRules, sipTrunks } from '../schema/calls.js';

export type SipTrunkRow = typeof sipTrunks.$inferSelect;
export type CallCountryRow = typeof callCountries.$inferSelect;
export type GemieCallNumberRow = typeof gemieCallNumbers.$inferSelect;

/** Enabled trunks that carry this direction, lowest priority first. */
export async function listEnabledTrunks(
  db: Executor,
  direction: 'inbound' | 'outbound',
): Promise<SipTrunkRow[]> {
  return db
    .select()
    .from(sipTrunks)
    .where(and(eq(sipTrunks.enabled, true), inArray(sipTrunks.direction, [direction, 'both'])))
    .orderBy(asc(sipTrunks.priority), asc(sipTrunks.createdAt));
}

/** The room prefixes of the enabled dispatch rules. */
export async function listDispatchPrefixes(db: Executor): Promise<string[]> {
  const rows = await db
    .select({ prefix: sipDispatchRules.roomPrefix })
    .from(sipDispatchRules)
    .where(eq(sipDispatchRules.enabled, true));
  return rows.map((row) => row.prefix);
}

export async function findCallCountry(
  db: Executor,
  country: string,
): Promise<CallCountryRow | null> {
  const [row] = await db
    .select()
    .from(callCountries)
    .where(eq(callCountries.country, country.toUpperCase()))
    .limit(1);
  return row ?? null;
}

export async function findGemieNumber(
  db: Executor,
  phoneNumber: string,
): Promise<GemieCallNumberRow | null> {
  const [row] = await db
    .select()
    .from(gemieCallNumbers)
    .where(eq(gemieCallNumbers.phoneNumber, phoneNumber))
    .limit(1);
  return row ?? null;
}

export async function findNumberOfGemie(
  db: Executor,
  agentId: string,
): Promise<GemieCallNumberRow | null> {
  const [row] = await db
    .select()
    .from(gemieCallNumbers)
    .where(eq(gemieCallNumbers.agentId, agentId))
    .limit(1);
  return row ?? null;
}

/** Whether any trunk (enabled or not) names this LiveKit id: for the admin write path's checks. */
export async function trunkExists(db: Executor, livekitTrunkId: string): Promise<boolean> {
  const [row] = await db
    .select({ one: sql<number>`1` })
    .from(sipTrunks)
    .where(eq(sipTrunks.livekitTrunkId, livekitTrunkId))
    .limit(1);
  return row !== undefined;
}
