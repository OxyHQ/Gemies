import crypto from 'node:crypto';
import { z } from 'zod';
import type { WhatsAppReplyStatus } from '../../../db/integrations/channelReplyRepository.js';
import type {
  ChannelPlugin,
  OutboundContext,
  OutboundResult,
  ChannelInboundMessage,
} from '../types.js';
import { providerRetryAfter } from '../outbound.js';

interface WhatsAppSendResponse {
  messages?: Array<{ id?: string }>;
}

const webhookChange = z.object({
  value: z.object({
    metadata: z.object({ phone_number_id: z.string() }),
    statuses: z.array(z.unknown()).optional(),
    messages: z.array(z.unknown()).optional(),
    contacts: z
      .array(
        z.object({
          wa_id: z.string(),
          profile: z.object({ name: z.string().optional() }).optional(),
        }),
      )
      .optional(),
  }),
});
const webhookEntry = z.object({ changes: z.array(z.unknown()) });
const webhookStatus = z.object({
  id: z.string().min(1).max(512),
  status: z.enum(['sent', 'delivered', 'read', 'failed']),
  biz_opaque_callback_data: z.string().max(512).optional(),
  errors: z.array(z.object({ code: z.number().int() })).optional(),
});

const whatsappMessage = z.object({
  type: z.literal('text'),
  id: z.string().min(1),
  from: z.string().regex(/^\d{7,15}$/),
  text: z.object({ body: z.string().min(1) }),
  group_id: z.string().optional(),
  context: z.object({ id: z.string() }).optional(),
});

function whatsappWebhookValues(body: unknown) {
  const batch = z.object({ entry: z.array(z.unknown()) }).safeParse(body);
  const phone = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!batch.success || !phone) return [];
  return batch.data.entry.flatMap((rawEntry) => {
    const entry = webhookEntry.safeParse(rawEntry);
    if (!entry.success) return [];
    return entry.data.changes.flatMap((rawChange) => {
      const change = webhookChange.safeParse(rawChange);
      if (!change.success || change.data.value.metadata.phone_number_id !== phone) return [];
      return [change.data.value];
    });
  });
}

/** Status callbacks can accompany inbound messages and can contain multiple changes. */
export function whatsappReplyStatuses(body: unknown): WhatsAppReplyStatus[] {
  return whatsappWebhookValues(body).flatMap(({ statuses }) =>
    (statuses ?? []).flatMap((rawStatus) => {
      const status = webhookStatus.safeParse(rawStatus);
      if (!status.success) return [];
      const { id, status: state, biz_opaque_callback_data: marker, errors } = status.data;
      return [{ messageId: id, status: state, marker, errorCode: errors?.[0]?.code }];
    }),
  );
}

export const whatsappPlugin: ChannelPlugin = {
  id: 'whatsapp',

  meta: {
    id: 'whatsapp',
    name: 'WhatsApp',
    icon: 'whatsapp',
    color: '#25D366',
    textChunkLimit: 4000,
    supportsMedia: true,
    supportsThreads: false,
    supportsReactions: true,
  },

  config: {
    isConfigured: () =>
      !!(
        process.env.WHATSAPP_PHONE_NUMBER_ID &&
        process.env.WHATSAPP_ACCESS_TOKEN &&
        process.env.WHATSAPP_VERIFY_TOKEN
      ),
    getEnvPrefix: () => 'WHATSAPP',
  },

  outbound: {
    async sendText(ctx: OutboundContext): Promise<OutboundResult> {
      const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
      const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;

      if (!phoneNumberId || !/^\d+$/.test(phoneNumberId) || !accessToken) {
        return { channel: 'whatsapp', ok: false, error: 'WhatsApp credentials not configured' };
      }

      try {
        const res = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
          {
            method: 'POST',
            redirect: 'error',
            signal: ctx.signal,
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              recipient_type: 'individual',
              to: ctx.to,
              type: 'text',
              text: { body: ctx.text },
              ...(ctx.delivery && {
                biz_opaque_callback_data: `${ctx.delivery.id}.${ctx.delivery.attempt}`,
              }),
              ...(ctx.replyToId && {
                context: { message_id: ctx.replyToId },
              }),
            }),
          },
        );

        if (!res.ok) {
          return {
            channel: 'whatsapp',
            ok: false,
            error: `WhatsApp rejected the reply (HTTP ${res.status}).`,
            uncertain: res.status >= 500,
            retryAfterMs: providerRetryAfter(res),
          };
        }

        const data = (await res.json()) as WhatsAppSendResponse;
        const messageId = data.messages?.[0]?.id;
        return { channel: 'whatsapp', ok: true, messageId };
      } catch {
        return {
          channel: 'whatsapp',
          ok: false,
          uncertain: true,
          error: 'WhatsApp did not acknowledge the reply.',
        };
      }
    },
  },

  normalize: {
    normalizeTarget(raw: string): string | undefined {
      const trimmed = raw.trim().replace(/^\+/, '');
      if (/^\d{7,15}$/.test(trimmed)) return trimmed;
      if (/^\d+@(g|s)\.whatsapp\.net$/.test(trimmed)) return trimmed;
      return undefined;
    },

    looksLikeTarget(raw: string): boolean {
      const trimmed = raw.trim().replace(/^\+/, '');
      return /^\d{7,15}$/.test(trimmed) || /^\d+@(g|s)\.whatsapp\.net$/.test(trimmed);
    },
  },

  webhook: {
    verifySignature(req): boolean {
      const appSecret = process.env.WHATSAPP_APP_SECRET;
      if (!appSecret) return false;

      const signature = req.headers['x-hub-signature-256'] as string;
      if (!signature) return false;

      try {
        const rawBody =
          req.rawBody ?? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
        const expected =
          'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

        return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
      } catch {
        return false;
      }
    },

    parseMessages(body: unknown): ChannelInboundMessage[] {
      return whatsappWebhookValues(body).flatMap(({ messages, contacts }) =>
        (messages ?? []).flatMap((raw) => {
          const message = whatsappMessage.safeParse(raw);
          if (!message.success) return [];
          const { id, from, text, context, group_id } = message.data;
          const contact = contacts?.find(({ wa_id }) => wa_id === from);
          return [
            {
              messageId: id,
              isDirect: !group_id,
              platformUserId: from,
              chatId: from,
              text: text.body,
              username: contact?.wa_id,
              displayName: contact?.profile?.name,
              replyToId: context?.id,
            },
          ];
        }),
      );
    },
  },
};
