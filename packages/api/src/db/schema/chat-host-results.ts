import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz } from '@oxy.so/db';
import { HOST_RESULT_STATES, HOST_TOOL_OUTCOMES } from '../../domain/chat-host-results';
import { checkOneOf } from './columns';

/**
 * Short-lived execution results shared across replicas. Awaited host actions use UUID v4 turn IDs.
 * Room tool calls use a server-only namespace and retain their results until the reply commits.
 * The conversation carries visible messages and action receipts.
 */
export const chatHostResults = pgTable(
  'chat_host_results',
  {
    turnId: text().notNull(),
    toolCallId: text().notNull(),
    authorityKey: text().notNull(),
    state: text({ enum: HOST_RESULT_STATES }).notNull(),
    outcome: text({ enum: HOST_TOOL_OUTCOMES }),
    detail: text(),
    result: jsonb().$type<unknown>(),
    createdAt: createdAt(),
    answeredAt: timestamptz(),
    expiresAt: timestamptz().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.turnId, t.toolCallId] }),
    index('chat_host_results_expiry_idx').on(t.expiresAt),
    checkOneOf('chat_host_results_state_check', t.state, HOST_RESULT_STATES),
    checkOneOf('chat_host_results_outcome_check', t.outcome, HOST_TOOL_OUTCOMES),
    check(
      'chat_host_results_answer_check',
      sql`(${t.state} = 'answered') = (${t.outcome} IS NOT NULL AND ${t.answeredAt} IS NOT NULL)`,
    ),
  ],
);
