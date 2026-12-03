/**
 * A coding CLI's permission questions, and what the person allowed for the rest of a session
 * (ADR 0043 §5).
 *
 * The questions used to live only on the socket between the daemon and the stream that shows them,
 * so nothing could say which answers a question offered, whether it had been answered, or settle
 * it when its turn died. A row per question does: the answer is checked against the options the
 * question stored, and the same answer sent twice is one answer.
 *
 * No foreign keys: agents, conversations and links are created and deleted by flows these rows
 * must not block (`CONVENTIONS.md`, "foreign keys are declared per reference"). A row whose agent
 * is gone is inert and swept (`db/expiryTargets.ts`).
 */
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz } from '@oxy.so/db';
import {
  EXTERNAL_APPROVAL_DECISIONS,
  EXTERNAL_APPROVAL_STATUSES,
  type ExternalApprovalOption,
} from '../../domain/external-agent';
import { checkOneOf } from './columns';

/**
 * One question the CLI asked, keyed by the id the daemon gave it (scoped to the agent: a daemon
 * chooses its own ids). `turn_id` is the stream that carries it, so a turn that ends can close
 * what it left open. `options` holds the agent's own options when it sent some; absent, the
 * built-in answers are offered.
 */
export const externalApprovalRequests = pgTable(
  'external_approval_requests',
  {
    agentId: text().notNull(),
    requestId: text().notNull(),
    ownerOxyUserId: text().notNull(),
    conversationId: text(),
    turnId: text().notNull(),
    tool: text().notNull(),
    summary: text(),
    options: jsonb().$type<ExternalApprovalOption[]>(),
    status: text({ enum: EXTERNAL_APPROVAL_STATUSES }).notNull().default('pending'),
    decision: text({ enum: EXTERNAL_APPROVAL_DECISIONS }),
    optionId: text(),
    feedback: text(),
    createdAt: createdAt(),
    expiresAt: timestamptz().notNull(),
    decidedAt: timestamptz(),
  },
  (t) => [
    primaryKey({ columns: [t.agentId, t.requestId] }),
    index('external_approval_requests_turn_idx').on(t.turnId),
    index('external_approval_requests_created_idx').on(t.createdAt),
    checkOneOf('external_approval_requests_status_check', t.status, EXTERNAL_APPROVAL_STATUSES),
    checkOneOf(
      'external_approval_requests_decision_check',
      t.decision,
      EXTERNAL_APPROVAL_DECISIONS,
    ),
    check(
      'external_approval_requests_decided_check',
      sql`(${t.status} = 'decided') = (${t.decision} IS NOT NULL AND ${t.decidedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * "Always allow this session": one tool on one path or URL the person saw, in one conversation's
 * session with one agent. It ends at
 * `expires_at`, when the person revokes it (the row is deleted), or when the agent's link is revoked; a question it covers is
 * answered without asking, and says so.
 */
export const externalApprovalGrants = pgTable(
  'external_approval_grants',
  {
    id: text().primaryKey(),
    agentId: text().notNull(),
    ownerOxyUserId: text().notNull(),
    conversationId: text().notNull(),
    tool: text().notNull(),
    target: text().notNull(),
    createdAt: createdAt(),
    expiresAt: timestamptz().notNull(),
  },
  (t) => [
    uniqueIndex('external_approval_grants_scope_key').on(
      t.agentId,
      t.conversationId,
      t.tool,
      t.target,
    ),
    index('external_approval_grants_conversation_idx').on(t.conversationId, t.agentId),
    index('external_approval_grants_expiry_idx').on(t.expiresAt),
  ],
);
