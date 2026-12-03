/**
 * What each write turn of an external agent changed (ADR 0052). The snapshots live as hidden git
 * refs on the person's computer; this is the record the conversation reads diffs from and names a
 * revert by.
 *
 * Keyed by the agent and the id its daemon chose. No foreign keys: agents and conversations are
 * created and deleted by flows these rows must not block. Swept after 30 days, as the refs are
 * (`db/expiryTargets.ts`).
 */
import { boolean, index, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz } from '@oxy.so/db';
import type { ExternalFileChange } from '../../domain/external-agent';

export const externalTurnCheckpoints = pgTable(
  'external_turn_checkpoints',
  {
    agentId: text().notNull(),
    id: text().notNull(),
    ownerOxyUserId: text().notNull(),
    conversationId: text().notNull(),
    changes: jsonb().$type<ExternalFileChange[]>().notNull(),
    files: integer().notNull(),
    shared: boolean().notNull(),
    rewindable: boolean().notNull(),
    createdAt: createdAt(),
    revertedAt: timestamptz(),
  },
  (t) => [
    primaryKey({ columns: [t.agentId, t.id] }),
    index('external_turn_checkpoints_conversation_idx').on(
      t.conversationId,
      t.agentId,
      t.createdAt,
    ),
    index('external_turn_checkpoints_created_idx').on(t.createdAt),
  ],
);
