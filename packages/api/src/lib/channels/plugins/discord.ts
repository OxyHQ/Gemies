import crypto from 'crypto';
import type {
  ChannelPlugin,
  OutboundContext,
  OutboundResult,
  ChannelInboundMessage,
} from '../types.js';
import type { Request } from 'express';
import { getErrorMessage } from '../../errors/index.js';
import { integrationsServiceFetch } from '../../integrations-client.js';

interface DiscordMessageResponse {
  id?: string;
}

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
    deliveryMode: 'direct',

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
            ...(ctx.replyToId && {
              message_reference: { message_id: ctx.replyToId },
            }),
          }),
        };
        const res = token
          ? await fetch(`https://discord.com/api/v10/channels/${channelId}/messages`, {
              ...request,
              headers: { 'Content-Type': 'application/json', Authorization: `Bot ${token}` },
            })
          : await integrationsServiceFetch(`/discord/channels/${channelId}/replies`, request);

        if (!res.ok) {
          const body = await res.text();
          return { channel: 'discord', ok: false, error: `Discord API ${res.status}: ${body}` };
        }

        const data = (await res.json()) as DiscordMessageResponse;
        return { channel: 'discord', ok: true, messageId: data.id };
      } catch (err: unknown) {
        return { channel: 'discord', ok: false, error: getErrorMessage(err) };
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
    verifySignature(req: Request): boolean {
      const signature = req.headers['x-signature-ed25519'] as string;
      const timestamp = req.headers['x-signature-timestamp'] as string;
      const publicKey = process.env.DISCORD_PUBLIC_KEY;

      if (!signature || !timestamp || !publicKey) return false;

      try {
        const body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
        const message = Buffer.from(timestamp + body);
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

    parseMessage(body: any): ChannelInboundMessage | null {
      if (body.type !== 0 && body.type !== undefined) return null;

      const data = body.d ?? body;
      if (!data.content && !data.embeds?.length) return null;

      const author = data.author;
      if (!author?.id || typeof data.id !== 'string' || !data.id) return null;
      if (author.bot) return null;

      return {
        messageId: data.id,
        isDirect: data.guild_id === undefined,
        serverId: typeof data.guild_id === 'string' ? data.guild_id : undefined,
        mentionedUserIds: Array.isArray(data.mentions)
          ? data.mentions.flatMap((user: DiscordMessageResponse) =>
              typeof user?.id === 'string' ? [user.id] : [],
            )
          : [],
        platformUserId: author.id,
        chatId: data.channel_id,
        text: data.content || '',
        username: author.username,
        displayName: author.global_name || author.username,
        replyToId: data.id,
        threadId: data.thread?.id,
        attachments: data.attachments?.map((a: any) => ({
          type: a.content_type || 'file',
          url: a.url,
        })),
      };
    },
  },
};
