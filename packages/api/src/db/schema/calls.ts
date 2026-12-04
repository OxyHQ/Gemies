/**
 * The calls gemies place and receive (docs/calls-api.md): one row per call, and what was said in it.
 *
 * `voice_calls` is a different thing: the person's live voice SESSION. A gemie's call that is
 * answered in the app runs on one, named by `voice_call_id`.
 */

import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { createdAt, inList, timestamptz, updatedAt } from '@oxy.so/db';
import {
  CALL_CHANNELS,
  CALL_DIRECTIONS,
  CALL_END_REASONS,
  CALL_SPEAKERS,
  CALL_STATUSES,
  LIVE_CALL_STATUSES,
  type CallChannel,
  type CallDirection,
  type CallEndReason,
  type CallSpeaker,
  type CallStatus,
} from '../../domain/call';
import { checkOneOf } from './columns';

export const calls = pgTable(
  'calls',
  {
    id: text().primaryKey(),
    /** An `agents` row. No foreign key, like the other agent runtime tables. */
    agentId: text().notNull(),
    /** The gemie's name when the call was placed. */
    agentName: text(),
    /** The person the gemie calls for, and on `app` the person it calls. */
    oxyUserId: text().notNull(),
    channel: text({ enum: CALL_CHANNELS as unknown as [string, ...string[]] })
      .$type<CallChannel>()
      .notNull(),
    direction: text({ enum: CALL_DIRECTIONS as unknown as [string, ...string[]] })
      .$type<CallDirection>()
      .notNull(),
    status: text({ enum: CALL_STATUSES as unknown as [string, ...string[]] })
      .$type<CallStatus>()
      .notNull(),
    endReason: text({
      enum: CALL_END_REASONS as unknown as [string, ...string[]],
    }).$type<CallEndReason>(),
    /** E.164 numbers on the phone channels; null on `app`. */
    toNumber: text(),
    fromNumber: text(),
    purpose: text(),
    /** A client-visible conversation id (`conversations.conversation_id`). */
    conversationId: text(),
    /** The `voice_calls` row of the session that answered it. */
    voiceCallId: text(),
    ringExpiresAt: timestamptz(),
    answeredAt: timestamptz(),
    endedAt: timestamptz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /** At most one ringing or active call per person. */
    uniqueIndex('calls_one_live_per_user')
      .on(t.oxyUserId)
      .where(sql`${t.status} in (${sql.raw(inList(LIVE_CALL_STATUSES))})`),
    index('calls_oxy_user_created_at_idx').on(t.oxyUserId, t.createdAt),
    index('calls_live_idx')
      .on(t.status, t.ringExpiresAt)
      .where(sql`${t.status} in (${sql.raw(inList(LIVE_CALL_STATUSES))})`),
    checkOneOf('calls_channel_check', t.channel, CALL_CHANNELS),
    checkOneOf('calls_direction_check', t.direction, CALL_DIRECTIONS),
    checkOneOf('calls_status_check', t.status, CALL_STATUSES),
    checkOneOf('calls_end_reason_check', t.endReason, CALL_END_REASONS),
  ],
);

export const callTranscriptEntries = pgTable(
  'call_transcript_entries',
  {
    callId: text().notNull(),
    /** The message the words are stored under, so a retried write adds nothing. */
    id: text().notNull(),
    /** The order they were said in. */
    seq: integer().notNull(),
    speaker: text({ enum: CALL_SPEAKERS as unknown as [string, ...string[]] })
      .$type<CallSpeaker>()
      .notNull(),
    text: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.callId, t.id] }),
    foreignKey({ columns: [t.callId], foreignColumns: [calls.id] }).onDelete('cascade'),
    checkOneOf('call_transcript_entries_speaker_check', t.speaker, CALL_SPEAKERS),
  ],
);
