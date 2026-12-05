/**
 * The statements behind a gemie's calls. Every status change is one conditional update over the
 * statuses that may lead there (`domain/call.ts`), so two devices, two tasks or a timer racing each
 * other settle a call exactly once.
 */

import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
import { isUniqueViolation } from '@oxy.so/db';
import type { ApiDatabase, Executor } from '../index.js';
import {
  callTranscriptEntries,
  calls,
  gemieCallNumbers,
  type StoredCreditReservation,
} from '../schema/calls.js';
import { gemiePhoneHolds } from '../schema/calls.js';
import { voiceCalls } from '../schema/voice.js';
import {
  LIVE_CALL_STATUSES,
  OPEN_CALL_STATUSES,
  PHONE_CHANNELS,
  statusesLeadingTo,
  type CallChannel,
  type CallProviderId,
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
  /** Ringing at once, or a proposal waiting for the person's approval. */
  readonly opens:
    | { readonly status: 'ringing'; readonly ringTimeoutMs: number }
    | {
        readonly status: 'proposed';
        readonly proposalTtlMs: number;
        readonly toNumber: string;
        readonly fromNumber: string;
        readonly language: string;
        /** The telephony provider the call will run on. */
        readonly provider: CallProviderId;
      };
}

/** How many calls were placed since each window began, per person and per gemie. */
export interface CallPlacements {
  readonly personHour: number;
  readonly personDay: number;
  readonly gemieHour: number;
  readonly gemieDay: number;
}

