import type { ApprovalScope } from '../../domain/action-approval.js';
/** Durable attention and continuations. Events are acknowledged in the same transaction. */
import { check, index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';

export const agentWorkItems = pgTable(
  'agent_work_items',
  {
    id: generatedId(),
    agentId: text().notNull(),
    ownerAccountId: text().notNull(),
    kind: text({ enum: ['heartbeat', 'follow_up'] }).notNull(),
    objective: text().notNull(),
    /** Requested replies are delivered reliably; initiative stays quiet unless worth reporting. */
    deliveryMode: text({ enum: ['initiative', 'requested'] })
      .notNull()
      .default('initiative'),
    deliveredAt: timestamptz(),
    dueAt: timestamptz().notNull(),
    rootId: text().notNull(),
    sourceSessionId: text(),
    approvalScope: jsonb().$type<ApprovalScope>(),
    sourceToolCallId: text(),
    sessionId: text(),
    status: text({ enum: ['pending', 'running', 'completed', 'failed', 'cancelled'] })
      .notNull()
      .default('pending'),
    attempts: integer().notNull().default(0),
    failure: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agent_work_due_idx').on(t.dueAt).where(sql`${t.status} = 'pending'`),
    index('agent_work_agent_status_idx').on(t.agentId, t.status),
    index('agent_work_root_idx').on(t.rootId),
    uniqueIndex('agent_work_session_key').on(t.sessionId),
    uniqueIndex('agent_work_source_call_key').on(t.sourceSessionId, t.sourceToolCallId),
    uniqueIndex('agent_work_heartbeat_key')
      .on(t.agentId)
      .where(sql`${t.kind} = 'heartbeat' and ${t.status} in ('pending', 'running')`),
    check(
      'agent_work_status_check',
      sql`${t.status} in ('pending', 'running', 'completed', 'failed', 'cancelled')`,
    ),
    check('agent_work_kind_check', sql`${t.kind} in ('heartbeat', 'follow_up')`),
    check('agent_work_delivery_mode_check', sql`${t.deliveryMode} in ('initiative', 'requested')`),
    index('agent_work_delivery_idx')
      .on(t.updatedAt)
      .where(
        sql`${t.deliveryMode} = 'requested' and ${t.deliveredAt} is null and ${t.status} in ('completed', 'failed')`,
      ),
  ],
);
