/** Consent to be called, one number to one gemie (`call_consents`). */

import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Executor } from '../index.js';
import { callConsents, callCountries } from '../schema/calls.js';

export type ConsentRow = typeof callConsents.$inferSelect;

/** Whether calling this country needs the number's own opt-in. No row, or false: it does not. */
export async function countryRequiresConsent(db: Executor, country: string): Promise<boolean> {
  const [row] = await db
    .select({ required: callCountries.requiresOutboundConsent })
    .from(callCountries)
    .where(eq(callCountries.country, country.toUpperCase()));
  return row?.required === true;
}

export async function findActiveConsent(
  db: Executor,
  destinationNumber: string,
  agentId: string,
): Promise<ConsentRow | null> {
  const [row] = await db
    .select()
    .from(callConsents)
    .where(
      and(
        eq(callConsents.destinationNumber, destinationNumber),
        eq(callConsents.agentId, agentId),
        isNull(callConsents.revokedAt),
      ),
    );
  return row ?? null;
}

/** A new opt-in. `null` when this number already has an active one for this gemie (that one stands). */
export async function insertConsent(
  db: Executor,
  values: typeof callConsents.$inferInsert,
): Promise<ConsentRow | null> {
  const [row] = await db.insert(callConsents).values(values).onConflictDoNothing().returning();
  return row ?? null;
}

/**
 * Revoke what a number agreed to, now. With `ownerOxyUserId` every gemie of that owner; with an
 * `agentId` or an `id` just that one. Returns how many rows it revoked.
 */
export async function revokeConsents(
  db: Executor,
  input: {
    readonly destinationNumber?: string;
    readonly ownerOxyUserId?: string;
    readonly agentId?: string;
    readonly id?: string;
    readonly reason: string;
  },
): Promise<number> {
  if (!input.id && !input.destinationNumber) return 0;
  const rows = await db
    .update(callConsents)
    .set({ revokedAt: sql`now()`, revokedReason: input.reason })
    .where(
      and(
        isNull(callConsents.revokedAt),
        input.id ? eq(callConsents.id, input.id) : undefined,
        input.destinationNumber
          ? eq(callConsents.destinationNumber, input.destinationNumber)
          : undefined,
        input.ownerOxyUserId ? eq(callConsents.ownerOxyUserId, input.ownerOxyUserId) : undefined,
        input.agentId ? eq(callConsents.agentId, input.agentId) : undefined,
      ),
    )
    .returning({ id: callConsents.id });
  return rows.length;
}

export async function findConsent(db: Executor, id: string): Promise<ConsentRow | null> {
  const [row] = await db.select().from(callConsents).where(eq(callConsents.id, id));
  return row ?? null;
}

export async function listConsentsOfOwner(
  db: Executor,
  owner: string,
  agentId?: string,
): Promise<ConsentRow[]> {
  return db
    .select()
    .from(callConsents)
    .where(
      and(
        eq(callConsents.ownerOxyUserId, owner),
        agentId ? eq(callConsents.agentId, agentId) : undefined,
      ),
    )
    .orderBy(desc(callConsents.createdAt))
    .limit(200);
}

export async function listConsentsOfNumber(db: Executor, number: string): Promise<ConsentRow[]> {
  return db
    .select()
    .from(callConsents)
    .where(eq(callConsents.destinationNumber, number))
    .orderBy(desc(callConsents.createdAt))
    .limit(200);
}
