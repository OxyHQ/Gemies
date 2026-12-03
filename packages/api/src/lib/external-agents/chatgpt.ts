/**
 * ChatGPT on the person's own computer (ADR 0047): who can be asked, and the one turn.
 *
 * The daemon's turn function lives here and nowhere else: `lib/chat/chatgpt-routing.ts` decides
 * WHICH turns may reach it, the model (`lib/inference/chatgpt-computer-model.ts`) is the only
 * caller. A ChatGPT link is not a gemie, so no agent turn, room or task can name it.
 */
import { getDb } from '../../db/index.js';
import { chatgptConsentOf, findChatgptLinkOf } from '../../db/agents/externalAgentRepository.js';
import type { ChatTurn } from '../../domain/external-agent.js';
import { chatgptRelayEnabled } from './chatgpt-config.js';

/** The link that can answer this person's turns right now, or `null`. */
export interface ChatgptComputer {
  readonly agentId: string;
}

/**
 * The person's ChatGPT computer, when it can take a turn: the switch is on, they have a link whose
 * consent is active, and its daemon is connected to some instance. Anything less is `null`, and
 * the turn is answered by Gemies as usual.
 */
export async function chatgptComputerOf(userId: string): Promise<ChatgptComputer | null> {
  if (!chatgptRelayEnabled()) return null;
  const link = await findChatgptLinkOf(getDb(), userId);
  if (link === undefined || chatgptConsentOf(link)?.active !== true) return null;
  // Loaded on first use: the relay pulls the Oxy socket verifier in at import time.
  const { isExternalAgentReachable } = await import('./relay.js');
  return (await isExternalAgentReachable(link.agentId)) ? { agentId: link.agentId } : null;
}

export interface ChatgptComputerTurn {
  readonly agentId: string;
  /** The Oxy account the turn is for: the link's owner, which the daemon checks itself. */
  readonly userId: string;
  readonly instructions?: string;
  readonly input: readonly ChatTurn[];
  readonly onDelta: (text: string) => void;
  readonly signal?: AbortSignal;
}

/** Hands one turn to the person's daemon and resolves with its full answer. */
export async function runChatgptComputerTurn(turn: ChatgptComputerTurn): Promise<string> {
  const { runExternalTurn } = await import('./relay.js');
  const { response } = await runExternalTurn({
    agentId: turn.agentId,
    task: '',
    history: [],
    chatgpt: {
      userId: turn.userId,
      ...(turn.instructions ? { instructions: turn.instructions } : {}),
      input: turn.input,
    },
    onDelta: turn.onDelta,
    ...(turn.signal ? { signal: turn.signal } : {}),
  });
  return response;
}
