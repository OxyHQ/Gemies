import crypto from 'node:crypto';
import type {
  ChannelPlugin,
  OutboundContext,
  OutboundResult,
  ChannelInboundMessage,
} from '../types.js';
import { z } from 'zod';
import { integrationsServiceFetch } from '../../integrations-client.js';
import { providerRetryAfter } from '../outbound.js';

interface DiscordMessageResponse {
  id?: string;
}

const inboundMessage = z.object({
  id: z.string().min(1),
  channel_id: z.string().min(1),
  guild_id: z.string().optional(),
  author: z.object({
    id: z.string().min(1),
    bot: z.boolean().optional(),
    username: z.string().optional(),
    global_name: z.string().nullish(),
  }),
  content: z.string().optional(),
  embeds: z.array(z.unknown()).optional(),
  mentions: z.array(z.object({ id: z.string() })).optional(),
  thread: z.object({ id: z.string() }).optional(),
  attachments: z
    .array(z.object({ content_type: z.string().nullish(), url: z.string() }))
    .optional(),
});
const inboundEnvelope = z.object({ type: z.number().optional(), d: z.unknown().optional() });

export const discordPlugin: ChannelPlugin = {
  id: 'discord',

  meta: {
    id: 'discord',
    name: 'Discord',
    icon: 'discord',
    color: '#5865F2',
    textChunkLimit: 2000,
    supportsMedia: true,
    supportsThreads: true,
    supportsReactions: true,
  },

  config: {
    isConfigured: () => Boolean(process.env.DISCORD_BOT_TOKEN || process.env.INTEGRATIONS_URL),
    getEnvPrefix: () => 'DISCORD',
  },

  outbound: {
    async sendText(ctx: OutboundContext): Promise<OutboundResult> {
      if (!/^\d{17,20}$/.test(ctx.to)) {
        return { channel: 'discord', ok: false, error: 'Invalid Discord channel ID' };
      }
      const channelId = encodeURIComponent(ctx.to);
      const token = process.env.DISCORD_BOT_TOKEN;
      try {
        const request: RequestInit = {
          method: 'POST',
          redirect: 'error',
          signal: ctx.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: ctx.text,
            allowed_mentions: { parse: [], replied_user: false },
            ...(ctx.delivery && { nonce: ctx.delivery.id, enforce_nonce: true }),
            ...(ctx.replyToId && {
              message_reference: { message_id: ctx.replyToId },
            }),
          }),
        };
        const destination = new URL('https://discord.com');
        destination.pathname = `/api/v10/channels/${channelId}/messages`;
        const res = token
          ? await fetch(destination, {
              ...request,
              headers: { 'Content-Type': 'application/json', Authorization: `Bot ${token}` },
            })
          : await integrationsServiceFetch(`/discord/channels/${channelId}/replies`, request);

        if (!res.ok) {
          return {
            channel: 'discord',
            ok: false,
            error: `Discord rejected the reply (HTTP ${res.status}).`,
            uncertain: res.status >= 500,
            retryAfterMs: providerRetryAfter(res),
          };
        }

        const data = (await res.json()) as DiscordMessageResponse;
        return { channel: 'discord', ok: true, messageId: data.id };
      } catch {
        return {
          channel: 'discord',
          ok: false,
          uncertain: true,
          error: 'Discord did not acknowledge the reply.',
        };
      }
    },
  },

  normalize: {
    normalizeTarget(raw: string): string | undefined {
      const trimmed = raw.trim();
      if (/^\d{17,20}$/.test(trimmed)) return trimmed;
      const mentionMatch = trimmed.match(/^<[@#]!?(\d{17,20})>$/);
      if (mentionMatch) return mentionMatch[1];
      const channelMatch = trimmed.match(/^channel:(\d{17,20})$/);
      if (channelMatch) return channelMatch[1];
      return undefined;
    },

    looksLikeTarget(raw: string): boolean {
      const trimmed = raw.trim();
      return (
        /^\d{17,20}$/.test(trimmed) ||
        /^<[@#]!?\d{17,20}>$/.test(trimmed) ||
        /^channel:\d{17,20}$/.test(trimmed)
      );
    },
  },

  webhook: {
    verifySignature(req): boolean {
      const signature = req.headers['x-signature-ed25519'] as string;
      const timestamp = req.headers['x-signature-timestamp'] as string;
      const publicKey = process.env.DISCORD_PUBLIC_KEY;

      if (!signature || !timestamp || !publicKey) return false;

      try {
        const body =
          req.rawBody ??
          Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
        const message = Buffer.concat([Buffer.from(timestamp), body]);
        const sig = Buffer.from(signature, 'hex');
        const key = Buffer.from(publicKey, 'hex');
        return crypto.verify(
          undefined,
          message,
          {
            key: crypto.createPublicKey({
              key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key]),
              format: 'der',
              type: 'spki',
            }),
          },
          sig,
        );
      } catch {
        return false;
      }
    },

    parseMessages(body: unknown): ChannelInboundMessage[] {
      const envelope = inboundEnvelope.safeParse(body);
      if (!envelope.success || (envelope.data.type !== 0 && envelope.data.type !== undefined))
        return [];
      const message = inboundMessage.safeParse(envelope.data.d ?? body);
      if (!message.success) return [];
      const data = message.data;
      if ((!data.content && !data.embeds?.length) || data.author.bot) return [];
      return [
        {
          messageId: data.id,
          isDirect: data.guild_id === undefined,
          serverId: data.guild_id,
          mentionedUserIds: data.mentions?.map(({ id }) => id),
          platformUserId: data.author.id,
          chatId: data.channel_id,
          text: data.content ?? '',
          username: data.author.username,
          displayName: data.author.global_name ?? data.author.username,
          replyToId: data.id,
          threadId: data.thread?.id,
          attachments: data.attachments?.map((attachment) => ({
            type: attachment.content_type ?? 'file',
            url: attachment.url,
          })),
        },
      ];
    },
  },
};
