import { generatedId, timestamptz } from '@oxy.so/db';
import { index, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { agents } from './agents';
import { checkOneOf } from './columns';

const PLATFORMS = ['discord', 'slack', 'whatsapp'] as const;
const SCOPES = ['channel', 'server', 'dm'] as const;

export const channelBindings = pgTable(
  'channel_bindings',
  {
    id: generatedId(),
    platform: text({ enum: PLATFORMS }).notNull(),
    scope: text({ enum: SCOPES }).notNull(),
    targetId: text().notNull(),
    agentId: text()
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    ownerOxyUserId: text().notNull(),
  },
  (t) => [
    uniqueIndex('channel_bindings_target_key').on(t.platform, t.scope, t.targetId),
    index('channel_bindings_agent_idx').on(t.agentId),
    checkOneOf('channel_bindings_platform_check', t.platform, PLATFORMS),
    checkOneOf('channel_bindings_scope_check', t.scope, SCOPES),
  ],
);

export const channelBindingCodes = pgTable(
  'channel_binding_codes',
  {
    codeHash: text().primaryKey(),
    agentId: text()
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    ownerOxyUserId: text().notNull(),
    expiresAt: timestamptz().notNull(),
  },
  (t) => [index('channel_binding_codes_expiry_idx').on(t.expiresAt)],
);
