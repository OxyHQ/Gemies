/**
 * Idempotent command receipts (ADR 0049).
 *
 * A command is one person's action that must happen at most once however many times the request
 * reaches us: the client reuses the same command id when it retries. The first attempt commits
 * its state change and a receipt in ONE transaction; a duplicate finds the receipt and answers
 * with the original result instead of running again.
 */

export const COMMAND_RECEIPT_STATUSES = ['accepted', 'rejected'] as const;
export type CommandReceiptStatus = (typeof COMMAND_RECEIPT_STATUSES)[number];

/**
 * The commands that record a receipt. A closed list so a `kind` typo cannot split one command
 * across two namespaces, and so the table's CHECK names every writer.
 */
export const COMMAND_RECEIPT_KINDS = ['chat.turn', 'agent.create'] as const;
export type CommandReceiptKind = (typeof COMMAND_RECEIPT_KINDS)[number];

/**
 * How long a retry can still find its receipt. A client retries within seconds to minutes; a day
 * covers a laptop that slept mid-send, and it matches the turn-control retention.
 */
export const COMMAND_RECEIPT_RETENTION_MS = 24 * 60 * 60 * 1000;

export const COMMAND_ID_HEADER = 'idempotency-key';
export const COMMAND_REPLAY_HEADER = 'Idempotency-Replayed';

const COMMAND_ID_PATTERN = /^[A-Za-z0-9_.:-]{8,128}$/;

/** A client command id: opaque, 8 to 128 characters of `[A-Za-z0-9_.:-]` (a UUID fits). */
export function parseCommandId(value: unknown): string | null {
  return typeof value === 'string' && COMMAND_ID_PATTERN.test(value) ? value : null;
}

/** A request carried an `Idempotency-Key` that is not a valid command id. */
export class InvalidCommandIdError extends Error {
  constructor() {
    super('Invalid Idempotency-Key');
    this.name = 'InvalidCommandIdError';
  }
}

/** What a receipt records about the outcome: small, JSON, and never a secret. */
export type CommandReceiptResult = Record<string, unknown>;

export interface CommandReceipt {
  scope: string;
  commandId: string;
  kind: CommandReceiptKind;
  status: CommandReceiptStatus;
  result: CommandReceiptResult;
}
