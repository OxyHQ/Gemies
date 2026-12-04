/**
 * The numbers people verified as theirs to call from. The unique indexes are what keep a number
 * one person's: verified once, and pending for one person at a time.
 */

import { eq, or, sql } from 'drizzle-orm';
import { isUniqueViolation } from '@oxy.so/db';
import type { Executor } from '../index.js';
import { callCallerIds } from '../schema/calls.js';

export type CallerIdRow = typeof callCallerIds.$inferSelect;

export async function findCallerIdOf(db: Executor, oxyUserId: string): Promise<CallerIdRow | null> {
  const [row] = await db
    .select()
    .from(callCallerIds)
    .where(eq(callCallerIds.oxyUserId, oxyUserId))
    .limit(1);
  return row ?? null;
}

/** Whoever holds this number, verified or pending. */
export async function findCallerIdByNumber(
  db: Executor,
  phoneNumber: string,
): Promise<CallerIdRow | null> {
  const [row] = await db
    .select()
    .from(callCallerIds)
    .where(
      or(eq(callCallerIds.phoneNumber, phoneNumber), eq(callCallerIds.pendingNumber, phoneNumber)),
    )
    .limit(1);
  return row ?? null;
}

export async function findCallerIdByVerification(
  db: Executor,
  verificationId: string,
): Promise<CallerIdRow | null> {
  const [row] = await db
    .select()
    .from(callCallerIds)
    .where(eq(callCallerIds.verificationId, verificationId))
    .limit(1);
  return row ?? null;
}

/** Record that `phoneNumber` waits for its code. `false` when somebody else holds the number. */
export async function startPendingNumber(
  db: Executor,
  input: {
    readonly oxyUserId: string;
    readonly phoneNumber: string;
    readonly verificationId: string;
    readonly ttlMs: number;
  },
): Promise<boolean> {
  const pending = {
    pendingNumber: input.phoneNumber,
    verificationId: input.verificationId,
    pendingExpiresAt: sql`now() + (${input.ttlMs} * interval '1 millisecond')`,
  };
  try {
    await db
      .insert(callCallerIds)
      .values({ oxyUserId: input.oxyUserId, ...pending })
      .onConflictDoUpdate({
        target: callCallerIds.oxyUserId,
        set: { ...pending, updatedAt: sql`now()` },
      });
    return true;
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

const NO_PENDING = { pendingNumber: null, verificationId: null, pendingExpiresAt: null };

export async function clearPendingNumber(db: Executor, oxyUserId: string): Promise<void> {
  await db
    .update(callCallerIds)
    .set({ ...NO_PENDING, updatedAt: sql`now()` })
    .where(eq(callCallerIds.oxyUserId, oxyUserId));
}

/** The pending number was verified: it is the person's number now. */
export async function setVerifiedNumber(
  db: Executor,
  input: {
    readonly oxyUserId: string;
    readonly phoneNumber: string;
    readonly providerSid: string;
  },
): Promise<void> {
  await db
    .update(callCallerIds)
    .set({
      phoneNumber: input.phoneNumber,
      providerSid: input.providerSid,
      verifiedAt: sql`now()`,
      ...NO_PENDING,
      updatedAt: sql`now()`,
    })
    .where(eq(callCallerIds.oxyUserId, input.oxyUserId));
}

export async function deleteCallerIdRow(db: Executor, oxyUserId: string): Promise<void> {
  await db.delete(callCallerIds).where(eq(callCallerIds.oxyUserId, oxyUserId));
}
