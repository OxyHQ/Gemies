import { getDb, type ApiDatabase } from '../../db/index.js';
import {
  WHATSAPP_UNCERTAIN_MS,
  claimChannelReplies,
  markChannelReplyDispatch,
  recordChannelReplyAccepted,
  recordChannelReplyFailure,
  replyRetryDelay,
  withChannelReplyLease,
  type ChannelReplyWork,
} from '../../db/integrations/channelReplyRepository.js';
import { log } from '../logger.js';
import { channelOutbound } from './outbound.js';
import type { OutboundContext, OutboundResult } from './types.js';

const INTERVAL_MS = 5_000;
const BATCH_SIZE = 5;
const REQUEST_MS = 18_000;

/** A bounded attempt. Provider I/O and its acknowledgement run under the same row lock. */
export async function dispatchChannelReply(
  db: ApiDatabase,
  row: ChannelReplyWork,
  options: { now?: () => Date; signal?: AbortSignal } = {},
): Promise<void> {
  const { now, signal } = options;
  if (signal?.aborted || !row.body || !row.leaseUntil) return;
  // Allow for a frozen JS worker whose timer callback has yet to run on resume.
  const leaseDeadline = row.leaseUntil.getTime();
  const isLive = () => !signal?.aborted && (now?.().getTime() ?? Date.now()) < leaseDeadline;
  if (!isLive()) return;
  const request = AbortSignal.timeout(REQUEST_MS);
  const abortSignal = signal ? AbortSignal.any([signal, request]) : request;
  const adapter = channelOutbound(row.platform);
  const ctx: OutboundContext = {
    to: row.destination,
    text: row.body,
    threadId: row.threadId ?? undefined,
    replyToId: row.replyToId ?? undefined,
    signal: abortSignal,
    delivery: { id: row.id, attempt: row.attempts },
  };
  let recovered: string | null = null;
  let preflightError: string | undefined;
  if (row.uncertainSince && adapter?.findSentReply) {
    try {
      recovered = await adapter.findSentReply(ctx, row.uncertainSince);
    } catch (error: unknown) {
      preflightError =
        error instanceof Error ? error.message : 'Slack could not verify the previous send.';
    }
  }
  if (!isLive()) return;
  if (!recovered && !preflightError && !row.providerMessageId && adapter && row.maySend) {
    if (!(await markChannelReplyDispatch(db, row, now?.()))) return;
  }

  await withChannelReplyLease(
    db,
    row,
    async (tx, current) => {
      if (!isLive()) return;
      if (recovered) {
        await recordChannelReplyAccepted(tx, current, recovered, now?.());
        return;
      }
      if (current.providerMessageId || !row.maySend) {
        const reason = current.providerMessageId
          ? 'WhatsApp accepted this reply but did not confirm delivery within 15 minutes.'
          : (preflightError ??
            current.lastError ??
            'The final delivery attempt could not be confirmed.');
        await recordChannelReplyFailure(tx, current, reason, {
          delayMs: 0,
          uncertainSince: null,
          now: now?.(),
          forceFinal: true,
        });
        return;
      }
      const result: OutboundResult =
        preflightError || !adapter || abortSignal.aborted
          ? {
              channel: row.platform,
              ok: false,
              error: preflightError ?? 'The shared bot could not connect to its provider.',
            }
          : await adapter.sendText(ctx);
      if (!isLive()) return;
      if (result.ok && result.messageId) {
        await recordChannelReplyAccepted(tx, current, result.messageId, now?.());
        return;
      }
      const ambiguous = result.ok || result.uncertain;
      const uncertainSince = ambiguous ? current.uncertainSince : row.uncertainSince;
      const delayMs = Math.max(
        replyRetryDelay(current.attempts),
        result.retryAfterMs ?? 0,
        ambiguous && current.platform === 'whatsapp' ? WHATSAPP_UNCERTAIN_MS : 0,
      );
      await recordChannelReplyFailure(
        tx,
        current,
        result.error ?? 'The provider did not return a message ID.',
        { uncertainSince, delayMs, now: now?.() },
      );
    },
    now?.(),
  );
}

/** Every API instance can drain due work. Postgres arbitrates claims across instances. */
export async function drainChannelReplies(
  db: ApiDatabase,
  options: { now?: () => Date; signal?: AbortSignal } = {},
) {
  if (options.signal?.aborted) return;
  const rows = await claimChannelReplies(db, BATCH_SIZE, options.now?.());
  await Promise.all(
    rows.map((row) =>
      dispatchChannelReply(db, row, options).catch((err: unknown) => {
        log.channels.warn(
          { errorType: err instanceof Error ? err.name : 'unknown', replyId: row.id },
          'Channel reply attempt was interrupted',
        );
      }),
    ),
  );
}

let timer: ReturnType<typeof setInterval> | undefined;
let stopping: AbortController | undefined;
let inFlight: Promise<void> | undefined;

export function wakeChannelReplyDispatcher(): void {
  if (!stopping || inFlight) return;
  inFlight = drainChannelReplies(getDb(), { signal: stopping.signal })
    .catch((err: unknown) => log.channels.error({ err }, 'Channel reply sweep failed'))
    .finally(() => {
      inFlight = undefined;
    });
}

export function startChannelReplyDispatcher(): void {
  if (timer) return;
  stopping = new AbortController();
  timer = setInterval(wakeChannelReplyDispatcher, INTERVAL_MS);
  timer.unref?.();
  wakeChannelReplyDispatcher();
}

export async function stopChannelReplyDispatcher(): Promise<void> {
  clearInterval(timer);
  timer = undefined;
  stopping?.abort();
  stopping = undefined;
  await inFlight;
}
