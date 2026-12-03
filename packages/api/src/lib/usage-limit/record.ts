/**
 * Recording a turn that met a usage limit (ADR 0051): the reset time is stored for the
 * conversation, and, when the switch is on and the turn can be answered later, so is the person's
 * message, which is what the resume reads.
 *
 * Never in the refusal's way: a store that cannot be written is logged, and the client still gets
 * the reset time, without the promise of an automatic answer.
 */

import { getDb } from '../../db/index.js';
import {
  saveUsageLimitWait,
  supersedeUsageLimitWaits,
} from '../../db/chat/usageLimitWaitRepository.js';
import { usableMessageId } from '../../domain/conversation.js';
import type { UsageLimitSource } from '../../domain/usage-limit.js';
import { loadUnattendedTurnAgent } from '../agent-account.js';
import { appendConversationMessages } from '../conversation-saver.js';
import { isExternalAgent } from '../external-agents/turn.js';
import { log } from '../logger.js';
import { usageLimitAutoResumeEnabled } from './config.js';

/** What the client is told about a limit: the two fields its refusal carries. */
export interface UsageLimitNotice {
  resetsAt: string;
  autoResume: boolean;
}

/** The request, as far as answering it again later depends on it. */
export interface ResumableTurnShape {
  stream: boolean;
  deepResearch: boolean;
  voice: boolean;
  personalization: boolean;
  /** Anything only the live request holds: a host app, a connector, skills, a fallback. */
  boundToRequest: boolean;
}

export interface LimitedTurn {
  /** The person, in their own session. Other callers' turns are not recorded. */
  oxyUserId: string;
  conversationId: string | undefined;
  agentId: string;
  assistantMessageId: string | undefined;
  messages: readonly { id?: unknown; role: string; content?: unknown }[];
  source: UsageLimitSource;
  resetsAt: Date;
  /** Absent when this turn is never resumed (it already produced output). */
  shape?: ResumableTurnShape;
}

/**
 * The message a resume would answer, or `null` when this turn is not one a background run can
 * answer faithfully: it reads stored text, with the gemie's own model and tools and no live
 * request.
 */
export function resumableMessage(turn: LimitedTurn): { id: string; content: string } | null {
  const { shape } = turn;
  if (
    shape === undefined ||
    !shape.stream ||
    shape.deepResearch ||
    shape.voice ||
    !shape.personalization ||
    shape.boundToRequest
  )
    return null;
  const latest = turn.messages.at(-1);
  const id = usableMessageId(latest?.id);
  if (latest?.role !== 'user' || id === undefined) return null;
  return typeof latest.content === 'string' && latest.content.trim() !== ''
    ? { id, content: latest.content }
    : null;
}

export async function noteUsageLimit(turn: LimitedTurn): Promise<UsageLimitNotice> {
  const notice = { resetsAt: turn.resetsAt.toISOString(), autoResume: false };
  const { oxyUserId, conversationId, agentId } = turn;
  if (!conversationId) return notice;
  try {
    const candidate = usageLimitAutoResumeEnabled() ? resumableMessage(turn) : null;
    const message =
      candidate !== null && (await answersUnattended(agentId, oxyUserId)) ? candidate : null;
    if (message !== null) {
      await appendConversationMessages({
        userId: oxyUserId,
        conversationId,
        agentId,
        titleOnInsert: message.content.slice(0, 60),
        messages: [{ id: message.id, role: 'user', content: message.content }],
      });
    }
    await saveUsageLimitWait(getDb(), {
      oxyUserId,
      conversationId,
      agentId,
      userMessageId: message?.id ?? null,
      assistantMessageId: turn.assistantMessageId ?? null,
      source: turn.source,
      resetAt: turn.resetsAt,
      autoResume: message !== null,
    });
    return { ...notice, autoResume: message !== null };
  } catch (error) {
    log.v1.warn({ err: error, conversationId }, 'Could not record the usage limit wait');
    return notice;
  }
}

/**
 * Whether the gemie can take a turn with nobody present: an external agent answers from the
 * person's computer, and one confined to an app opens only for a live request from it.
 */
async function answersUnattended(agentId: string, oxyUserId: string): Promise<boolean> {
  if (await isExternalAgent(agentId)) return false;
  return (await loadUnattendedTurnAgent(getDb(), { agentId, oxyUserId })).kind === 'agent';
}

/** The person sent something else in this conversation: nothing earlier there is resumed. */
export async function releaseUsageLimitWait(
  oxyUserId: string,
  conversationId: string,
): Promise<void> {
  try {
    await supersedeUsageLimitWaits(getDb(), oxyUserId, conversationId);
  } catch (error) {
    // The resume checks the conversation's last message too, so this is not the only guard.
    log.v1.warn({ err: error, conversationId }, 'Could not release a usage limit wait');
  }
}