/** One writer at a time per person, so two requests at once cannot both slip under a limit. */
async function lockPersonCalls(tx: Executor, oxyUserId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`gemies:call:${oxyUserId}`}, 0))`,
  );
}

const fromNow = (ms: number) => sql`now() + (${ms} * interval '1 millisecond')`;

/**
 * Insert a call, or `null` when the person already has a live one (the partial unique index).
 * `admit` runs under the person's lock with the counts of what was asked for before.
 */
export async function insertCall(
  db: ApiDatabase,
  call: NewCall,
  admit: (placed: CallPlacements) => void,
): Promise<CallRow | null> {
  const { opens } = call;
  try {
    return await db.transaction(async (tx) => {
      await lockPersonCalls(tx, call.oxyUserId);
      admit(await countCalls(tx, call, calls.createdAt));
      const [row] = await tx
        .insert(calls)
        .values({
          id: call.id,
          agentId: call.agentId,
          agentName: call.agentName,
          oxyUserId: call.oxyUserId,
          channel: call.channel,
          direction: call.direction,
          status: opens.status,
          purpose: call.purpose,
          conversationId: call.conversationId,
          ...(opens.status === 'ringing'
            ? { ringExpiresAt: fromNow(opens.ringTimeoutMs) }
            : {
                proposalExpiresAt: fromNow(opens.proposalTtlMs),
                toNumber: opens.toNumber,
                fromNumber: opens.fromNumber,
                language: opens.language,
                provider: opens.provider,
              }),
        })
        .returning();
      return row ?? null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

/** Calls of one channel the person's gemies placed, by when `at` happened. */
async function countCalls(
  db: Executor,
  call: Pick<NewCall, 'oxyUserId' | 'agentId' | 'channel'>,
  at: typeof calls.createdAt | typeof calls.approvedAt,
): Promise<CallPlacements> {
  const hour = sql`now() - interval '1 hour'`;
  const [row] = await db
    .select({
      personHour: sql<number>`count(*) filter (where ${at} >= ${hour})`.mapWith(Number),
      personDay: count(),
      gemieHour:
        sql<number>`count(*) filter (where ${calls.agentId} = ${call.agentId} and ${at} >= ${hour})`.mapWith(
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
        gte(at, sql`now() - interval '1 day'`),
      ),
    );
  return row ?? { personHour: 0, personDay: 0, gemieHour: 0, gemieDay: 0 };
}

export interface CallApproval {
  readonly id: string;
  readonly oxyUserId: string;
  readonly voice: 'male' | 'female';
  readonly usdPerMinute: number;
  readonly billing: StoredCreditReservation;
  readonly ringTimeoutMs: number;
  /** The hold that pays for it: it must still be held when the call starts ringing. */
  readonly holdId?: string;
}

/**
 * The person approved a proposal: it starts ringing. `'busy'` when they already have a live call,
 * `null` when the proposal is not theirs, not waiting or expired. `admit` runs under the person's
 * lock with the counts of the calls approved before, and those to this number today.
 */
export async function approveCall(
  db: ApiDatabase,
  approval: CallApproval,
  admit: (approved: CallPlacements & { readonly numberDay: number }) => void,
): Promise<CallRow | 'busy' | 'hold_lost' | null> {
  try {
    return await db.transaction(async (tx) => {
      await lockPersonCalls(tx, approval.oxyUserId);
      const proposal = await findCall(tx, approval.oxyUserId, approval.id);
      if (!proposal || proposal.status !== 'proposed') return null;
      if (approval.holdId !== undefined) {
        // A concurrent approval that failed may have given the hold back: no call without money set aside.
        const [hold] = await tx
          .select({ status: gemiePhoneHolds.status })
          .from(gemiePhoneHolds)
          .where(eq(gemiePhoneHolds.id, approval.holdId));
        if (hold?.status !== 'held') return 'hold_lost';
      }
      const [number] = await tx
        .select({ total: count() })
        .from(calls)
        .where(
          and(
            eq(calls.oxyUserId, approval.oxyUserId),
            eq(calls.toNumber, proposal.toNumber ?? ''),
            gte(calls.approvedAt, sql`now() - interval '1 day'`),
          ),
        );
      admit({
        ...(await countCalls(tx, proposal, calls.approvedAt)),
        numberDay: number?.total ?? 0,
      });
      const [row] = await tx
        .update(calls)
        .set({
          status: 'ringing',
          voice: approval.voice,
          usdPerMinute: approval.usdPerMinute,
          billing: approval.billing,
          approvedAt: sql`now()`,
          ringExpiresAt: fromNow(approval.ringTimeoutMs),
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(calls.id, approval.id),
            inArray(calls.status, statusesLeadingTo('ringing')),
            gte(calls.proposalExpiresAt, sql`now()`),
          ),
        )
        .returning();
      return row ?? null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return 'busy';
    throw error;
  }
}

/** What the provider says the call used. Written once, whichever report arrives first. */
export async function setCallUsage(
  db: Executor,
  id: string,
  usage: { readonly billableSeconds: number; readonly providerCostUsd: number | null },
): Promise<void> {
  await db
    .update(calls)
    .set({
      billableSeconds: usage.billableSeconds,
      providerCostUsd: usage.providerCostUsd,
      updatedAt: sql`now()`,
    })
    .where(and(eq(calls.id, id), isNull(calls.billableSeconds)));
}

/** Keep the provider's id of the placed call. */
export async function setProviderCallSid(db: Executor, id: string, sid: string): Promise<void> {
  await db
    .update(calls)
    .set({ providerCallSid: sid, updatedAt: sql`now()` })
    .where(eq(calls.id, id));
}

/** A call by id alone: for the provider's callbacks, which prove themselves another way. */
export async function findCallById(db: Executor, id: string): Promise<CallRow | null> {
  const [row] = await db.select().from(calls).where(eq(calls.id, id)).limit(1);
  return row ?? null;
}

/** The media stream of a ringing phone call arrived: one stream wins. */
export async function claimPhoneCall(db: Executor, id: string): Promise<CallRow | null> {
  const [row] = await db
    .update(calls)
    .set({ status: 'active', answeredAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(calls.id, id),
        inArray(calls.channel, [...PHONE_CHANNELS]),
        eq(calls.status, 'ringing'),
      ),
    )
    .returning();
  return row ?? null;
}

/** Take the one right to settle a call's credit hold. */
export async function claimCallBilling(db: Executor, id: string): Promise<CallRow | null> {
  const [row] = await db
    .update(calls)
    .set({ billedAt: sql`now()` })
    .where(and(eq(calls.id, id), isNull(calls.billedAt), isNotNull(calls.billing)))
    .returning();
  return row ?? null;
}

/** A settlement that did not happen is left to be tried again. */
export async function releaseCallBilling(db: Executor, id: string): Promise<void> {
  await db.update(calls).set({ billedAt: null }).where(eq(calls.id, id));
}

export async function setCallCreditsCharged(
  db: Executor,
  id: string,
  creditsCharged: number,
): Promise<void> {
  await db.update(calls).set({ creditsCharged }).where(eq(calls.id, id));
}

/** Finished phone calls whose credit hold is still open `settleAfterMs` after they ended. */
export async function listUnbilledCalls(db: Executor, settleAfterMs: number): Promise<CallRow[]> {
  return db
    .select()
    .from(calls)
    .where(
      and(
        isNotNull(calls.billing),
        isNull(calls.billedAt),
        notInArray(calls.status, [...OPEN_CALL_STATUSES]),
        lt(calls.endedAt, fromNow(-settleAfterMs)),
      ),
    )
    .limit(50);
}

/** Phone calls the provider should have finished: its callbacks may have been lost. */
export async function listOverduePhoneCalls(
  db: Executor,
  maxDurationMs: number,
  graceMs: number,
): Promise<CallRow[]> {
  return db
    .select()
    .from(calls)
    .where(
      and(
        inArray(calls.channel, [...PHONE_CHANNELS]),
        or(
          and(eq(calls.status, 'ringing'), lt(calls.ringExpiresAt, fromNow(-graceMs))),
          and(
            eq(calls.status, 'active'),
            lt(calls.answeredAt, fromNow(-(maxDurationMs + graceMs))),
          ),
        ),
      ),
    )
    .limit(50);
}

/** Every proposal past its time becomes expired. */
export async function expireProposals(db: Executor): Promise<CallRow[]> {
  return db
    .update(calls)
    .set({ status: 'expired', endReason: 'expired', endedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(calls.status, 'proposed'), lt(calls.proposalExpiresAt, sql`now()`)))
    .returning();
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
  /** Ringing or active. */
  readonly live?: boolean;
  /** Not over: live, or a proposal waiting. */
  readonly open?: boolean;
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
        filter.open ? inArray(calls.status, [...OPEN_CALL_STATUSES]) : undefined,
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

/** Every ringing app call past its ring becomes missed. A phone's ring is the provider's to end. */
export async function expireRingingCalls(db: Executor): Promise<CallRow[]> {
  return db
    .update(calls)
    .set({ status: 'missed', endReason: 'missed', endedAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(calls.channel, 'app'),
        eq(calls.status, 'ringing'),
        lt(calls.ringExpiresAt, sql`now()`),
      ),
    )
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

/**
 * A deleted gemie's calls, and what was said in them, go with it. One still holding credits stays
 * until it is settled: deleting it would strand the hold. The record of a number of its own goes
 * too; releasing the number at the provider is a manual step (docs/calls-api.md).
 */
export async function deleteAgentCalls(db: Executor, agentId: string): Promise<void> {
  await db.delete(gemieCallNumbers).where(eq(gemieCallNumbers.agentId, agentId));
  await db
    .delete(calls)
    .where(and(eq(calls.agentId, agentId), or(isNull(calls.billing), isNotNull(calls.billedAt))));
}

export interface InboundCallInput {
  readonly id: string;
  readonly agentId: string;
  readonly agentName: string | null;
  /** The gemie's owner: whose gemie was called. */
  readonly oxyUserId: string;
  readonly conversationId: string | null;
  readonly calledNumber: string;
  readonly callerNumber: string | null;
  /** `A`, `B`, `C` or `none`, as the carrier vouched for it. */
  readonly callerAttestation: string;
  readonly provider: CallProviderId;
  /** The provider's id for the call: LiveKit's room. One row per it. */
  readonly providerCallId: string;
  readonly language: string;
  readonly ringTimeoutMs: number;
  /** What is held for the call, and the carrier's price per minute it was costed with. */
  readonly billing: StoredCreditReservation;
  readonly usdPerMinute: number;
}

/** Somebody called a gemie's number. `null` when this call already has its row (a replayed event). */
export async function insertInboundCall(
  db: Executor,
  input: InboundCallInput,
): Promise<CallRow | null> {
  try {
    const [row] = await db
      .insert(calls)
      .values({
        id: input.id,
        agentId: input.agentId,
        agentName: input.agentName,
        oxyUserId: input.oxyUserId,
        channel: 'own_number',
        direction: 'inbound',
        status: 'ringing',
        toNumber: input.calledNumber,
        fromNumber: input.callerNumber,
        callerAttestation: input.callerAttestation,
        conversationId: input.conversationId,
        provider: input.provider,
        providerCallSid: input.providerCallId,
        language: input.language,
        ringExpiresAt: fromNow(input.ringTimeoutMs),
        billing: input.billing,
        usdPerMinute: input.usdPerMinute,
      })
      .returning();
    return row ?? null;
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

export interface InboundLoad {
  /** Inbound calls of this gemie that are ringing or active. */
  readonly live: number;
  readonly gemieHour: number;
  readonly callerHour: number;
  readonly callerDay: number;
}

/** What a gemie's number has been asked in the last day, for the abuse limits. */
export async function countInboundCalls(
  db: Executor,
  input: { readonly agentId: string; readonly callerNumber: string | null },
): Promise<InboundLoad> {
  const hour = sql`now() - interval '1 hour'`;
  const caller = input.callerNumber;
  const [row] = await db
    .select({
      live: sql<number>`count(*) filter (where ${calls.status} in ('ringing', 'active') and ${calls.createdAt} >= now() - interval '2 hours')`.mapWith(
        Number,
      ),
      gemieHour: sql<number>`count(*) filter (where ${calls.createdAt} >= ${hour})`.mapWith(Number),
      callerHour:
        caller === null
          ? sql<number>`0`.mapWith(Number)
          : sql<number>`count(*) filter (where ${calls.fromNumber} = ${caller} and ${calls.createdAt} >= ${hour})`.mapWith(
              Number,
            ),
      callerDay:
        caller === null
          ? sql<number>`0`.mapWith(Number)
          : sql<number>`count(*) filter (where ${calls.fromNumber} = ${caller})`.mapWith(Number),
    })
    .from(calls)
    .where(
      and(
        eq(calls.agentId, input.agentId),
        eq(calls.direction, 'inbound'),
        gte(calls.createdAt, sql`now() - interval '1 day'`),
      ),
    );
  return row ?? { live: 0, gemieHour: 0, callerHour: 0, callerDay: 0 };
}

/** The call a provider's id names. */
export async function findCallByProviderId(
  db: Executor,
  provider: CallProviderId,
  providerCallId: string,
): Promise<CallRow | null> {
  const [row] = await db
    .select()
    .from(calls)
    .where(and(eq(calls.provider, provider), eq(calls.providerCallSid, providerCallId)))
    .limit(1);
  return row ?? null;
}
