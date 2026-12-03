import type { Request } from 'express';

/** The platforms with a system bot. Telegram is not one: its bots are gemies' (ADR 0037). */
export type ChannelId = 'discord' | 'whatsapp' | 'slack';

interface ChannelMeta {
  id: ChannelId;
  name: string;
  icon: string;
  color: string;
  textChunkLimit: number;
  supportsMedia: boolean;
  supportsThreads: boolean;
  supportsReactions: boolean;
}

export interface ChannelPlugin {
  id: ChannelId;
  meta: ChannelMeta;
  config: ChannelConfigAdapter;
  outbound: ChannelOutboundAdapter;
  security?: ChannelSecurityAdapter;
  normalize: ChannelNormalizeAdapter;
  webhook?: ChannelWebhookAdapter;
}

interface ChannelConfigAdapter {
  isConfigured: () => boolean;
  getEnvPrefix: () => string;
}

export interface ChannelOutboundAdapter {
  sendText: (ctx: OutboundContext) => Promise<OutboundResult>;
  findSentReply?: (ctx: OutboundContext, since: Date) => Promise<string | null>;
  sendMedia?: (ctx: OutboundContext) => Promise<OutboundResult>;
  chunker?: (text: string, limit: number) => string[];
}

export interface OutboundContext {
  to: string;
  text: string;
  accountId?: string;
  replyToId?: string;
  threadId?: string;
  signal?: AbortSignal;
  delivery?: { id: string; attempt: number };
  metadata?: Record<string, unknown>;
}

export interface OutboundResult {
  channel: ChannelId;
  ok: boolean;
  messageId?: string;
  error?: string;
  uncertain?: boolean;
  retryAfterMs?: number;
}

interface ChannelSecurityAdapter {
  resolveDmPolicy: (accountId: string) => DmPolicy;
}

interface DmPolicy {
  policy: 'open' | 'allowlist' | 'pairing' | 'disabled';
  allowFrom?: string[];
}

interface ChannelNormalizeAdapter {
  normalizeTarget: (raw: string) => string | undefined;
  looksLikeTarget: (raw: string) => boolean;
}

interface ChannelWebhookAdapter {
  verifySignature: (req: Pick<Request, 'headers' | 'body' | 'rawBody'>) => boolean;
  parseMessages: (body: unknown) => ChannelInboundMessage[];
}

export interface ChannelInboundMessage {
  /** Older queued messages predate provider IDs and verified private-chat metadata. */
  messageId?: string;
  isDirect?: boolean;
  serverId?: string;
  mentionsBot?: boolean;
  mentionedUserIds?: string[];
  bindingCodeHash?: string;
  platformUserId: string;
  chatId: string;
  text: string;
  username?: string;
  displayName?: string;
  replyToId?: string;
  threadId?: string;
  attachments?: { type: string; url: string }[];
}
