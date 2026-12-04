/**
 * The statements behind a gemie's calls. Every status change is one conditional update over the
 * statuses that may lead there (`domain/call.ts`), so two devices, two tasks or a timer racing each
 * other settle a call exactly once.
 */

import { and, asc, count, desc, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { isUniqueViolation } from '@oxy.so/db';
import type { ApiDatabase, Executor } from '../index.js';
import { callTranscriptEntries, calls } from '../schema/calls.js';
import { voiceCalls } from '../schema/voice.js';
import {
  LIVE_CALL_STATUSES,
  statusesLeadingTo,
  type CallChannel,
  type CallDirection,
  type CallEndReason,
  type CallSpeaker,
  type CallStatus,
} from '../../domain/call.js';

export type CallRow = typeof calls.$inferSelect;
export type CallTranscriptRow = typeof callTranscriptEntries.$inferSelect;

export interface NewCall {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string | null;
  readonly oxyUserId: string;
  readonly channel: CallChannel;
  readonly direction: CallDirection;
  readonly purpose: string | null;
  readonly conversationId: string | null;
  readonly ringTimeoutMs: number;
}

/** How many calls were placed since each window began, per person and per gemie. */
export interface CallPlacements {
  readonly personHour: number;
  readonly personDay: number;
  readonly gemieHour: number;
  readonly gemieDay: number;
}

/**
 * Insert a ringing call, or `null` when the person already has a live one (the partial unique
 * index). `admit` runs under a per-person lock with the counts of what was placed before, so two
 * calls placed at once cannot both slip under a limit.
 */
export async function insertRingingCall(
  db: ApiDatabase,
  call: NewCall,
  admit: (placed: CallPlacements) => void,
): Promise<CallRow | null> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`gemies:call:${call.oxyUserId}`}, 0))`,
      );
      admit(await countCallPlacements(tx, call));
      const [row] = await tx
        .insert(calls)
        .values({
          id: call.id,
          agentId: call.agentId,
          agentName: call.agentName,
          oxyUserId: call.oxyUserId,
          channel: call.channel,
          direction: call.direction,
          status: 'ringing',
          purpose: call.purpose,
          conversationId: call.conversationId,
          ringExpiresAt: sql`now() + (${call.ringTimeoutMs} * interval '1 millisecond')`,
        })
        .returning();
      return row ?? null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

async function countCallPlacements(
  db: Executor,
  call: Pick<NewCall, 'oxyUserId' | 'agentId' | 'channel'>,
): Promise<CallPlacements> {
  const hour = sql`now() - interval '1 hour'`;
  const [row] = await db
    .select({
      personHour: sql<number>`count(*) filter (where ${calls.createdAt} >= ${hour})`.mapWith(
        Number,
      ),
      personDay: count(),
      gemieHour:
        sql<number>`count(*) filter (where ${calls.agentId} = ${call.agentId} and ${calls.createdAt} >= ${hour})`.mapWith(
          Number,
        ),
      gemieDay: sql<number>`count(*) filter (where ${calls.agentId} = ${call.agentId})`.mapWith(
        Number,
      ),
    })
    .from(calls)
    .where(
      and(
        eq(calls.oxyUserId, call.oxyUserId),
        eq(calls.channel, call.channel),
        eq(calls.direction, 'outbound'),
        gte(calls.createdAt, sql`now() - interval '1 day'`),
      ),
    );
  return row ?? { personHour: 0, personDay: 0, gemieHour: 0, gemieDay: 0 };
}

/** The person's own call. Another person's id answers nothing. */
export async function findCall(
  db: Executor,
  oxyUserId: string,
  id: string,
): Promise<CallRow | null> {
  const [row] = await db
    .select()
    .from(calls)
    .where(and(eq(calls.id, id), eq(calls.oxyUserId, oxyUserId)))
    .limit(1);
  return row ?? null;
}

export interface CallFilter {
  readonly agentId?: string;
  readonly live?: boolean;
  readonly limit?: number;
}

/** The person's calls, newest first. */
export async function listCalls(
  db: Executor,
  oxyUserId: string,
  filter: CallFilter = {},
): Promise<CallRow[]> {
  return db
    .select()
    .from(calls)
    .where(
      and(
        eq(calls.oxyUserId, oxyUserId),
        filter.agentId === undefined ? undefined : eq(calls.agentId, filter.agentId),
        filter.live ? inArray(calls.status, [...LIVE_CALL_STATUSES]) : undefined,
      ),
    )
    .orderBy(desc(calls.createdAt), desc(calls.id))
    .limit(filter.limit ?? 20);
}

/**
 * Answer a ringing call that has not expired. `null` when it is not the person's, not ringing or
 * past its ring.
 */
export async function acceptCall(
  db: Executor,
  input: {
    readonly id: string;
    readonly oxyUserId: string;
    readonly agentId: string;
    readonly conversationId: string;
    readonly voiceCallId: string;
  },
): Promise<CallRow | null> {
  const [row] = await db
    .update(calls)
    .set({
      status: 'active',
      voiceCallId: input.voiceCallId,
      answeredAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(calls.id, input.id),
        eq(calls.oxyUserId, input.oxyUserId),
        eq(calls.agentId, input.agentId),
        eq(calls.conversationId, input.conversationId),
        eq(calls.channel, 'app'),
        inArray(calls.status, statusesLeadingTo('active')),
        gte(calls.ringExpiresAt, sql`now()`),
      ),
    )
    .returning();
  return row ?? null;
}

/**
 * Move a call to a final status. `null` when it was already there or past it, so whoever gets the
 * row is the one that announces it. `from` narrows which statuses may be left.
 */
export async function finishCallRow(
  db: Executor,
  id: string,
  to: Exclude<CallStatus, 'ringing' | 'active'>,
  endReason: CallEndReason,
  from: readonly CallStatus[] = statusesLeadingTo(to),
): Promise<CallRow | null> {
  const [row] = await db
    .update(calls)
    .set({ status: to, endReason, endedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(calls.id, id), inArray(calls.status, [...from])))
    .returning();
  return row ?? null;
}

/** Every ringing call past its ring becomes missed. */
export async function expireRingingCalls(db: Executor): Promise<CallRow[]> {
  return db
    .update(calls)
    .set({ status: 'missed', endReason: 'missed', endedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(calls.status, 'ringing'), lt(calls.ringExpiresAt, sql`now()`)))
    .returning();
}

/**
 * Active calls whose voice session is gone (its task died): the session row ended, or its lease
 * lapsed more than `graceMs` ago. They failed; nobody else will say so.
 */
export async function failOrphanedCalls(db: Executor, graceMs: number): Promise<CallRow[]> {
  const lapsed = sql`now() - (${graceMs} * interval '1 millisecond')`;
  const orphaned = db
    .select({ id: calls.id })
    .from(calls)
    .leftJoin(voiceCalls, eq(voiceCalls.id, calls.voiceCallId))
    .where(
      and(
        eq(calls.status, 'active'),
        eq(calls.channel, 'app'),
        lt(calls.answeredAt, lapsed),
        or(
          isNull(voiceCalls.id),
          lt(voiceCalls.endedAt, lapsed),
          and(eq(voiceCalls.status, 'active'), lt(voiceCalls.leaseExpiresAt, lapsed)),
        ),
      ),
    );
  return db
    .update(calls)
    .set({ status: 'failed', endReason: 'error', endedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(calls.status, 'active'), inArray(calls.id, orphaned)))
    .returning();
}

/** Append what was said. An entry already stored under its id is left as it was. */
export async function appendCallTranscript(
  db: ApiDatabase,
  callId: string,
  entries: ReadonlyArray<{ id: string; speaker: CallSpeaker; text: string }>,
): Promise<void> {
  if (entries.length === 0) return;
  await db.transaction(async (tx) => {
    // One writer at a time per call, so `seq` stays the order things were said in.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`gemies:call-transcript:${callId}`}, 0))`,
    );
    const [last] = await tx
      .select({ seq: sql<number>`coalesce(max(${callTranscriptEntries.seq}), 0)`.mapWith(Number) })
      .from(callTranscriptEntries)
      .where(eq(callTranscriptEntries.callId, callId));
    const from = last?.seq ?? 0;
    await tx
      .insert(callTranscriptEntries)
      .values(entries.map((entry, index) => ({ ...entry, callId, seq: from + index + 1 })))
      .onConflictDoNothing();
  });
}

export async function listCallTranscript(
  db: Executor,
  callId: string,
): Promise<CallTranscriptRow[]> {
  return db
    .select()
    .from(callTranscriptEntries)
    .where(eq(callTranscriptEntries.callId, callId))
    .orderBy(asc(callTranscriptEntries.seq));
}

/** What was said in a conversation's calls goes with the conversation's messages. */
export async function deleteConversationCallTranscripts(
  db: Executor,
  oxyUserId: string,
  conversationId: string,
): Promise<void> {
  const inConversation = db
    .select({ id: calls.id })
    .from(calls)
    .where(and(eq(calls.oxyUserId, oxyUserId), eq(calls.conversationId, conversationId)));
  await db
    .delete(callTranscriptEntries)
    .where(inArray(callTranscriptEntries.callId, inConversation));
}

/** A deleted gemie's calls, and what was said in them, go with it. */
export async function deleteAgentCalls(db: Executor, agentId: string): Promise<void> {
  await db.delete(calls).where(eq(calls.agentId, agentId));
}
