import { index, integer, jsonb, pgTable, text, uniqueIndex } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz, updatedAt } from '@oxy.so/db';
import { EFFECT_KINDS, EFFECT_STATUSES } from '../../domain/effect-outbox';
import { checkOneOf } from './columns';

/**
 * Side effects waiting to run after the transaction that decided them (ADR 0049). The ROW is the
 * job: a worker claims it with `FOR UPDATE SKIP LOCKED` and a lease, so any number of API instances
 * share the queue and a dead instance's claim lapses back to pending.
 *
 * `dedupeKey` makes the enqueue itself idempotent: the same turn finishing twice writes one effect.
 */
export const effectOutbox = pgTable(
  'effect_outbox',
  {
    id: text().primaryKey(),
    kind: text({ enum: EFFECT_KINDS }).notNull(),
    dedupeKey: text().notNull(),
    payload: jsonb().$type<unknown>().notNull(),
    status: text({ enum: EFFECT_STATUSES }).notNull().default('pending'),
    attempts: integer().notNull().default(0),
    maxAttempts: integer().notNull(),
    availableAt: timestamptz().notNull(),
    leaseOwner: text(),
    leaseUntil: timestamptz(),
    lastError: text(),
    processedAt: timestamptz(),
    expiresAt: timestamptz().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('effect_outbox_dedupe_uidx').on(t.dedupeKey),
    index('effect_outbox_claim_idx').on(t.status, t.availableAt, t.createdAt),
    index('effect_outbox_lease_idx').on(t.status, t.leaseUntil),
    index('effect_outbox_expiry_idx').on(t.expiresAt),
    checkOneOf('effect_outbox_kind_check', t.kind, EFFECT_KINDS),
    checkOneOf('effect_outbox_status_check', t.status, EFFECT_STATUSES),
  ],
);
