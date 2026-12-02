import type { GatedPart } from '../../lib/agent-features.js';
import { sql } from 'drizzle-orm';
import { createdAt, generatedId, timestamptz } from '@oxy.so/db';
import { check, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import {
  APPROVAL_ORIGINS,
  APPROVAL_STATUSES,
  type ApprovalPreview,
  type ApprovalReplyChannel,
} from '../../domain/action-approval';
import { checkOneOf } from './columns';

export const actionApprovals = pgTable(
  'action_approvals',
  {
    id: generatedId(),
    oxyUserId: text().notNull(),
    conversationId: text().notNull(),
    /** The originating chat request or standalone work occurrence. */
    requestKey: text(),
    ancestorOriginKeys: text().array(),
    intentFingerprint: text(),
    replyChannel: jsonb().$type<ApprovalReplyChannel>(),
    attachments: jsonb().$type<readonly GatedPart[]>(),
    channelReplyClaimedAt: timestamptz(),
    agentId: text().notNull(),
    origin: text({ enum: APPROVAL_ORIGINS }).notNull(),
    originId: text().notNull(),
    /** Agent session for both standalone work and session-backed routine runs. */
    sessionId: text(),
    assistantMessageId: text(),
    toolName: text().notNull(),
    /** The tool's validated JSON input, frozen before its execute function is entered. */
    args: jsonb().$type<Record<string, unknown>>().notNull(),
    preview: jsonb().$type<ApprovalPreview>().notNull(),
    /** The selected connector/account and schema fingerprint must match at dispatch. */
    target: text().notNull(),
    idempotencyKey: text().notNull(),
    status: text({ enum: APPROVAL_STATUSES }).notNull().default('pending'),
    expiresAt: timestamptz().notNull(),
    decidedAt: timestamptz(),
    decidedBy: text(),
    executingAt: timestamptz(),
    finishedAt: timestamptz(),
    result: jsonb().$type<unknown>(),
    error: text(),
    parkedAt: timestamptz(),
    parkedPromptTokens: integer(),
    parkedCompletionTokens: integer(),
    parkedTotalTokens: integer(),
    resumedAt: timestamptz(),
    resumeUntil: timestamptz(),
    /** Chat request details needed to reconstruct live tool authority, never credentials. */
    surfaceApplicationId: text(),
    mcpServerId: text(),
    requestText: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('action_approvals_origin_uidx').on(t.oxyUserId, t.origin, t.originId),
    uniqueIndex('action_approvals_idempotency_uidx').on(t.idempotencyKey),
    index('action_approvals_session_idx').on(t.sessionId),
    index('action_approvals_routine_idx').on(t.origin, t.originId),
    index('action_approvals_request_veto_idx')
      .on(t.oxyUserId, t.requestKey, t.intentFingerprint)
      .where(sql`${t.status} = 'rejected'`),
    index('action_approvals_conversation_idx').on(t.oxyUserId, t.conversationId, t.createdAt),
    index('action_approvals_sweep_idx').on(t.status, t.expiresAt, t.resumedAt),
    checkOneOf('action_approvals_origin_check', t.origin, APPROVAL_ORIGINS),
    checkOneOf('action_approvals_status_check', t.status, APPROVAL_STATUSES),
    check(
      'action_approvals_decision_check',
      sql`
      (${t.status} = 'pending') = (${t.decidedAt} is null)
      and (${t.status} in ('pending', 'expired')) = (${t.decidedBy} is null)
    `,
    ),
    check(
      'action_approvals_finished_check',
      sql`
      (${t.status} in ('executed', 'failed', 'rejected', 'expired')) = (${t.finishedAt} is not null)
    `,
    ),
  ],
);
