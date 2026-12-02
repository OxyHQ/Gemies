import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAliaApi } from '../../shared/internal-auth';

const snowflake = z.string().regex(/^\d{17,20}$/);
const reply = z.object({
  content: z.string().min(1).max(2000),
  nonce: z
    .string()
    .regex(/^[\w-]{22}$/)
    .optional(),
  message_reference: z.object({ message_id: snowflake }).optional(),
});

export const discordReplyRouter: Router = Router();
// The limiter supports Express 4. In this monorepo its declarations resolve Express 5 types.
const discordReplyRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
}) as unknown as RequestHandler;

/** The API has already committed the inbound reply reservation before this call. */
discordReplyRouter.post(
  '/channels/:id/replies',
  discordReplyRateLimit,
  requireAliaApi,
  async (req, res) => {
    const channel = snowflake.safeParse(req.params.id);
    const parsed = reply.safeParse(req.body);
    if (!channel.success || !parsed.success) return res.sendStatus(400);
    const token = process.env.DISCORD_BOT_TOKEN;
    if (!token || process.env.DISCORD_BOT_ENABLED === 'false') return res.sendStatus(503);
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once('close', disconnect);
    try {
      const destination = new URL('https://discord.com');
      destination.pathname = `/api/v10/channels/${encodeURIComponent(channel.data)}/messages`;
      const response = await fetch(destination, {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...parsed.data,
          ...(parsed.data.nonce && { enforce_nonce: true }),
          allowed_mentions: { parse: [], replied_user: false },
        }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) {
        const retryAfter = response.headers.get('retry-after');
        if (response.status === 429 && retryAfter) res.setHeader('Retry-After', retryAfter);
        return res.sendStatus(
          response.status >= 400 && response.status < 500 ? response.status : 502,
        );
      }
      const message = (await response.json()) as { id?: string };
      res.json({ id: message.id });
    } catch {
      if (!res.destroyed) res.sendStatus(502);
    } finally {
      res.off('close', disconnect);
    }
  },
);
