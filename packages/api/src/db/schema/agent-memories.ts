/** What each gemie remembers about each person, one record per thing (docs/memory-system.md). */
import { check, index, integer, pgTable, real, text } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, generatedId, timestamptz, updatedAt } from '@oxy.so/db';
import {
  AGENT_MEMORY_SENSITIVITIES,
  AGENT_MEMORY_SOURCES,
  AGENT_MEMORY_TYPES,
  type AgentMemorySensitivity,
  type AgentMemorySource,
  type AgentMemoryType,
} from '../../domain/agent-memory';
import { PHONE_VISIBILITIES, type PhoneVisibility } from '../../domain/phone-access';
import { checkOneOf } from './columns';

export const agentMemories = pgTable(
  'agent_memories',
  {
    id: generatedId(),
    /** An `agents` row. No foreign key, like the other agent runtime tables. */
    agentId: text().notNull(),
    /** Whose memory it is: a person, or a shared channel's key (`channelMemoryKey`). */
    oxyUserId: text().notNull(),
    /** Who last wrote it: the gemie's account, or the person's. */
    actorOxyAccountId: text().notNull(),
    type: text({ enum: AGENT_MEMORY_TYPES as unknown as [string, ...string[]] })
      .$type<AgentMemoryType>()
      .notNull(),
    content: text().notNull(),
    importance: integer().notNull().default(2),
    source: text({ enum: AGENT_MEMORY_SOURCES as unknown as [string, ...string[]] })
      .$type<AgentMemorySource>()
      .notNull(),
    confidence: real().notNull().default(1),
    /** Null: not in a special category. */
    sensitivity: text({
      enum: AGENT_MEMORY_SENSITIVITIES as unknown as [string, ...string[]],
    }).$type<AgentMemorySensitivity>(),
    /**
     * What may be said of it on a phone line (docs/calls-api.md, "Who is calling"): `shareable` to
     * anyone, `private` only to a trusted number the carrier vouches for, `never_by_phone` to
     * nobody. Every record is `private` until its owner says otherwise, which is also what every
     * record already kept became.
     */
    phoneVisibility: text({ enum: PHONE_VISIBILITIES as unknown as [string, ...string[]] })
      .$type<PhoneVisibility>()
      .notNull()
      .default('private'),
    /** Until when it is true; null until it is changed. */
    validUntil: timestamptz(),
    followUpAt: timestamptz(),
    /** The follow-up is over: delivered, or given up on. */
    followedUpAt: timestamptz(),
    followUpAttemptedAt: timestamptz(),
    /** The record this one replaced. */
    supersedesId: text(),
    /** Replaced by a newer record: kept for audit, never recalled. */
    supersededAt: timestamptz(),
    /** The person corrected it: a turn that read it before may not replace it. */
    personEditedAt: timestamptz(),
    lastUsedAt: timestamptz(),
    /** The `agent_memory_documents` row it was migrated from, forgotten together with it. */
    sourceDocumentId: text(),
    /** When the expiry sweep may delete it: only a `short_term` record ever is. */
    purgeAt: timestamptz().generatedAlwaysAs(
      sql`case when "type" = 'short_term' then "valid_until" end`,
    ),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('agent_memories_scope_current_idx')
      .on(t.agentId, t.oxyUserId)
      .where(sql`${t.supersededAt} is null`),
    index('agent_memories_follow_up_due_idx')
      .on(t.followUpAt)
      .where(
        sql`${t.followUpAt} is not null and ${t.followedUpAt} is null and ${t.supersededAt} is null`,
      ),
    index('agent_memories_purge_idx').on(t.purgeAt).where(sql`${t.purgeAt} is not null`),
    checkOneOf('agent_memories_type_check', t.type, AGENT_MEMORY_TYPES),
    checkOneOf('agent_memories_source_check', t.source, AGENT_MEMORY_SOURCES),
    checkOneOf('agent_memories_sensitivity_check', t.sensitivity, AGENT_MEMORY_SENSITIVITIES),
    checkOneOf('agent_memories_phone_visibility_check', t.phoneVisibility, PHONE_VISIBILITIES),
    check('agent_memories_importance_check', sql`${t.importance} between 1 and 3`),
    check('agent_memories_confidence_check', sql`${t.confidence} between 0 and 1`),
    check('agent_memories_content_check', sql`length(${t.content}) > 0`),
    check(
      'agent_memories_short_term_expires_check',
      sql`${t.type} <> 'short_term' or ${t.validUntil} is not null`,
    ),
  ],
);

export type AgentMemoryRow = typeof agentMemories.$inferSelect;
