import { boolean, index, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';
import { USAGE_LIMIT_SOURCES, USAGE_LIMIT_WAIT_STATES } from '../../domain/usage-limit';
import { checkOneOf } from './columns';

/**
 * A turn waiting out a usage limit (ADR 0051): when it resets and, when it is to be resumed, which
 * stored message awaits its answer. No copy of anything said: the message is the conversation's.
 *
 * One per conversation: a newer turn there supersedes the wait. A resume claims the row with
 * `FOR UPDATE SKIP LOCKED` under a lease and runs at most once.
 */
export const usageLimitWaits = pgTable(
  'usage_limit_waits',
  {
    id: generatedId(),
    oxyUserId: text().notNull(),
    conversationId: text().notNull(),
    agentId: text().notNull(),
    /** The stored message the resume answers; null when this wait is never resumed. */
    userMessageId: text(),
    assistantMessageId: text(),
    source: text({ enum: USAGE_LIMIT_SOURCES }).notNull(),
    resetAt: timestamptz().notNull(),
    autoResume: boolean().notNull(),
    state: text({ enum: USAGE_LIMIT_WAIT_STATES }).notNull().default('waiting'),
    leaseOwner: text(),
    leaseUntil: timestamptz(),
    expiresAt: timestamptz().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('usage_limit_waits_conversation_uidx').on(t.oxyUserId, t.conversationId),
    index('usage_limit_waits_claim_idx').on(t.state, t.autoResume, t.resetAt),
    index('usage_limit_waits_expiry_idx').on(t.expiresAt),
    checkOneOf('usage_limit_waits_source_check', t.source, USAGE_LIMIT_SOURCES),
    checkOneOf('usage_limit_waits_state_check', t.state, USAGE_LIMIT_WAIT_STATES),
  ],
);
