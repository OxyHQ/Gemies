/**
 * Which turns may reach the person's own ChatGPT (ADR 0047).
 *
 * A turn goes to their computer iff ALL of these hold; anything else never reaches it, and is
 * answered by the normal path:
 *
 *  - `GEMIES_CHATGPT_RELAY_ENABLED` is on;
 *  - the person selected `computer/chatgpt` in the composer;
 *  - it is their OWN interactive turn: their own session (not a service app, a machine credential
 *    or a delegated service request), not a channel or a shared bot's reply, not deep research,
 *    not a voice call. Groups, conversations between gemies, schedules, inbox wakes and nested
 *    agent turns never come through this request at all;
 *  - the gemie that answers is theirs (Alia, or one they own), never another person's gemie.
 *
 * The first three are decided here, from the request; the last once the turn's gemie is known
 * (`gemieMayUseComputer`). Whether their daemon is connected and consented is
 * `chatgptComputerOf`'s question, and a person who selected it while it is not still gets the
 * turn answered by Gemies, with a one-line notice.
 */
import type { Request } from 'express';
import { CHATGPT_COMPUTER_MODEL_ID } from '../../domain/external-agent.js';
import { chatgptRelayEnabled } from '../external-agents/chatgpt-config.js';

/** What the request says about itself that matters here. */
export interface ChatgptTurnShape {
  readonly user: { readonly id?: string } | null | undefined;
  readonly serviceApp: unknown;
  readonly machineCredential: unknown;
  readonly channelContext: unknown;
  readonly model: unknown;
  readonly deepResearch: boolean;
  readonly voice: boolean;
}

export function chatgptTurnShape(
  req: Request,
  body: { model?: unknown; responseMode?: unknown },
  deepResearch: boolean,
): ChatgptTurnShape {
  return {
    user: req.user,
    serviceApp: req.serviceApp,
    machineCredential: req.machineCredential,
    channelContext: req.channelContext,
    model: body.model,
    deepResearch,
    voice: body.responseMode === 'voice',
  };
}

/** Whether the person asked for their ChatGPT at all. */
export function selectedChatgptComputer(model: unknown): boolean {
  return model === CHATGPT_COMPUTER_MODEL_ID;
}

/**
 * The person whose own turn this is, when it may be answered by their ChatGPT; `null` for every
 * turn that must not be (and for every turn while the switch is off).
 */
export function chatgptComputerUserOf(turn: ChatgptTurnShape): string | null {
  if (!chatgptRelayEnabled() || !selectedChatgptComputer(turn.model)) return null;
  const userId = turn.user?.id;
  if (userId === undefined || userId === '') return null;
  if (turn.serviceApp || turn.machineCredential || turn.channelContext) return null;
  if (turn.deepResearch || turn.voice) return null;
  return userId;
}

/**
 * The turn's gemie is the person's own: the default gemie (the request named none) or one they
 * own. Another person's published gemie keeps its own prompt out of a computer it does not belong to.
 */
export function gemieMayUseComputer(input: {
  readonly requestedAgentId: string | undefined;
  readonly agentOwnerId: string | null | undefined;
  readonly userId: string;
}): boolean {
  return input.requestedAgentId === undefined || input.agentOwnerId === input.userId;
}
