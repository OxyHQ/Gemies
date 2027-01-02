/**
 * The transactional effect outbox (ADR 0049).
 *
 * A side effect that must follow a state change (settling a turn's credits, notifying the person)
 * is written as a row in the SAME transaction as that change. A worker runs it after the commit,
 * so a crash between "the turn finished" and "the effect ran" leaves a row to run instead of a
 * lost effect, and a rollback leaves no row at all.
 */

export const EFFECT_KINDS = ['credit.settle', 'notification.send', 'support.email.send'] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

export const EFFECT_STATUSES = ['pending', 'processing', 'done', 'dead_letter'] as const;
export type EffectStatus = (typeof EFFECT_STATUSES)[number];

export const EFFECT_LEASE_MS = 60_000;
export const EFFECT_MAX_ATTEMPTS = 8;
/** A finished row is a log line, not work: keep it long enough to answer "did it run?". */
export const EFFECT_DONE_RETENTION_MS = 24 * 60 * 60 * 1000;
/** An unfinished row must outlive any realistic outage; a dead letter waits for a person. */
export const EFFECT_PENDING_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const EFFECT_DEAD_LETTER_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Delay before the next attempt, after `attempts` attempts have failed: 5 s doubling to a one-hour
 * ceiling, with equal jitter so N instances that failed together do not retry together.
 */
export function effectRetryDelayMs(attempts: number, random: number = Math.random()): number {
  const ceiling = Math.min(60 * 60 * 1000, 5_000 * 2 ** Math.max(0, attempts - 1));
  return Math.round(ceiling * (0.5 + 0.5 * random));
}

/** A handler throws this when running the effect again could never succeed. */
export class PermanentEffectError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentEffectError';
  }
}

export interface CreditSettleEffect {
  userId: string;
  operationId: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    systemPromptTokens?: number;
    reasoningTokens?: number;
  };
  modelId: string;
}

export interface NotificationSendEffect {
  userId: string;
  type: 'chat_response_ready';
  title: string;
  body: string;
  conversationId: string;
}

/** A staff reply to mail out: the row carries ids, never the reply's text. */
export interface SupportEmailSendEffect {
  tenantId: string;
  ticketId: string;
  messageId: string;
}

export interface EffectPayloads {
  'credit.settle': CreditSettleEffect;
  'notification.send': NotificationSendEffect;
  'support.email.send': SupportEmailSendEffect;
}
