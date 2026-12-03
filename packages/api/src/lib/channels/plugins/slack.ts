import crypto from 'node:crypto';
import type {
  ChannelPlugin,
  OutboundContext,
  OutboundResult,
  ChannelInboundMessage,
} from '../types.js';
import { z } from 'zod';
import { providerRetryAfter } from '../outbound.js';

interface SlackPostMessageResponse {
  ok?: boolean;
  error?: string;
  ts?: string;
}

const REPLY_EVENT = 'gemies_channel_reply';
const SLACK_UNCERTAIN_ERRORS = new Set([
  'internal_error',
  'fatal_error',
  'service_unavailable',
  'request_timeout',
]);

function slackError(error?: string) {
  return error && /^[a-z0-9_]{1,80}$/.test(error)
    ? `Slack rejected the reply (${error}).`
    : 'Slack did not acknowledge the reply.';
}

type SlackHistory = {
  ok?: boolean;
  error?: string;
  messages?: Array<{
    ts?: string;
    bot_id?: string;
    metadata?: { event_type?: string; event_payload?: { reply_id?: string } };
  }>;
  response_metadata?: { next_cursor?: string };
  has_more?: boolean;
};

async function readSlackResponse<T>(
  url: string | URL,
  request: RequestInit,
  failure: string,
): Promise<T> {
  const response = await fetch(url, request).catch(() => {
    throw new Error(failure);
  });
  if (!response.ok) throw new Error(`${failure} (HTTP ${response.status})`);
  try {
    return (await response.json()) as T;
  } catch {
    throw new Error(failure);
  }
}

/** Read the whole affected window, including all pages, before treating the marker as absent. */
async function findSentReply(ctx: OutboundContext, since: Date): Promise<string | null> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token || !ctx.delivery) throw new Error('Slack history is unavailable for this reply.');
  const request = {
    signal: ctx.signal,
    redirect: 'error' as const,
    headers: { Authorization: `Bearer ${token}` },
  };
  const author = await readSlackResponse<{ ok?: boolean; bot_id?: string; error?: string }>(
    'https://slack.com/api/auth.test',
    request,
    'Slack could not verify the bot identity.',
  );
  if (!author.ok || !author.bot_id) throw new Error(slackError(author.error));

  const url = new URL(
    ctx.threadId
      ? 'https://slack.com/api/conversations.replies'
      : 'https://slack.com/api/conversations.history',
  );
  url.searchParams.set('channel', ctx.to);
  if (ctx.threadId) url.searchParams.set('ts', ctx.threadId);
  url.searchParams.set('oldest', String(Math.floor(since.getTime() / 1000) - 5));
  url.searchParams.set('include_all_metadata', 'true');
  url.searchParams.set('limit', '15');
  for (;;) {
    const page = await readSlackResponse<SlackHistory>(
      url,
      request,
      'Slack could not verify the previous send.',
    );
    if (!page.ok || !Array.isArray(page.messages)) throw new Error(slackError(page.error));
    const match = page.messages.find(
      (message) =>
        message.ts &&
        message.bot_id === author.bot_id &&
        message.metadata?.event_type === REPLY_EVENT &&
        message.metadata.event_payload?.reply_id === ctx.delivery?.id,
    );
    if (match?.ts) return match.ts;
    const cursor = page.response_metadata?.next_cursor?.trim();
    if (!cursor) {
      if (page.has_more) throw new Error('Slack did not return the full history for this reply.');
      return null;
    }
    if (cursor === url.searchParams.get('cursor'))
      throw new Error('Slack repeated a history page.');
    url.searchParams.set('cursor', cursor);
  }
}

const slackMessage = z.object({
  type: z.literal('event_callback'),
  event: z.object({
    type: z.literal('message'),
    text: z.string().min(1),
    user: z.string().min(1),
    channel: z.string().min(1),
    channel_type: z.string().optional(),
    ts: z.string().min(1),
    thread_ts: z.string().optional(),
    subtype: z.string().optional(),
    bot_id: z.string().optional(),
  }),
});

