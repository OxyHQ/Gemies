/**
 * `GET /v1/shared/:token` — a conversation somebody shared, read by anyone
 * holding the link (`docs/agent-embedding.md` §6).
 *
 * No authentication: the token IS the authority, minted by the owner through
 * `POST /v1/conversations/:id/share` and valid until it expires or they revoke
 * it. Every failure — unknown, expired, revoked, a conversation since deleted —
 * is the same 404, so a token cannot be probed for which of them it was.
 *
 * `X-Robots-Tag: noindex` because a link is shared with people, not with search
 * engines, and `Cache-Control: no-store` because a revoked link must stop
 * working for a reader who already opened it.
 */

import { Router, type Request, type Response } from 'express';
import { findAgentById } from '../db/agents/agentRepository.js';
import { findConversation } from '../db/chat/conversationRepository.js';
import { findLiveShare, shareTokenHash } from '../db/chat/conversationShareRepository.js';
import { listMessages } from '../db/chat/messageRepository.js';
import { getDb } from '../db/index.js';
import { agentPromptName, attachAgentIdentity } from '../lib/agent-identity.js';
import { roomConversationIdsFor, wireGemieId } from '../lib/chat/conversation-summary.js';
import { log } from '../lib/logger.js';
import { sharedMessagesOf, type SharedAgent } from '../lib/shared-conversation.js';
import { checkWindowLimit } from '../lib/sliding-window-limiter.js';

const router = Router();

/**
 * Reads of one link per minute. Keyed by the link rather than the reader: what
 * the limit protects is one forwarded link being hammered, by however many
 * readers. Guessing a token is not what it stops — 256 random bits do that.
 */
const SHARED_READS_PER_MINUTE = 60;

/** The shape of a token `shareConversation` mints: 32 bytes, base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** The conversation's gemie as the shared page names it, Alia's like any other; a room names none. */
async function conversationAgent(
  conversation: NonNullable<Awaited<ReturnType<typeof findConversation>>>,
): Promise<SharedAgent | undefined> {
  const rooms = await roomConversationIdsFor(getDb(), conversation.oxyUserId, [
    conversation.conversationId,
  ]);
  const agentId = wireGemieId(conversation.agentId, rooms.has(conversation.conversationId));
  if (agentId === null) return undefined;
  const agent = await findAgentById(getDb(), agentId);
  if (agent === null) return undefined;
  const hydrated = await attachAgentIdentity(agent);
  return {
    id: hydrated.id,
    name: agentPromptName(hydrated),
    handle: hydrated.handle ?? '',
    color: hydrated.color,
    character: hydrated.character,
  };
}

/**
 * The live share a token names, with its conversation: `missing` for every way it is not one
 * (a malformed, unknown, expired or revoked token, a conversation since deleted), `limited` past
 * the link's reads per minute. The one read of a link, for this route and for gemies.ai's page of
 * it (`routes/webDocuments.ts`), so both count against the same budget and agree on what is live.
 */
export async function lookUpShare(token: string): Promise<
  | { kind: 'missing' }
  | { kind: 'limited'; retryAfterSeconds: number }
  | {
      kind: 'live';
      share: NonNullable<Awaited<ReturnType<typeof findLiveShare>>>;
      conversation: NonNullable<Awaited<ReturnType<typeof findConversation>>>;
    }
> {
  if (!TOKEN.test(token)) return { kind: 'missing' };
  const limit = await checkWindowLimit(
    `rl:shared:${shareTokenHash(token)}`,
    SHARED_READS_PER_MINUTE,
    // Public route: a Redis outage degrades to a bounded per-instance limit, never to none.
    { onUnavailable: 'local' },
  );
  if (!limit.allowed) return { kind: 'limited', retryAfterSeconds: limit.resetInSeconds ?? 60 };
  const share = await findLiveShare(getDb(), token);
  if (share === null) return { kind: 'missing' };
  const conversation = await findConversation(getDb(), share.oxyUserId, share.conversationId);
  if (conversation === undefined) return { kind: 'missing' };
  return { kind: 'live', share, conversation };
}

router.get('/:token', async (req: Request, res: Response) => {
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Cache-Control', 'no-store');
  const notFound = () => res.status(404).json({ error: 'Shared conversation not found' });
  try {
    const found = await lookUpShare(String(req.params.token));
    if (found.kind === 'limited') {
      res.setHeader('Retry-After', String(found.retryAfterSeconds));
      return res.status(429).json({ error: 'Too many requests' });
    }
    if (found.kind === 'missing') return notFound();
    const { share, conversation } = found;

    const [rows, agent] = await Promise.all([
      listMessages(getDb(), share.oxyUserId, share.conversationId),
      conversationAgent(conversation),
    ]);
    res.json({
      title: conversation.title,
      ...(agent === undefined ? {} : { agent }),
      messages: sharedMessagesOf(rows),
      expiresAt: share.expiresAt,
    });
  } catch (error: unknown) {
    log.chat.error({ err: error }, 'Error reading a shared conversation');
    res.status(500).json({ error: 'Failed to read the shared conversation' });
  }
});

export default router;
