/**
 * Command receipts, on Postgres (ADR 0049).
 *
 * ## One transaction decides, and the primary key arbitrates
 *
 * {@link commitWithReceipt} opens a transaction and INSERTs the receipt FIRST, then runs the
 * command's own writes in that same transaction, then records the outcome on the receipt.
 *
 * Two requests carrying the same command id therefore cannot both run the command, however they
 * interleave and on whichever instance they land. The second INSERT waits on the first's
 * uncommitted index entry (Postgres does that for a unique key, with no explicit lock): if the
 * first commits, the second's `ON CONFLICT DO NOTHING` inserts nothing and it reads the committed
 * receipt; if the first rolls back, the second inserts and runs. A command that throws leaves no
 * receipt, so a retry after a failure runs again instead of being told it already happened.
 *
 * That is also why this is not "check, then run, then write": a check is a second instant, and
 * two retries racing at that seam is the whole problem.
 *
 * ## The clock is the SERVER's
 *
 * `expires_at` is `now()` plus the retention, evaluated by Postgres, for the same reason the lease
 * and outbox repositories do it: several API tasks share this table and their clocks disagree.
 */

import { and, eq, sql } from 'drizzle-orm';
import type { ApiDatabase, Executor } from '../index';
import { commandReceipts } from '../schema/command-receipts';
import {
  COMMAND_RECEIPT_RETENTION_MS,
  type CommandReceipt,
  type CommandReceiptKind,
  type CommandReceiptResult,
  type CommandReceiptStatus,
} from '../../domain/command-receipts';

export interface CommandKey {
  /** The authority sending the command, derived on the server, never taken from the body. */
  scope: string;
  /** The client's id for this action. */
  commandId: string;
  kind: CommandReceiptKind;
  /** A digest of the request the id is first used for. */
  fingerprint: string;
}

/** The same id was already used for a different request: neither run it nor answer it. */
export class CommandKeyReuseError extends Error {
  constructor(public readonly commandId: string) {
    super('command_key_reuse');
    this.name = 'CommandKeyReuseError';
  }
}

export type CommandOutcome<T> =
  | { replayed: false; value: T; receipt: CommandReceipt }
  | { replayed: true; receipt: CommandReceipt };

export interface CommandWork<T> {
  status: CommandReceiptStatus;
  /** What a duplicate is answered with. Small, JSON, and nothing secret. */
  result: CommandReceiptResult;
  /** What this first attempt answers with. Never stored. */
  value: T;
}

type ReceiptRow = typeof commandReceipts.$inferSelect;

function toReceipt(row: ReceiptRow): CommandReceipt {
  return {
    scope: row.scope,
    commandId: row.commandId,
    kind: row.kind,
    status: row.status,
    result: row.result,
  };
}

function matches(key: CommandKey) {
  return and(
    eq(commandReceipts.scope, key.scope),
    eq(commandReceipts.commandId, key.commandId),
    sql`${commandReceipts.expiresAt} > now()`,
  );
}

/** The receipt for a command, or null when none exists (or it has expired but not yet been swept). */
export async function readCommandReceipt(
  db: Executor,
  key: CommandKey,
): Promise<CommandReceipt | null> {
  const [row] = await db.select().from(commandReceipts).where(matches(key));
  if (!row) return null;
  if (row.fingerprint !== key.fingerprint || row.kind !== key.kind) {
    throw new CommandKeyReuseError(key.commandId);
  }
  return toReceipt(row);
}

/**
 * Run `work` at most once for `key`, committing its writes and the receipt together.
 *
 * `work` receives the transaction: every write that is part of the command must go through it, or
 * a rollback would leave it behind. It must not call out to anything that cannot be repeated
 * (a payment, a message): that belongs in the effect outbox, written through the same transaction.
 */
export async function commitWithReceipt<T>(
  db: ApiDatabase,
  key: CommandKey,
  work: (tx: Executor) => Promise<CommandWork<T>>,
): Promise<CommandOutcome<T>> {
  return db.transaction(async (tx) => {
    // An expired receipt that the sweep has not reached yet must not answer a new action.
    await tx
      .delete(commandReceipts)
      .where(
        and(
          eq(commandReceipts.scope, key.scope),
          eq(commandReceipts.commandId, key.commandId),
          sql`${commandReceipts.expiresAt} <= now()`,
        ),
      );
    const claimed = await tx
      .insert(commandReceipts)
      .values({
        scope: key.scope,
        commandId: key.commandId,
        kind: key.kind,
        fingerprint: key.fingerprint,
        // Overwritten below, in this same transaction: no reader can see the placeholder.
        status: 'accepted',
        result: {},
        expiresAt: sql`now() + ${COMMAND_RECEIPT_RETENTION_MS} * interval '1 millisecond'`,
      })
      .onConflictDoNothing()
      .returning({ commandId: commandReceipts.commandId });

    if (claimed.length === 0) {
      const [existing] = await tx
        .select()
        .from(commandReceipts)
        .where(
          and(eq(commandReceipts.scope, key.scope), eq(commandReceipts.commandId, key.commandId)),
        );
      if (!existing) {
        // The row we conflicted with was swept between the two statements; nothing records the
        // command any more, so it is a first attempt again.
        throw new Error('Command receipt vanished during a duplicate check');
      }
      if (existing.fingerprint !== key.fingerprint || existing.kind !== key.kind) {
        throw new CommandKeyReuseError(key.commandId);
      }
      return { replayed: true as const, receipt: toReceipt(existing) };
    }

    const outcome = await work(tx);
    await tx
      .update(commandReceipts)
      .set({ status: outcome.status, result: outcome.result })
      .where(
        and(eq(commandReceipts.scope, key.scope), eq(commandReceipts.commandId, key.commandId)),
      );
    return {
      replayed: false as const,
      value: outcome.value,
      receipt: {
        scope: key.scope,
        commandId: key.commandId,
        kind: key.kind,
        status: outcome.status,
        result: outcome.result,
      },
    };
  });
}
