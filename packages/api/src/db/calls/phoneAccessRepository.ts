/** Who may call a gemie and what they may hear: policies, trusted numbers, codes, unlocks, caller data. */

import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import type { Executor } from '../index.js';
import {
  calls,
  phoneCallerRecords,
  phoneChallenges,
  phoneMessages,
  phonePolicies,
  phoneTrustedNumbers,
  phoneUnlocks,
} from '../schema/calls.js';
import { agentMemories } from '../schema/agent-memories.js';
import type { PhonePolicyLevel, PhoneVisibility } from '../../domain/phone-access.js';

export type PolicyRow = typeof phonePolicies.$inferSelect;
export type TrustedNumberRow = typeof phoneTrustedNumbers.$inferSelect;
export type ChallengeRow = typeof phoneChallenges.$inferSelect;
export type UnlockRow = typeof phoneUnlocks.$inferSelect;
export type CallerRecordRow = typeof phoneCallerRecords.$inferSelect;
export type MessageRow = typeof phoneMessages.$inferSelect;

export const levelOf = (row: PolicyRow | null | undefined): PhonePolicyLevel | null =>
  row
    ? {
        accessMode: row.accessMode,
        trustedNumbersEnabled: row.trustedNumbersEnabled,
        perCallerMemory: row.perCallerMemory,
        recording: row.recording,
      }
    : null;

/* ------------------------------------ policies ------------------------------------ */

export async function findPolicy(
  db: Executor,
  scopeKind: 'gemie' | 'group' | 'owner',
  scopeId: string,
): Promise<PolicyRow | null> {
  const [row] = await db
    .select()
    .from(phonePolicies)
    .where(and(eq(phonePolicies.scopeKind, scopeKind), eq(phonePolicies.scopeId, scopeId)));
  return row ?? null;
}

export interface PolicyPatch {
  readonly accessMode?: 'owner_only' | 'public' | 'mixed' | null;
  readonly trustedNumbersEnabled?: boolean | null;
  readonly trustedAcknowledgedAt?: Date | null;
  readonly trustedNoticeVersion?: string | null;
  readonly perCallerMemory?: boolean | null;
  readonly recording?: 'off' | 'on' | null;
}

export async function upsertPolicy(
  db: Executor,
  key: { scopeKind: 'gemie' | 'group' | 'owner'; scopeId: string; ownerOxyUserId: string },
  patch: PolicyPatch,
): Promise<PolicyRow> {
  const [row] = await db
    .insert(phonePolicies)
    .values({ ...key, ...patch })
    .onConflictDoUpdate({
      target: [phonePolicies.scopeKind, phonePolicies.scopeId],
      set: { ...patch, updatedAt: sql`now()` },
      // Only the owner of a scope may change it.
      setWhere: eq(phonePolicies.ownerOxyUserId, key.ownerOxyUserId),
    })
    .returning();
  if (!row) throw new Error('A phone policy belongs to somebody else');
  return row;
}

/* -------------------------------- trusted numbers -------------------------------- */

/** The numbers an owner trusts for a gemie: the gemie's own and the owner's defaults. */
export async function listTrustedNumbers(
  db: Executor,
  owner: string,
  agentId: string | null,
): Promise<TrustedNumberRow[]> {
  return db
    .select()
    .from(phoneTrustedNumbers)
    .where(
      and(
        eq(phoneTrustedNumbers.ownerOxyUserId, owner),
        isNull(phoneTrustedNumbers.revokedAt),
        agentId === null
          ? isNull(phoneTrustedNumbers.agentId)
          : sql`(${phoneTrustedNumbers.agentId} = ${agentId} or ${phoneTrustedNumbers.agentId} is null)`,
      ),
    )
    .orderBy(asc(phoneTrustedNumbers.createdAt));
}