export const slackPlugin: ChannelPlugin = {
  id: 'slack',

  meta: {
    id: 'slack',
    name: 'Slack',
    icon: 'slack',
    color: '#4A154B',
    textChunkLimit: 4000,
    supportsMedia: true,
    supportsThreads: true,
    supportsReactions: true,
  },

  config: {
    isConfigured: () => !!(process.env.SLACK_BOT_TOKEN && process.env.SLACK_SIGNING_SECRET),
    getEnvPrefix: () => 'SLACK',
  },

  outbound: {
    findSentReply,

    async sendText(ctx: OutboundContext): Promise<OutboundResult> {
      const token = process.env.SLACK_BOT_TOKEN;
      if (!token) {
        return { channel: 'slack', ok: false, error: 'SLACK_BOT_TOKEN not configured' };
      }

      try {
        const payload = {
          channel: ctx.to,
          text: ctx.text,
          ...(ctx.threadId && { thread_ts: ctx.threadId }),
          ...(ctx.delivery && {
            metadata: { event_type: REPLY_EVENT, event_payload: { reply_id: ctx.delivery.id } },
          }),
        };

        const res = await fetch('https://slack.com/api/chat.postMessage', {
          method: 'POST',
          redirect: 'error',
          signal: ctx.signal,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          return {
            channel: 'slack',
            ok: false,
            error: `Slack rejected the reply (HTTP ${res.status}).`,
            uncertain: res.status >= 500,
            retryAfterMs: providerRetryAfter(res),
          };
        }
        const data = (await res.json()) as SlackPostMessageResponse;

        if (!data.ok) {
          return {
            channel: 'slack',
            ok: false,
            error: slackError(data.error),
            uncertain: !data.error || SLACK_UNCERTAIN_ERRORS.has(data.error),
          };
        }

        return { channel: 'slack', ok: true, messageId: data.ts };
      } catch {
        return {
          channel: 'slack',
          ok: false,
          uncertain: true,
          error: 'Slack did not acknowledge the reply.',
        };
      }
    },
  },

  normalize: {
    normalizeTarget(raw: string): string | undefined {
      const trimmed = raw.trim();
      if (/^[CU][A-Z0-9]{8,}$/.test(trimmed)) return trimmed;
      const mentionMatch = trimmed.match(/^<[@#]([CU][A-Z0-9]{8,})(?:\|[^>]*)?>$/);
      if (mentionMatch) return mentionMatch[1];
      return undefined;
    },

    looksLikeTarget(raw: string): boolean {
      const trimmed = raw.trim();
      return (
        /^[CU][A-Z0-9]{8,}$/.test(trimmed) || /^<[@#][CU][A-Z0-9]{8,}(?:\|[^>]*)?>$/.test(trimmed)
      );
    },
  },

  webhook: {
    verifySignature(req): boolean {
      const signingSecret = process.env.SLACK_SIGNING_SECRET;
      if (!signingSecret) return false;

      const timestamp = req.headers['x-slack-request-timestamp'] as string;
      const signature = req.headers['x-slack-signature'] as string;

      if (!timestamp || !signature) return false;

      const fiveMinutesAgo = Math.floor(Date.now() / 1000) - 60 * 5;
      if (parseInt(timestamp, 10) < fiveMinutesAgo) return false;

      try {
        const rawBody =
          req.rawBody?.toString('utf8') ??
          (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
        const sigBasestring = `v0:${timestamp}:${rawBody}`;
        const expected =
          'v0=' + crypto.createHmac('sha256', signingSecret).update(sigBasestring).digest('hex');

        return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
      } catch {
        return false;
      }
    },

    parseMessages(body: unknown): ChannelInboundMessage[] {
      const message = slackMessage.safeParse(body);
      if (!message.success) return [];
      const { event } = message.data;
      if (event.subtype || event.bot_id) return [];
      return [
        {
          messageId: event.ts,
          isDirect: event.channel_type === 'im',
          platformUserId: event.user,
          chatId: event.channel,
          text: event.text,
          threadId: event.thread_ts,
          replyToId: event.thread_ts,
        },
      ];
    },
  },
};
