/** Selection and publication review have no tools and cannot act for any member. */
import { generateObject } from 'ai';
import type { z } from 'zod';
import { getAIModel, resolveUtilityModel, utilityOutputTokens } from '../../chat-core.js';
import { reserveBackgroundProductCredits } from '../../product-credit-access.js';
import { finalizeCredits, refundReservation } from '../../credits-manager.js';
import { servedModelId, servedReferenceOf } from '../../models/power-levels.js';
import { log } from '../../logger.js';
import {
  ROOM_SELECTION_SYSTEM,
  REACTION_SELECTION_SYSTEM,
  ReactionDecisionSchema,
  reactionRoomDecision,
  RoomDecisionSchema,
  roomSelectionData,
  validateRoomDecision,
  type RoomDecision,
  type RoomSelectionInput,
} from './decision.js';
import {
  ROOM_CONTRIBUTION_SYSTEM,
  RoomContributionSchema,
  roomContributionPrompt,
  type RoomContributionInput,
} from './contribution.js';

async function inferRoomDecision(
  input: RoomSelectionInput,
  prompt: string,
  system: string,
  schema: z.ZodType,
) {
  const resolved = await resolveUtilityModel();
  const reservation = await reserveBackgroundProductCredits(input.userId);
  if (!reservation) throw new Error('Room inference requires credits');
  let settled = false;
  const started = Date.now();
  try {
    const result = await generateObject({
      model: getAIModel(resolved, 'agent_run'),
      schema,
      system,
      prompt,
      maxOutputTokens: utilityOutputTokens(512),
      maxRetries: 1,
      abortSignal: input.signal
        ? AbortSignal.any([input.signal, AbortSignal.timeout(10_000)])
        : AbortSignal.timeout(10_000),
    });
    const usage = result.usage;
    const { creditsCharged } = await finalizeCredits(
      reservation,
      {
        promptTokens: usage.inputTokens ?? 0,
        completionTokens: usage.outputTokens ?? 0,
        totalTokens: usage.totalTokens ?? 0,
      },
      servedModelId(
        resolved.modelId,
        servedReferenceOf({ providerMetadata: result.providerMetadata }),
      ),
    );
    settled = true;
    return {
      object: result.object,
      latencyMs: Date.now() - started,
      tokensUsed: usage.totalTokens ?? 0,
      creditsCharged,
    };
  } finally {
    if (!settled) await refundReservation(reservation);
  }
}

export async function selectRoomDecision(input: RoomSelectionInput): Promise<RoomDecision> {
  const { object, latencyMs, tokensUsed, creditsCharged } = await inferRoomDecision(
    input,
    roomSelectionData(input),
    input.trigger ? REACTION_SELECTION_SYSTEM : ROOM_SELECTION_SYSTEM,
    input.trigger ? ReactionDecisionSchema : RoomDecisionSchema,
  );
  const decision = validateRoomDecision(
    input.trigger ? reactionRoomDecision(object, input.trigger) : object,
    input,
  );
  log.agents.info(
    {
      conversationId: input.conversationId,
      triggerId: input.triggerId,
      action: decision.action,
      agentId: decision.agentId,
      reason: decision.reason,
      latencyMs,
      tokensUsed,
      creditsCharged,
    },
    'Room participation selected',
  );
  return decision;
}

export async function reviewRoomContribution(input: RoomContributionInput): Promise<boolean> {
  const prompt = roomContributionPrompt(input);
  if (prompt === null) return false;
  const { object, latencyMs, tokensUsed, creditsCharged } = await inferRoomDecision(
    input,
    prompt,
    ROOM_CONTRIBUTION_SYSTEM,
    RoomContributionSchema,
  );
  const { action } = RoomContributionSchema.parse(object);
  log.agents.info(
    {
      conversationId: input.conversationId,
      triggerId: input.triggerId,
      action,
      agentId: input.decision.agentId,
      latencyMs,
      tokensUsed,
      creditsCharged,
    },
    'Room draft reviewed',
  );
  return action === 'publish';
}
