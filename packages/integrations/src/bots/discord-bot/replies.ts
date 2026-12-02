import { Router } from 'express';
import { z } from 'zod';
import { requireAliaApi } from '../../shared/internal-auth';

const snowflake = z.string().regex(/^\d{17,20}$/);
const reply = z.object({
  content: z.string().min(1).max(2000),
  message_reference: z.object({ message_id: snowflake }).optional(),
});

export const discordReplyRouter: Router = Router();

/** The API has already committed the inbound reply reservation before this call. */
discordReplyRouter.post('/channels/:id/replies', requireAliaApi, async (req, res) => {
  const channel = snowflake.safeParse(req.params.id);
  const parsed = reply.safeParse(req.body);
  if (!channel.success || !parsed.success) return res.sendStatus(400);
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token || process.env.DISCORD_BOT_ENABLED === 'false') return res.sendStatus(503);
  const controller = new AbortController();
  const disconnect = () => controller.abort();
  res.once('close', disconnect);
  try {
    const response = await fetch(`https://discord.com/api/v10/channels/${channel.data}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...parsed.data,
        allowed_mentions: { parse: [], replied_user: false },
      }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    });
    if (!response.ok) return res.sendStatus(502);
    const message = (await response.json()) as { id?: string };
    res.json({ id: message.id });
  } catch {
    if (!res.destroyed) res.sendStatus(502);
  } finally {
    res.off('close', disconnect);
  }
});
