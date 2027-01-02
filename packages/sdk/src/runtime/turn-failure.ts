import type { Translate } from '../lib/copy';

/**
 * A turn that did not get its answer, and what the thread shows for it.
 *
 * ## Why this is a thing at all
 *
 * A hosted-inference failure reaches the client as a typed error, never as
 * an answer: on the open stream, an `{"error": {code, retryable, reference}}`
 * frame and no stop chunk; before the stream opened, an HTTP 503/500 with the
 * same envelope (`packages/api/src/routes/v1/chat-completions.ts`,
 * `failTurn`). Older servers answered a failure BEFORE any output with HTTP
 * 200 and an ordinary content delta — "all models are busy, try again in a few
 * seconds" — flagged only by `alia_meta: { synthetic: true, retryable: true }`
 * on the chunk; that flag is still read, so a stand-in is never rendered.
 * Rendered as prose a stand-in reads as Alia declining; rolled back either
 * vanishes with a toast, and once the toast is gone there is nothing on screen
 * that says what happened or offers to try again.
 *
 * So a failed send keeps the person's turn in the thread and hangs this on it:
 * a persistent error the row is drawn with, and the material a retry needs.
 *
 * ## What the server persists when the reply is synthetic — measured, not assumed
 *
 * Nothing. `saveConversationResult` is called from `lib/chat/provider-loop.ts`
 * only after a stream COMPLETES (`:331`); every other exit returns
 * `{ status: 'exhausted' }` (`:458`) or throws, and both the route's synthetic
 * branch and its outer `catch` write the stand-in chunk without ever reaching
 * the saver. So the user message of a failed turn is not in the database, and
 * a retry can simply re-send it through the same path — no second user row is
 * created because no first one was. (Were a turn ever saved before its tail
 * failed, the retry's message is stored once: `saveConversation` appends a
 * message by its id only when the thread does not hold it.)
 */
export interface FailedTurn {
  /** The person's message the missing answer belonged to. */
  userMessageId: string;
  /**
   * The row the error is drawn UNDER: the user message when nothing came
   * back, or the assistant message when real output arrived before the tail
   * failed — in which case the output is kept and the error sits after it.
   */
  anchorMessageId: string;
  /** Whether trying again is offered. `false` when the server said so. */
  retryable: boolean;
  /** Real output arrived before the failure; the error is a tail, not the answer. */
  partial: boolean;
  /** The server's own words, when it sent any worth repeating. */
  detail?: string;
}

/** What a chunk's `alia_meta` says about itself. */
export interface GemieMeta {
  /** The content is a stand-in the server wrote, not something the model said. */
  synthetic: boolean;
  /** Sending the same turn again is worth a try. Defaults to `true`. */
  retryable: boolean;
  /** Stable product error code; never an upstream/provider message. */
  code?: string;
  /** Safe Alia run identifier support can use to trace the failed turn. */
  reference?: string;
  retryAfter?: number;
}

/**
 * Read `alia_meta` off a parsed stream chunk.
 *
 * Tolerant of every shape a chunk can have — no meta, meta with only one of
 * the flags, a non-object where an object was expected — because this runs
 * on every content delta and a throw here would take the whole stream down.
 */
export function readGemieMeta(chunk: unknown): GemieMeta {
  const meta = (chunk as { alia_meta?: unknown } | null | undefined)?.alia_meta;
  if (meta === null || typeof meta !== 'object') {
    return { synthetic: false, retryable: true };
  }
  const { synthetic, retryable, error } = meta as {
    synthetic?: unknown;
    retryable?: unknown;
    error?: unknown;
  };
  const failure =
    error !== null && typeof error === 'object'
      ? (error as { code?: unknown; reference?: unknown; retryAfter?: unknown })
      : null;
  return {
    synthetic: synthetic === true,
    retryable: retryable !== false,
    ...(typeof failure?.code === 'string' ? { code: failure.code } : {}),
    ...(typeof failure?.reference === 'string' ? { reference: failure.reference } : {}),
    ...(typeof failure?.retryAfter === 'number' ? { retryAfter: failure.retryAfter } : {}),
  };
}

/**
 * The trace id of an error body or frame: `error.traceId` in the OpenAI shape, or beside an
 * `error` that is a string.
 */
export function traceIdOf(body: unknown): string | undefined {
  const outer = body as { error?: unknown; traceId?: unknown } | null | undefined;
  const inner = outer?.error as { traceId?: unknown } | null | undefined;
  const id = inner?.traceId ?? outer?.traceId;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/**
 * The line under a failed turn's card: what failed, and the id support can trace it by.
 *
 * A turn that failed carries a run `reference`, and its line is the stable code and that
 * reference, never the server's prose: the card's own line is the app's, in the reader's
 * language, and this half is language-free. A refusal has no `reference`; its `message` says
 * what to change, so it is kept, followed by the id of the request (`traceId`) when the server
 * sent one. Empty when there is nothing to say.
 */
export function failureDetail(failure: {
  code?: string;
  reference?: string;
  message?: string;
  traceId?: string;
}): string | undefined {
  const lead = failure.reference === undefined && failure.message ? failure.message : failure.code;
  const id = failure.reference ?? failure.traceId;
  const detail = [lead, id ? `Ref ${id}` : undefined]
    .filter((value): value is string => typeof value === 'string' && value !== '')
    .join(' · ');
  return detail === '' ? undefined : detail;
}

/**
 * What a support chat says of a failed turn: in the reader's language, what they can do about it, or
 * the id the team can trace it by. Never the server's own words, which are English, nor its codes.
 */
export function supportFailure(
  failure: {
    status?: number;
    code?: unknown;
    retryable?: unknown;
    reference?: unknown;
    traceId?: string;
  },
  t: Translate,
): { retryable: boolean; detail?: string } {
  const { status, code, reference, traceId } = failure;
  // The same words again would be refused again.
  if (code === 'message_too_long' || status === 413) {
    return { retryable: false, detail: t('chat.support.messageTooLong') };
  }
  const retryable = failure.retryable !== false;
  if (code === 'support_rate_limited' || status === 429) {
    return { retryable, detail: t('chat.support.tooManyMessages') };
  }
  const detail = failureDetail({
    reference: typeof reference === 'string' ? reference : undefined,
    traceId,
  });
  return detail === undefined ? { retryable } : { retryable, detail };
}
