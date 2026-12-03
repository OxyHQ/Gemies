import { index, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { createdAt, timestamptz } from '@oxy.so/db';
import {
  COMMAND_RECEIPT_KINDS,
  COMMAND_RECEIPT_STATUSES,
  type CommandReceiptResult,
} from '../../domain/command-receipts';
import { checkOneOf } from './columns';

/**
 * What a command did, keyed by who sent it and the id the client gave it (ADR 0049).
 *
 * The primary key is the idempotency guarantee: two requests carrying the same command id for the
 * same authority can never both insert, however they interleave across API instances. `scope` is
 * the authority (`user:<id>` or a turn authority key), never a bare user id from the body.
 * `fingerprint` pins the request the id was first used for, so reusing an id for a different
 * request is refused rather than answered with somebody else's result.
 */
export const commandReceipts = pgTable(
  'command_receipts',
  {
    scope: text().notNull(),
    commandId: text().notNull(),
    kind: text({ enum: COMMAND_RECEIPT_KINDS }).notNull(),
    fingerprint: text().notNull(),
    status: text({ enum: COMMAND_RECEIPT_STATUSES }).notNull(),
    result: jsonb().$type<CommandReceiptResult>().notNull(),
    createdAt: createdAt(),
    expiresAt: timestamptz().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.commandId] }),
    index('command_receipts_expiry_idx').on(t.expiresAt),
    checkOneOf('command_receipts_kind_check', t.kind, COMMAND_RECEIPT_KINDS),
    checkOneOf('command_receipts_status_check', t.status, COMMAND_RECEIPT_STATUSES),
  ],
);
