import { getDb } from '../../db/index.js';
import { hasExternalLink } from '../../db/agents/externalAgentRepository.js';
import type {
  ChatTurn,
  ExternalActivity,
  ExternalApprovalEvent,
  ExternalCheckpoint,
} from '../../domain/external-agent.js';
import { createReplyBubbleNormalizer, REPLY_BUBBLE_INSTRUCTIONS } from '../chat/reply-bubbles.js';
import { log } from '../logger.js';

export interface ExternalTurnResult {
  response: string;
  tokensUsed: number;
  creditsCharged: number;
  error?: string;
}

/** True when `agentId` is served by a person's daemon rather than by Alia's models. */
export async function isExternalAgent(agentId: string): Promise<boolean> {
  return hasExternalLink(getDb(), agentId);
}

/**
 * One turn of an external agent, in the shape `runAgentTurn` returns.
 *
 * Nothing is billed: the model runs on the person's own subscription, on their machine. A failure
 * is a VALUE with words the calling model (or the room) can relay, never a throw, exactly like a
 * nested turn of an ordinary agent.
 */
export async function runExternalAgentTurn(input: {
  agentId: string;
  task: string;
  replyLayout?: 'bubbles';
  history?: readonly ChatTurn[];
  threadKey?: string;
  cwd?: string;
  resumeId?: string;
  onTextDelta?: (text: string) => void;
  onActivity?: (activity: ExternalActivity) => void;
  onApproval?: (event: ExternalApprovalEvent) => void;
  onCheckpoint?: (checkpoint: ExternalCheckpoint) => void;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ExternalTurnResult> {
  // Loaded on first use: the relay pulls the Oxy socket verifier in at import time, which a caller
  // that only asks `isExternalAgent` (every agent turn) must not pay for.
  const { ExternalAgentOfflineError, runExternalTurn } = await import('./relay.js');
  const bubbles = input.replyLayout === 'bubbles';
  const live = bubbles && input.onTextDelta ? createReplyBubbleNormalizer() : undefined;
  const write = (text: string) => {
    const visible = live ? live.push(text) : text;
    if (visible) input.onTextDelta?.(visible);
  };
  try {
    const { response } = await runExternalTurn({
      agentId: input.agentId,
      task: bubbles ? `${REPLY_BUBBLE_INSTRUCTIONS}\n\n${input.task}` : input.task,
      history: input.history ?? [],
      ...(input.threadKey ? { threadKey: input.threadKey } : {}),
      ...(input.cwd ? { cwd: input.cwd } : {}),
      ...(input.resumeId ? { resumeId: input.resumeId } : {}),
      ...(input.onTextDelta ? { onDelta: live ? write : input.onTextDelta } : {}),
      ...(input.onActivity ? { onActivity: input.onActivity } : {}),
      ...(input.onApproval ? { onApproval: input.onApproval } : {}),
      ...(input.onCheckpoint ? { onCheckpoint: input.onCheckpoint } : {}),
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const tail = live?.finish();
    if (tail) input.onTextDelta?.(tail);
    // The relay delivers any missing final suffix as a delta. The daemon's end frame
    // remains authoritative for storage, also when no observer attached to this turn.
    const final = bubbles ? createReplyBubbleNormalizer() : undefined;
    return {
      response: final ? final.push(response) + final.finish() : response,
      tokensUsed: 0,
      creditsCharged: 0,
    };
  } catch (err: unknown) {
    const offline = err instanceof ExternalAgentOfflineError;
    if (!offline) log.general.warn({ err, agentId: input.agentId }, 'External agent turn failed');
    return {
      response: '',
      tokensUsed: 0,
      creditsCharged: 0,
      error: offline
        ? 'That agent is offline: its computer is not connected to Alia right now.'
        : err instanceof Error
          ? err.message
          : 'The external agent failed',
    };
  }
}