export async function addTrustedNumber(
  db: Executor,
  input: { owner: string; agentId: string | null; phoneNumber: string },
): Promise<TrustedNumberRow | null> {
  const [row] = await db
    .insert(phoneTrustedNumbers)
    .values({
      ownerOxyUserId: input.owner,
      agentId: input.agentId,
      phoneNumber: input.phoneNumber,
      verifiedAt: new Date(),
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function revokeTrustedNumber(
  db: Executor,
  input: { owner: string; id?: string; phoneNumber?: string; reason: string },
): Promise<number> {
  const rows = await db
    .update(phoneTrustedNumbers)
    .set({ revokedAt: sql`now()`, revokedReason: input.reason })
    .where(
      and(
        eq(phoneTrustedNumbers.ownerOxyUserId, input.owner),
        isNull(phoneTrustedNumbers.revokedAt),
        input.id ? eq(phoneTrustedNumbers.id, input.id) : undefined,
        input.phoneNumber ? eq(phoneTrustedNumbers.phoneNumber, input.phoneNumber) : undefined,
      ),
    )
    .returning({ id: phoneTrustedNumbers.id });
  return rows.length;
}

export async function isTrustedNumber(
  db: Executor,
  owner: string,
  agentId: string,
  phoneNumber: string,
): Promise<boolean> {
  const rows = await listTrustedNumbers(db, owner, agentId);
  return rows.some((row) => row.phoneNumber === phoneNumber);
}

/* ------------------------------------ one-time codes ------------------------------------ */

export async function insertChallenge(
  db: Executor,
  values: typeof phoneChallenges.$inferInsert,
): Promise<ChallengeRow> {
  const [row] = await db.insert(phoneChallenges).values(values).returning();
  if (!row) throw new Error('A challenge was not written');
  return row;
}

export async function countRecentSends(
  db: Executor,
  input: { phoneNumber?: string; owner?: string; sinceMs: number },
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(phoneChallenges)
    .where(
      and(
        input.phoneNumber ? eq(phoneChallenges.phoneNumber, input.phoneNumber) : undefined,
        input.owner ? eq(phoneChallenges.ownerOxyUserId, input.owner) : undefined,
        gt(phoneChallenges.createdAt, sql`now() - (${input.sinceMs} * interval '1 millisecond')`),
      ),
    );
  return row?.n ?? 0;
}

export async function findChallenge(db: Executor, id: string): Promise<ChallengeRow | null> {
  const [row] = await db.select().from(phoneChallenges).where(eq(phoneChallenges.id, id));
  return row ?? null;
}

/** One guess at a code, counted before it is judged so a wrong one cannot be retried for free. */
export async function countAttempt(db: Executor, id: string): Promise<ChallengeRow | null> {
  const [row] = await db
    .update(phoneChallenges)
    .set({ attempts: sql`${phoneChallenges.attempts} + 1` })
    .where(and(eq(phoneChallenges.id, id), isNull(phoneChallenges.consumedAt)))
    .returning();
  return row ?? null;
}

export async function consumeChallenge(db: Executor, id: string): Promise<boolean> {
  const rows = await db
    .update(phoneChallenges)
    .set({ consumedAt: sql`now()` })
    .where(and(eq(phoneChallenges.id, id), isNull(phoneChallenges.consumedAt)))
    .returning({ id: phoneChallenges.id });
  return rows.length > 0;
}

/** The code most recently sent for a call that has not been used. */
export async function latestOpenChallenge(
  db: Executor,
  callId: string,
  phoneNumber: string,
): Promise<ChallengeRow | null> {
  const [row] = await db
    .select()
    .from(phoneChallenges)
    .where(
      and(
        eq(phoneChallenges.callId, callId),
        eq(phoneChallenges.phoneNumber, phoneNumber),
        eq(phoneChallenges.purpose, 'caller_check'),
        isNull(phoneChallenges.consumedAt),
        gt(phoneChallenges.expiresAt, sql`now()`),
      ),
    )
    .orderBy(desc(phoneChallenges.createdAt))
    .limit(1);
  return row ?? null;
}

/** Whether somebody holding this number proved it during this call. */
export async function callerVerifiedOnCall(
  db: Executor,
  callId: string,
  phoneNumber: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: phoneChallenges.id })
    .from(phoneChallenges)
    .where(
      and(
        eq(phoneChallenges.callId, callId),
        eq(phoneChallenges.phoneNumber, phoneNumber),
        eq(phoneChallenges.purpose, 'caller_check'),
        sql`${phoneChallenges.consumedAt} is not null`,
      ),
    )
    .limit(1);
  return row !== undefined;
}

/* ------------------------------------ unlocks ------------------------------------ */

export async function insertUnlock(
  db: Executor,
  values: typeof phoneUnlocks.$inferInsert,
): Promise<UnlockRow | null> {
  const [row] = await db.insert(phoneUnlocks).values(values).onConflictDoNothing().returning();
  return row ?? null;
}

export async function listUnlocks(db: Executor, owner: string, limit = 50): Promise<UnlockRow[]> {
  return db
    .select()
    .from(phoneUnlocks)
    .where(eq(phoneUnlocks.dataControllerOwnerId, owner))
    .orderBy(desc(phoneUnlocks.createdAt))
    .limit(limit);
}

export async function findUnlock(db: Executor, owner: string, id: string) {
  const [row] = await db
    .select()
    .from(phoneUnlocks)
    .where(and(eq(phoneUnlocks.id, id), eq(phoneUnlocks.dataControllerOwnerId, owner)));
  return row ?? null;
}

export async function flagUnlock(db: Executor, id: string): Promise<void> {
  await db.update(phoneUnlocks).set({ flaggedAt: sql`now()` }).where(eq(phoneUnlocks.id, id));
}

/* ------------------------------ caller records, messages ------------------------------ */

export async function insertCallerRecord(
  db: Executor,
  values: typeof phoneCallerRecords.$inferInsert,
): Promise<CallerRecordRow> {
  const [row] = await db.insert(phoneCallerRecords).values(values).returning();
  if (!row) throw new Error('A caller record was not written');
  return row;
}

export async function listCallerRecords(
  db: Executor,
  input: { agentId: string; callerNumber: string; kinds?: readonly CallerRecordRow['kind'][] },
): Promise<CallerRecordRow[]> {
  return db
    .select()
    .from(phoneCallerRecords)
    .where(
      and(
        eq(phoneCallerRecords.agentId, input.agentId),
        eq(phoneCallerRecords.callerNumber, input.callerNumber),
        input.kinds ? inArray(phoneCallerRecords.kind, [...input.kinds]) : undefined,
      ),
    )
    .orderBy(desc(phoneCallerRecords.createdAt))
    .limit(50);
}

export async function insertMessage(
  db: Executor,
  values: typeof phoneMessages.$inferInsert,
): Promise<MessageRow> {
  const [row] = await db.insert(phoneMessages).values(values).returning();
  if (!row) throw new Error('A message was not written');
  return row;
}

export async function listMessages(
  db: Executor,
  owner: string,
  agentId: string | null,
  limit = 50,
): Promise<MessageRow[]> {
  return db
    .select()
    .from(phoneMessages)
    .where(
      and(
        eq(phoneMessages.dataControllerOwnerId, owner),
        agentId ? eq(phoneMessages.agentId, agentId) : undefined,
      ),
    )
    .orderBy(desc(phoneMessages.createdAt))
    .limit(limit);
}

/* ---------------------------------- memory items ---------------------------------- */

export async function setMemoryVisibility(
  db: Executor,
  input: { agentId: string; owner: string; memoryId: string; visibility: PhoneVisibility },
): Promise<boolean> {
  const rows = await db
    .update(agentMemories)
    .set({ phoneVisibility: input.visibility, updatedAt: sql`now()` })
    .where(
      and(
        eq(agentMemories.id, input.memoryId),
        eq(agentMemories.agentId, input.agentId),
        eq(agentMemories.oxyUserId, input.owner),
      ),
    )
    .returning({ id: agentMemories.id });
  return rows.length > 0;
}

/* ----------------------------------- data rights ----------------------------------- */

/** Everything callers left with this owner's gemies. */
export async function exportCallerData(db: Executor, owner: string, agentId?: string) {
  const byAgent = (column: PgColumn) => (agentId ? eq(column, agentId) : undefined);
  const [records, messages, unlocks, inbound] = await Promise.all([
    db
      .select()
      .from(phoneCallerRecords)
      .where(
        and(
          eq(phoneCallerRecords.dataControllerOwnerId, owner),
          byAgent(phoneCallerRecords.agentId),
        ),
      ),
    db
      .select()
      .from(phoneMessages)
      .where(and(eq(phoneMessages.dataControllerOwnerId, owner), byAgent(phoneMessages.agentId))),
    db
      .select()
      .from(phoneUnlocks)
      .where(and(eq(phoneUnlocks.dataControllerOwnerId, owner), byAgent(phoneUnlocks.agentId))),
    db
      .select()
      .from(calls)
      .where(
        and(
          eq(calls.oxyUserId, owner),
          eq(calls.direction, 'inbound'),
          agentId ? eq(calls.agentId, agentId) : undefined,
        ),
      ),
  ]);
  return { callerRecords: records, messages, unlocks, inboundCalls: inbound };
}

/** Delete what callers left with this owner's gemies: records, messages, ended inbound calls and their transcripts. */
export async function deleteCallerData(
  db: Executor,
  owner: string,
  filter: { agentId?: string; callerNumber?: string },
) {
  const records = await db
    .delete(phoneCallerRecords)
    .where(
      and(
        eq(phoneCallerRecords.dataControllerOwnerId, owner),
        filter.agentId ? eq(phoneCallerRecords.agentId, filter.agentId) : undefined,
        filter.callerNumber ? eq(phoneCallerRecords.callerNumber, filter.callerNumber) : undefined,
      ),
    )
    .returning({ id: phoneCallerRecords.id });
  const messages = await db
    .delete(phoneMessages)
    .where(
      and(
        eq(phoneMessages.dataControllerOwnerId, owner),
        filter.agentId ? eq(phoneMessages.agentId, filter.agentId) : undefined,
        filter.callerNumber ? eq(phoneMessages.callerNumber, filter.callerNumber) : undefined,
      ),
    )
    .returning({ id: phoneMessages.id });
  const unlocks = await db
    .delete(phoneUnlocks)
    .where(
      and(
        eq(phoneUnlocks.dataControllerOwnerId, owner),
        filter.agentId ? eq(phoneUnlocks.agentId, filter.agentId) : undefined,
        filter.callerNumber ? eq(phoneUnlocks.callerNumber, filter.callerNumber) : undefined,
      ),
    )
    .returning({ id: phoneUnlocks.id });
  // The transcripts go with their calls (`call_transcript_entries` cascades). Only ended calls.
  const ended = await db
    .delete(calls)
    .where(
      and(
        eq(calls.oxyUserId, owner),
        eq(calls.direction, 'inbound'),
        sql`${calls.status} not in ('ringing', 'active', 'proposed')`,
        filter.agentId ? eq(calls.agentId, filter.agentId) : undefined,
        filter.callerNumber ? eq(calls.fromNumber, filter.callerNumber) : undefined,
      ),
    )
    .returning({ id: calls.id });
  return {
    callerRecords: records.length,
    messages: messages.length,
    unlocks: unlocks.length,
    inboundCalls: ended.length,
  };
}
