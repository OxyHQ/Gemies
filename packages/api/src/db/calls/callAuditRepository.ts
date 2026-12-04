/** The append-only record of phone calls and number verifications. Nothing here updates or deletes. */

import { and, asc, count, eq, gte, sql } from 'drizzle-orm';
import type { Executor } from '../index.js';
import { callAuditEvents } from '../schema/calls.js';
import type { CallAuditActor, CallAuditEvent } from '../../domain/call.js';

export interface NewCallAuditEvent {
  readonly oxyUserId: string;
  readonly actor: CallAuditActor;
  readonly event: CallAuditEvent;
  readonly callId?: string | null;
  readonly agentId?: string | null;
  readonly toNumber?: string | null;
  readonly fromNumber?: string | null;
  readonly purpose?: string | null;
  readonly durationSeconds?: number | null;
  readonly priceUsd?: number | null;
  readonly credits?: number | null;
  readonly detail?: string | null;
}

export async function insertCallAuditEvent(db: Executor, event: NewCallAuditEvent): Promise<void> {
  await db.insert(callAuditEvents).values(event);
}

export async function listCallAuditEvents(db: Executor, callId: string) {
  return db
    .select()
    .from(callAuditEvents)
    .where(eq(callAuditEvents.callId, callId))
    .orderBy(asc(callAuditEvents.createdAt), asc(callAuditEvents.id));
}

/** How many verifications were started, by this person and for this number, in the windows. */
export async function countVerificationStarts(
  db: Executor,
  oxyUserId: string,
  phoneNumber: string,
): Promise<{ personHour: number; personDay: number; numberDay: number }> {
  const day = gte(callAuditEvents.createdAt, sql`now() - interval '1 day'`);
  const started = eq(callAuditEvents.event, 'caller_id.started');
  const [person] = await db
    .select({
      day: count(),
      hour: sql<number>`count(*) filter (where ${callAuditEvents.createdAt} >= now() - interval '1 hour')`.mapWith(
        Number,
      ),
    })
    .from(callAuditEvents)
    .where(and(started, day, eq(callAuditEvents.oxyUserId, oxyUserId)));
  const [number] = await db
    .select({ day: count() })
    .from(callAuditEvents)
    .where(and(started, day, eq(callAuditEvents.toNumber, phoneNumber)));
  return {
    personHour: person?.hour ?? 0,
    personDay: person?.day ?? 0,
    numberDay: number?.day ?? 0,
  };
}
