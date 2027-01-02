import { usesReplyBubbles } from '../../lib/chat/reply-bubbles.js';
import { withMessageReply, resolveMessageReply } from '../../lib/chat/message-reply.js';
import { type MessageReply, usableMessageId } from '../../domain/conversation.js';
import { approvalReplyChannel } from '../../lib/approvals/channel-reply.js';
import { chatActionApprovalGate, type ActionApprovalGate } from '../../lib/approvals/policy.js';
import { wakeActionApprovals } from '../../lib/approvals/worker.js';
import crypto from 'crypto';
import { Router, type Request, type Response } from 'express';
import { safeRefund } from '../../lib/credits-manager.js';
import {
  boundFallbackHistory,
  CREDITS_FALLBACK_SIGNAL,
  CREDITS_FALLBACK_LIMITS,
} from '../../lib/credits-fallback.js';
import { handleDeepResearch } from '../../lib/chat-modes/deep-research-handler.js';
import { ToolPipeline } from '../../lib/tool-pipeline.js';
import { isAttachmentFeature } from '../../domain/agent-features.js';
import { createResponseSSEEmitter } from '../../lib/sse-emitter.js';
import { SystemPromptBuilder } from '../../lib/system-prompt-builder.js';
import { convertToAISDKMessages, priorToolCallsOf } from '../../lib/message-converter.js';
import { applyHostOutcomes, hostAwaitsResults, hostOutcomeResult } from '../../lib/host-tools.js';
import { turnStepBounds } from '../../lib/chat/model-config.js';
import { messagesFrom, recordToolResults } from '../../db/chat/messageRepository.js';
import { listGroupMembers } from '../../db/chat/conversationMemberRepository.js';
import { isGemieConversation } from '../../db/chat/gemieConversationRepository.js';
import { serveGroupTurn } from '../../lib/chat/group-turn-http.js';
import { InvalidChatMedia, normalizeChatMedia } from '../../lib/chat/media.js';
import { conversationReactionContext } from '../../lib/chat/reaction-context.js';
import { holdConversationActivity } from '../../lib/chat/activity.js';
import { getDb } from '../../db/index.js';
import { ToolLimitExceededError } from '../../lib/inference/tool-limit.js';
import { estimateMessageTokens } from '../../lib/token-counter.js';
import { measureContext } from '../../lib/chat/context-breakdown.js';
import { log } from '../../lib/logger.js';
import { recordEvent } from '../../lib/observability/index.js';
import { recordInferenceCorrelation } from '../../lib/observability/inference-correlation.js';
import { AliaError, AliaErrorCode } from '../../lib/errors/error-codes.js';
import { SSEWriter } from '../../lib/chat/sse-writer.js';
import {
  coalesceDeltas,
  type DeltaCoalescer,
} from '../../lib/chat/stream-delivery/delta-coalescer.js';
import { guardSlowConsumer } from '../../lib/chat/stream-delivery/subscriber-outbox.js';
import { buildChatRequestContext } from '../../lib/chat/request-context.js';
import { ASK_USER_QUESTION_TOOL } from '../../lib/tools/ask-user-question.js';
import { runProviderLoop, type ChatLoopState } from '../../lib/chat/provider-loop.js';
import {
  chatTurnControl,
  turnIdentity,
  answerTurnControlError,
  TurnControlError,
} from '../../lib/chat/turn-control.js';
import type { TurnIdentity } from '../../db/chat/turnControlRepository.js';
import { TurnEventLog } from '../../lib/chat/turn-replay/log.js';
import { getTurnReplayStore } from '../../lib/chat/turn-replay/store.js';
import { hostResultWaiter } from '../../lib/chat/host-results.js';
import { admitChatTurn, answerReplayedTurn } from '../../lib/chat/turn-receipt.js';
import {
  recordChatInferenceAttempt,
  requestCreditReconciliation,
  retireTerminalCreditReconciliation,
} from '../../lib/credit-reconciliation.js';
import { isExternalAgent } from '../../lib/external-agents/turn.js';
import { EXTERNAL_TURN_TIMEOUT_MS } from '../../domain/external-agent.js';
import { serveExternalDirectTurn } from '../../lib/external-agents/direct-turn.js';
import {
  AgentTurnCoordinator,
  type CoordinatedAgentTurn,
} from '../../lib/agent/agent-turn-coordinator.js';
import { turnOwnerId } from '../../lib/chat/turn-owner.js';
import { PROVIDER_USAGE_LIMIT_TYPE } from '../../domain/usage-limit.js';
import { providerUsageResetsAt } from '../../lib/usage-limit/classify.js';
import {
  noteUsageLimit,
  releaseUsageLimitWait,
  type LimitedTurn,
  type ResumableTurnShape,
  type UsageLimitNotice,
} from '../../lib/usage-limit/record.js';
import { startActorActivity, type ActorActivity } from '../../lib/realtime/activity.js';
import { agentPromptName } from '../../lib/agent-identity.js';
import { supportTenantGrant } from '../../domain/capability-grants.js';
import { getAIModel } from '../../lib/chat-core.js';
import {
  admitGuardedTurn,
  auditGuardedTurn,
  guardedStepBounds,
  guardedToolContext,
  loadGuardedHistory,
  screenGuardedTurn,
  serveGuardedAnswer,
  supportAgentForTurn,
  titleGuardedConversation,
} from '../../lib/support/guarded-entry.js';
import { startSpan } from '../../lib/observability/spans.js';
import { chatRunId, traceOf } from '../../lib/observability/trace-context.js';

const router = Router();

/**
 * POST /v1/chat/completions
 * OpenAI-compatible chat completions endpoint with streaming support
 */
export const handleChatCompletions = async (req: Request, res: Response) => {
  const requestStartTime = Date.now();
  // The run id, and the id this request is already traced by (`lib/observability/trace-context.ts`).
  const requestId = chatRunId(res);
  const turnSpan = startSpan('chat.turn', () => requestId);
  const sse = new SSEWriter(res);
  let coordinatedTurn: CoordinatedAgentTurn | null = null;
  let controlIdentity: TurnIdentity | undefined;
  let approvalGate: ActionApprovalGate | undefined;
  let observation:
    | ReturnType<ReturnType<typeof chatTurnControl>['observer']['observe']>
    | undefined;
  let completed = false;
  /** Numbers and buffers a streaming turn's frames so a dropped connection can resume it. */
  let replayLog: TurnEventLog | undefined;
  let deltas: DeltaCoalescer | undefined;

  // Retry-mutable state shared with the provider loop, the global-timeout timer,
  // the outer catch, and the failed-turn response.
  //
  // The seed value is READ, not merely overwritten: the global-timeout timer
  // reports `state.modelId` back to the client before `ctx.modelId` lands, so a
  // request that times out during resolution names what the caller asked for.
  const state: ChatLoopState = {
    resolved: null,
    modelId: typeof req.body?.model === 'string' ? req.body.model : 'alia',
    creditReservation: null,
    creditsSettled: false,
    globalTimedOut: false,
  };

  /**
   * End a turn that failed, as a failure — the one exit for every inference
   * failure, before or after output.
   *
   * The body is the OpenAI-shaped `{"error": …}` envelope, plus Alia's
   * `retryable`, `retryAfter` and the run `reference`:
   *
   *  - The response not yet begun (a non-streaming request): that envelope with
   *    HTTP 503 when retrying can help, 500 when it cannot, and `Retry-After`
   *    when the failure carries a delay — the same envelope a refusal uses.
   *  - The SSE stream open (every streaming request opens it before any work,
   *    `lib/chat/request-context.ts`): the envelope as one frame, then
   *    `[DONE]`, with no stop chunk — exactly as a credit or limit refusal is
   *    sent on an open stream.
   *
   * Either way every Alia client ends the turn on it (the app draws its
   * failed-turn card with Retry; `@gemies/sdk`, and `@gemies/server`
   * raise it as an error), and an OpenAI-compatible reader sees an error
   * rather than `finish_reason: "stop"` on an answer nobody gave.
   *
   * It used to be different before output: the stream (or the JSON body) got an
   * ordinary assistant message — "all models are currently busy" — ending in
   * `stop`, flagged only by `alia_meta.synthetic`. Every client that did not
   * know the flag rendered Alia's apology as the model's answer.
   *
   * The type is `server_error` whatever the cause: an upstream rate limit or
   * platform billing refusal is not the CALLER'S limit or request, and
   * `rate_limit_error` (or a 429/402) is what the app reads as the person's plan
   * limit. The message is the code's fixed product text — never the upstream's
   * words, which can name the serving operator or carry its SQL. Nothing is
   * persisted and the reservation is refunded by the release point below.
   *
   * A usage limit with a reset time (ADR 0051) says so on the same envelope:
   * `details.limitType`, `resetsAt`, `autoResume` and the seconds to wait.
   */
  const failTurn = (failure: AliaError, limit?: UsageLimitNotice): void => {
    if (res.writableEnded) return;
    const retryAfter = limit
      ? Math.max(1, Math.ceil((Date.parse(limit.resetsAt) - Date.now()) / 1000))
      : failure.retryAfter;
    const envelope = {
      message: failure.userMessage,
      type: 'server_error',
      param: null,
      code: failure.code,
      retryable: limit ? true : failure.retryable,
      ...(retryAfter === undefined ? {} : { retryAfter }),
      ...(limit
        ? {
            ...limit,
            suggestedAction: 'wait',
            details: { limitType: PROVIDER_USAGE_LIMIT_TYPE },
          }
        : {}),
      reference: requestId,
    };
    if (res.headersSent) {
      sse.writeError(envelope);
      return;
    }
    if (retryAfter !== undefined) res.setHeader('Retry-After', String(retryAfter));
    res.status(envelope.retryable ? 503 : 500).json({ error: envelope });
  };

  /** The turn once its context is built: what a usage limit it meets is recorded from. */
  let limited: Omit<LimitedTurn, 'source' | 'resetsAt' | 'shape'> | undefined;
  /** The provider's usage limit behind `error`, recorded; `shape` only when nothing was produced. */
  const noteProviderLimit = async (
    error: unknown,
    shape?: ResumableTurnShape,
  ): Promise<UsageLimitNotice | undefined> => {
    const resetsAt = providerUsageResetsAt(error);
    if (resetsAt === null) return undefined;
    // A caller that is not a person in their own session is told the time; nothing is stored.
    if (limited === undefined) return { resetsAt: resetsAt.toISOString(), autoResume: false };
    return noteUsageLimit({
      ...limited,
      source: 'provider',
      resetsAt,
      ...(shape ? { shape } : {}),
    });
  };

  // Global request timeout guard — send a proper error BEFORE DO's gateway timeout (~120s)
  const GLOBAL_TIMEOUT_MS = 80_000;
  /**
   * The provider call's own abort controller, created here so the timer below
   * can stop the call it answers the client about. Answering without aborting
   * left the model running (and a non-streaming turn free to save and charge
   * after the client had already been told it timed out).
   */
  const providerAbort = new AbortController();
  let releaseActivity: (() => Promise<void>) | undefined;
  let activity: ActorActivity | undefined;
  const globalTimer = setTimeout(() => {
    state.globalTimedOut = true;
    log.v1.error('Global request timeout after 80s');
    providerAbort.abort(new Error('Global request timeout after 80s'));
    /**
     * The agent turn fails NOW, with the response the person is shown.
     *
     * It used to be settled only when the provider loop returned: a call
     * already in flight could still finish `completed` and record a success
     * the person never saw, and a loop that hung left the turn holding its
     * admission slot until the 120s chat lease lapsed. Cleared first, so the
     * later `complete()`/`fail()` calls find nothing to settle.
     */
    if (coordinatedTurn) {
      const turn = coordinatedTurn;
      coordinatedTurn = null;
      void turn.fail(new Error('The request timed out')).catch((err: unknown) => {
        log.v1.warn({ err, turnId: turn.id }, 'Failed to settle a timed-out agent turn');
      });
    }
    failTurn(
      new AliaError({
        code: AliaErrorCode.TIMEOUT,
        message: 'Global request timeout after 80s',
        retryable: true,
        reason: 'timeout',
      }),
    );
  }, GLOBAL_TIMEOUT_MS);

  try {
    log.v1.info('Request received');
    /**
     * A support gemie's turn, from a visitor or a signed-in person (ADR 0054): admitted under its own
     * limits, with a request rebuilt from what it may hold, before anything below reads the body.
     */
    const guarded = await admitGuardedTurn(req, res);
    if (guarded === null) return;
    try {
      normalizeChatMedia(req.body?.messages ?? req.body?.input);
    } catch (error) {
      if (!(error instanceof InvalidChatMedia)) throw error;
      res.status(400).json({
        error: {
          message: error.message,
          type: 'invalid_request_error',
          param: 'messages',
          code: 'invalid_chat_media',
        },
      });
      return;
    }
    // A stream is written through three layers, attached from the socket outwards (ADR 0050):
    // this connection's budget, then the replay log, then delta coalescing.
    if (req.body?.stream === true) guardSlowConsumer(res);
    if (req.user?.id && typeof req.body?.conversationId === 'string') {
      releaseActivity = await holdConversationActivity(
        req.user.id,
        req.body.conversationId,
        requestId,
        () => providerAbort.abort(new Error('Conversation admission unavailable')),
      );
    }

    if (req.body?.turnId !== undefined) {
      try {
        controlIdentity = await turnIdentity(req, req.body.turnId);
        const control = chatTurnControl();
        // The claim and the command receipt commit together; a duplicate runs nothing.
        const admission = await admitChatTurn(req, control.repository, controlIdentity, requestId);
        if (admission.replayed) {
          // Not this request's turn: it neither owns nor finalizes the one the receipt names.
          controlIdentity = undefined;
          answerReplayedTurn(res, admission.answer);
          return;
        }
        observation = control.observer.observe(controlIdentity, requestId, providerAbort);
        state.inferenceAttemptKeys = new Set();
        if (req.body.stream === true) {
          replayLog = new TurnEventLog(
            getTurnReplayStore(),
            controlIdentity.id,
            controlIdentity.authorityKey,
          );
          replayLog.attach(res);
        }
      } catch (error) {
        // A rejected duplicate never owns or finalizes the existing turn.
        controlIdentity = undefined;
        answerTurnControlError(res, error);
        return;
      }
    }

    let replyTo: MessageReply | undefined;
    if (req.body?.replyTo !== undefined) {
      const incoming = Array.isArray(req.body.messages) ? req.body.messages.at(-1) : undefined;
      if (
        req.user?.id &&
        !req.serviceApp &&
        typeof req.body.conversationId === 'string' &&
        incoming?.role === 'user'
      ) {
        replyTo = await resolveMessageReply(
          getDb(),
          req.user.id,
          req.body.conversationId,
          req.body.replyTo,
          incoming.id,
        );
      }
      if (!replyTo) {
        res.status(400).json({
          error: {
            type: 'invalid_request_error',
            code: 'invalid_reply_target',
            param: 'replyTo',
            message: 'Select a message in this conversation to reply to.',
          },
        });
        return;
      }
    }

    /**
     * An edit of a question, or asking for an answer again, names the person's message it replaces
     * from (`truncateFrom`). The rows it replaces are read now, when the turn is accepted, so nothing
     * stored while it runs is among them, and are removed only in the transaction that stores the
     * turn (`conversation-saver.ts`). Nothing else removes a message.
     */
    let cut: readonly string[] | undefined;
    if (guarded) {
      // After the receipt, which names the request as it was sent: the history is the server's own.
      if (!(await loadGuardedHistory(req, res, guarded))) return;
      cut = guarded.cut;
    } else if (req.body?.truncateFrom !== undefined) {
      const from = usableMessageId(req.body.truncateFrom);
      if (from === undefined) {
        res.status(400).json({
          error: {
            type: 'invalid_request_error',
            code: 'invalid_request',
            param: 'truncateFrom',
            message: '"truncateFrom" must be a non-empty string of at most 128 characters.',
          },
        });
        return;
      }
      if (req.user?.id && !req.serviceApp && typeof req.body.conversationId === 'string') {
        // The ids the client's history holds: an agent's own message it never saw is not its to replace.
        const held = new Set<string>(
          (Array.isArray(req.body.messages) ? req.body.messages : []).flatMap(
            (message: unknown) => {
              const id = (message as { id?: unknown } | null)?.id;
              return typeof id === 'string' ? [id] : [];
            },
          ),
        );
        cut = await messagesFrom(getDb(), req.user.id, req.body.conversationId, from, held);
      }
    }

    if (req.body?.stream === true) deltas = coalesceDeltas(res);

    // This is the conversation's newest turn: one waiting out a usage limit there is not answered.
    if (req.user?.id && !req.serviceApp && typeof req.body?.conversationId === 'string') {
      await releaseUsageLimitWait(req.user.id, req.body.conversationId);
    }

    /**
     * A GROUP conversation is answered by its members, not by Alia, in a room that outlives this
     * request (`lib/chat/room`, ADR 0025): this request stores the person's message, queues the
     * first step and forwards the room's events until it becomes idle. It is served before
     * anything is reserved for a turn of hers: each member reserves and settles its own. Only the
     * person's own session can talk to a group.
     */
    if (
      req.user?.id &&
      !req.serviceApp &&
      typeof req.body?.conversationId === 'string' &&
      req.body.conversationId !== ''
    ) {
      // A conversation between gemies is theirs: the person reads it and never writes in it (ADR 0042).
      if (await isGemieConversation(getDb(), req.user.id, req.body.conversationId)) {
        res.status(403).json({
          error: {
            code: 'conversation_between_gemies',
            message: 'This conversation is between gemies; it can only be read.',
          },
        });
        return;
      }
      const members = await listGroupMembers(getDb(), req.user.id, req.body.conversationId);
      if (members.length > 0) {
        const outcome = await serveGroupTurn({
          req,
          res,
          sse,
          userId: req.user.id,
          conversationId: req.body.conversationId,
          memberAgentIds: members,
          ...(replyTo && { replyTo }),
          ...(cut && { cut }),
          requestId,
          startedAt: requestStartTime,
          signal: providerAbort.signal,
        });
        // Deliberate silence is a completed turn. Any room failure stays typed, even after partial output.
        if (outcome?.status === 'failed') {
          failTurn(
            new AliaError({
              code: AliaErrorCode.EMPTY_RESPONSE,
              message: 'The group could not complete this turn',
              retryable: true,
              reason: 'provider_unavailable',
            }),
          );
        }
        completed = outcome !== null && outcome.status !== 'failed';
        return;
      }
    }

    const ctx = await buildChatRequestContext(
      req,
      res,
      sse,
      globalTimer,
      requestId,
      providerAbort.signal,
      guarded?.ownerId,
    );
    if (!ctx) return; // response already written (validation error or gate rejection)

    const {
      body,
      messages,
      conversationId,
      assistantMessageId,
      reasoningEffort,
      responseMode,
      host,
      personalization,
      deepResearch,
      webSearch,
      mcpServerId,
      includeUsage,
      isDirectUserSession,
      personPresent,
      requestedModel,
      clientContext,
      surface,
      isLocalRuntime,
      userMemory,
      oxyUser,
      skills,
      linkedAgent,
    } = ctx;
    state.creditReservation = ctx.creditReservation;
    providerAbort.signal.throwIfAborted();
    state.resolved = ctx.resolved;
    state.modelId = ctx.modelId;
    const { autonomyRuntime } = ctx;

    if (guarded) {
      if (supportTenantGrant(linkedAgent.capabilityGrants) !== guarded.tenant.id) {
        throw new Error('The guarded turn’s gemie does not hold its tenant’s support grant');
      }
      await auditGuardedTurn(guarded);
      await titleGuardedConversation(guarded, body.stream ? res : null);
      const answer = await screenGuardedTurn(
        guarded,
        getAIModel(ctx.resolved, 'chat', req.user?.id),
        providerAbort.signal,
      );
      providerAbort.signal.throwIfAborted();
      if (answer !== null) {
        clearTimeout(globalTimer);
        await serveGuardedAnswer({
          answer,
          turn: guarded,
          res,
          sse,
          requestId,
          modelId: state.modelId,
          stream: body.stream === true,
          beforeFinish: observation?.beginFinish,
          lifecycle: {
            userId: guarded.ownerId,
            conversationId,
            assistantMessageId,
            cut: guarded.cut,
            messages,
            modelId: state.modelId,
            requestedModel,
            reasoningEffort: null,
            creditReservation: null,
            tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
            requestStartTime,
            autonomyRuntime: null,
            agentId: linkedAgent._id,
            personalization: false,
            guarded: true,
          },
        });
        completed = true;
        return;
      }
    }

    // A gemie whose work runs as sessions is always on its agent runtime: every
    // chat turn is a turn of its durable thread. A standing-authority gemie
    // (Alia) has no session. There is no client mode switch and, critically, no
    // second paid session launched beside this turn.
    const agentRuntimeEnabled = linkedAgent.taskAuthority === 'session';
    /**
     * The person in this turn, when they are present: their own session, or a channel that verified
     * it is them (a gemie bot's person, ADR 0037 amendment). Their turn is the same turn wherever it
     * came from; Gemies acts for them on its own first-party authority (oxy ADR 0066).
     */
    const presentPersonId = personPresent
      ? (req.user?.id ?? req.channelContext?.accountId)
      : undefined;

    // The correlation record for this turn, before the first branch below can
    // take a request somewhere else. `kaana` is null because Alia serves this
    // in process; `kaanaCorrelationOf(event)` fills it the day workstream 8
    // wires the client in.
    recordInferenceCorrelation({
      conversationId: conversationId ?? null,
      runId: requestId,
      kaana: null,
    });

    // The person is out of credits and Gemies is answering on a lighter model: told before the
    // first token, so the app can say so while the answer streams (`alia.credits_fallback`).
    if (ctx.creditsFallback) {
      if (body.stream) {
        sse.ensureHeaders();
        res.write(
          `event: alia.credits_fallback\ndata: ${JSON.stringify({
            eventVersion: 1,
            ...CREDITS_FALLBACK_SIGNAL,
          })}\n\n`,
        );
      } else {
        res.setHeader('X-Gemies-Credits-Fallback', CREDITS_FALLBACK_SIGNAL.reason);
      }
    }

    // ── Deep Research Mode ──
    if (deepResearch && req.user?.id) {
      const research = await handleDeepResearch({
        res,
        requestId,
        modelId: state.modelId,
        userId: req.user.id,
        conversationId,
        agentId: linkedAgent._id,
        assistantMessageId,
        ...(replyTo && { replyTo }),
        ...(cut && { cut }),
        ...(host === undefined ? {} : { originApp: host.app }),
        messages,
        creditReservation: state.creditReservation,
        autonomyRuntime,
        requestStartTime,
        globalTimer,
        signal: req.socket.destroyed ? AbortSignal.abort() : providerAbort.signal,
        beforeFinish: observation?.beginFinish,
        settlement: state,
        onInferenceAttempt: state.inferenceAttemptKeys
          ? async (key, phase) => {
              await recordChatInferenceAttempt(state.creditReservation, key, phase, 0);
              if (phase === 'prepared') state.inferenceAttemptKeys?.add(key);
              else state.inferenceAttemptKeys?.delete(key);
            }
          : undefined,
      });
      if (research !== 'skipped') {
        completed = research === 'completed' && !providerAbort.signal.aborted;
        return;
      }
    }

    if (isDirectUserSession && req.user?.id) {
      limited = {
        oxyUserId: req.user.id,
        conversationId,
        agentId: linkedAgent._id,
        assistantMessageId,
        messages,
      };
    }

    // The turn's attachments: the gates of a gemie it writes to apply to them (`sendMessage`).
    const turnAttachments = ctx.featureUses.filter((use) => isAttachmentFeature(use.feature));
    const owner = turnOwnerId(req);
    const replyChannel = conversationId ? approvalReplyChannel(req, conversationId) : undefined;
    const userMessages = messages.filter((message) => message.role === 'user');
    const latest = userMessages.at(-1);
    if (latest && owner && conversationId && (isDirectUserSession || replyChannel)) {
      const requestText =
        typeof latest.content === 'string'
          ? latest.content
          : (latest.content
              ?.filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('\n') ?? '');
      approvalGate = chatActionApprovalGate(linkedAgent, owner, requestText, {
        conversationId,
        // Older clients omit IDs. The user-message history stays stable on regeneration.
        requestIdentity: usableMessageId(latest.id) ?? userMessages,
        replyChannel,
        attachments: turnAttachments,
        assistantMessageId,
        surfaceApplicationId: ctx.surfaceApplicationId,
        mcpServerId: mcpServerId ?? undefined,
      });
    }

    if (agentRuntimeEnabled && presentPersonId) {
      const lastUserMessage = latest;
      const task =
        typeof lastUserMessage?.content === 'string'
          ? lastUserMessage.content
          : Array.isArray(lastUserMessage?.content)
            ? lastUserMessage.content
                .filter((part): part is { type: 'text'; text: string } =>
                  Boolean(
                    part &&
                      typeof part === 'object' &&
                      part.type === 'text' &&
                      typeof part.text === 'string',
                  ),
                )
                .map((part) => part.text)
                .join('\n')
            : 'Continue the agent thread';
      coordinatedTurn = await AgentTurnCoordinator.begin({
        agent: linkedAgent,
        oxyUserId: presentPersonId,
        conversationId,
        approvalScope: approvalGate?.descendantScope,
        task,
      });
      if (body.stream) {
        sse.ensureHeaders();
        res.write(
          `event: alia.agent_turn\ndata: ${JSON.stringify({
            eventVersion: 1,
            turnId: coordinatedTurn.id,
            agentId: linkedAgent._id,
            conversationId: conversationId ?? null,
          })}\n\n`,
        );
      }
    }

    // "Pepe is typing…" on the person's other surfaces while this turn runs (`docs/realtime.mdx`);
    // the device that sent it reads the turn itself from this stream. Ended in `finally`. A channel
    // turn (a gemie bot's person, a connected account) shows it in the app too.
    const activityOwner = guarded ? req.user?.id : turnOwnerId(req);
    if (activityOwner && conversationId) {
      activity = startActorActivity({
        oxyUserId: activityOwner,
        conversationId,
        agentId: linkedAgent._id,
        name: agentPromptName(linkedAgent),
      });
      activity.set('thinking');
    }

    // An external agent (ADR 0030) answers from the person's own machine: no tools of ours, no
    // system prompt, no model. The reservation stays unsettled, so the release point refunds it.
    const reactionContext =
      req.user?.id && isDirectUserSession && conversationId
        ? await conversationReactionContext(req.user.id, conversationId)
        : '';
    if (
      agentRuntimeEnabled &&
      req.user?.id &&
      isDirectUserSession &&
      (await isExternalAgent(linkedAgent._id))
    ) {
      clearTimeout(globalTimer);
      if (controlIdentity) {
        // Its own deadline, not the hosted request's 80 s, plus time to store the answer.
        await chatTurnControl().repository.extend(
          controlIdentity,
          requestId,
          EXTERNAL_TURN_TIMEOUT_MS + 60_000,
        );
      }
      let externalFailure: string | undefined;
      const answered = await serveExternalDirectTurn({
        onFailure: (message) => {
          externalFailure = message;
        },
        reactionContext,
        ...(activity === undefined ? {} : { activity }),
        req,
        res,
        sse,
        requestId,
        modelId: state.modelId,
        stream: Boolean(body.stream),
        ...(usesReplyBubbles(body) && { replyLayout: 'bubbles' }),
        agentId: linkedAgent._id,
        messages: withMessageReply(messages, replyTo),
        signal: providerAbort.signal,
        lifecycle: {
          userId: req.user.id,
          conversationId,
          assistantMessageId,
          ...(replyTo && { replyTo }),
          ...(cut && { cut }),
          messages,
          modelId: state.modelId,
          requestedModel,
          reasoningEffort,
          creditReservation: null,
          tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
          requestStartTime,
          autonomyRuntime,
          agentId: linkedAgent._id,
          gemieMemoryTurn: linkedAgent.memoryStore === 'gemie',
          ...(personalization ? {} : { personalization: false as const }),
          ...(host === undefined ? {} : { originApp: host.app }),
        },
        beforeFinish: observation?.beginFinish,
      });
      if (answered) {
        completed = true;
        await coordinatedTurn?.complete();
      } else {
        await coordinatedTurn?.fail(
          new Error(externalFailure ?? 'The external agent did not answer'),
        );
      }
      coordinatedTurn = null;
      return;
    }

    // Assemble all tools via the unified pipeline
    const sseEmitter = createResponseSSEEmitter(res, sse.ensureHeaders);
    let assembled: Awaited<ReturnType<typeof ToolPipeline.forUser>>;
    try {
      assembled = req.machineCredential
        ? ToolPipeline.forMachineTurn()
        : await ToolPipeline.forUser({
            userId: req.user?.id ?? req.channelContext?.accountId ?? '',
            accessToken: req.accessToken,
            approvalGate,
            isDirectSession: isDirectUserSession,
            pairedPhones: body.pairedPhones === true && isDirectUserSession && !req.channelContext,
            personPresent,
            // A session acts for the person holding it, and a verified channel for its person; an
            // API key does not.
            actsForPerson: isDirectUserSession || req.channelContext !== undefined,
            // The app the person is in (ADR 0021), for `sendMessage` and `searchAgents`.
            surfaceApplicationId: ctx.surfaceApplicationId,
            // A gemie that writes to another continues in this chat when it answers (ADR 0042):
            // wherever the person is the one talking to it — the app, or their gemie's Telegram bot
            // — and never for a contact, who is not the person it works for.
            ...(conversationId && personPresent ? { gemieChat: conversationId } : {}),
            requestId,
            // Where a task this turn creates delivers what it finds (`automation-create.ts`).
            ...(conversationId ? { conversationId } : {}),
            // The tools this conversation already used stay loaded (`lib/tool-budget.ts`).
            priorToolCalls: priorToolCallsOf(messages),
            // The tool definitions' share of the request is the model's (`request-budget.ts`).
            inputLimits: ctx.resolved.catalogue,
            editorToolDefinitions: body.tools,
            ...(host ? { host } : {}),
            ...(controlIdentity
              ? { hostTurn: { turn: controlIdentity, results: hostResultWaiter() } }
              : {}),
            personalization,
            ...(guarded ? { support: guardedToolContext(guarded, body.stream ? res : null) } : {}),
            attachments: turnAttachments,
            sseEmitter,
            webSearch,
            mcpServerId,
            isLocalRuntime,
            toolsEnabled: ctx.toolsEnabled,
            agent: linkedAgent,
            skills,
            runtime: coordinatedTurn?.runtime,
          });
    } catch (error: unknown) {
      /**
       * The turn cannot be served without dropping tools somebody explicitly
       * asked for — the client's own, or the apps the person picked — beyond
       * what one request can carry. That is the caller's request to change, so
       * it is a typed 400 naming what did not fit, not a provider failure.
       */
      if (!(error instanceof ToolLimitExceededError)) throw error;
      clearTimeout(globalTimer);
      const refusal = {
        message: error.message,
        type: 'invalid_request_error',
        param: 'tools',
        code: 'invalid_request',
      };
      if (sse.sent) {
        sse.writeError(refusal);
      } else {
        res.status(400).json({ error: refusal });
      }
      await coordinatedTurn?.fail(error);
      coordinatedTurn = null;
      return;
    }
    const {
      tools: allTools,
      toolNameMapping,
      routing: toolRouting,
      appCatalogPrompt,
      activeToolNames,
    } = assembled;

    // Log tool schemas for debugging
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      log.v1.info({ toolCount: body.tools.length }, 'Received tools from client');
    }

    // Build complete system message via SystemPromptBuilder, measured for the
    // context-window breakdown below.
    const systemPrompt = await SystemPromptBuilder.buildMeasured({
      surface,
      model: ctx.resolved.catalogue,
      clientContext,
      isDirectUserSession,
      personPresent,
      userId: guarded ? undefined : (presentPersonId ?? req.user?.id),
      oxyUser,
      userMemory,
      personalization,
      skills,
      linkedAgent: guarded ? await supportAgentForTurn(guarded, linkedAgent) : linkedAgent,
      autonomyRuntime,
      responseMode,
      appCatalog: appCatalogPrompt,
      toolNames: Object.keys(allTools ?? {}),
      askUserQuestion: Boolean(allTools?.[ASK_USER_QUESTION_TOOL]),
    });
    const systemMessage = systemPrompt.text + reactionContext;

    // Replace or inject system message. A turn Gemies pays for reads only the latest exchange.
    const quotedMessages = withMessageReply(messages, replyTo);
    const rawMessages = ctx.creditsFallback
      ? boundFallbackHistory(quotedMessages, CREDITS_FALLBACK_LIMITS.historyMessages)
      : [...quotedMessages];
    if (rawMessages.length === 0 || rawMessages[0].role !== 'system') {
      // No system message, add ours at the start
      rawMessages.unshift({ role: 'system', content: systemMessage });
    } else {
      // Replace client's system message with our complete one (which already includes client context)
      rawMessages[0] = { role: 'system', content: systemMessage };
    }

    // Estimate system prompt tokens (for credit calculation)
    const systemPromptTokens = estimateMessageTokens('system', systemMessage);

    // Convert OpenAI-format messages to AI SDK format (handles tool messages, and
    // puts each attached document's content where its `file` part was), and give
    // each host action the app reported its real outcome (`lib/host-tools.ts`).
    const convertedMessages = applyHostOutcomes(
      convertToAISDKMessages(rawMessages, toolNameMapping, ctx.files, {
        earlierFilesInWords: ctx.earlierFilesInWords,
      }),
      host?.outcomes,
    );
    if (host?.outcomes?.length && conversationId && req.user?.id) {
      const userId = req.user.id;
      void recordToolResults(
        getDb(),
        userId,
        conversationId,
        new Map(host.outcomes.map((outcome) => [outcome.toolCallId, hostOutcomeResult(outcome)])),
      ).catch((err: unknown) =>
        log.v1.warn({ err, conversationId }, 'Could not store host action outcomes'),
      );
    }

    // Tool results are already bounded by the assembler (`lib/tool-pipeline.ts`).
    const truncatedTools = allTools;
    const initialActiveTools = activeToolNames();
    log.v1.info(
      {
        toolNames: initialActiveTools,
        toolCount: initialActiveTools.length,
        registeredToolCount: Object.keys(truncatedTools).length,
      },
      'Tools passed to model',
    );

    /**
     * What this turn puts in the context window, by category, for the app's
     * context card (`lib/chat/context-breakdown.ts`). Streaming turns only —
     * the app's — and never at the turn's expense: a measurement that fails is
     * a card that does not update.
     */
    if (body.stream === true && state.resolved && !guarded) {
      try {
        const breakdown = measureContext({
          systemPrompt,
          // What the first step SENDS, which is what occupies the window.
          tools: Object.fromEntries(initialActiveTools.map((name) => [name, allTools[name]])),
          messages,
          maxContextTokens: state.resolved.catalogue?.contextWindow ?? null,
        });
        sse.ensureHeaders();
        res.write(
          `event: alia.context\ndata: ${JSON.stringify({ eventVersion: 1, conversationId: conversationId ?? null, ...breakdown })}\n\n`,
        );
      } catch (error) {
        log.v1.warn({ err: error }, 'Context breakdown not sent');
      }
    }

    // Record agent.start for observability
    recordEvent({
      type: 'agent.start',
      timestamp: requestStartTime,
      modelId: state.modelId,
      provider: state.resolved?.provider,
    });

    // Plan previews are now AI-generated via the planPreview tool (not autonomy runtime)

    // Provider fallback retry loop — re-resolve, build config, stream/non-stream, classify + retry
    const loopResult = await runProviderLoop({
      skills,
      req,
      res,
      sse,
      requestId,
      requestStartTime,
      globalTimer,
      globalTimeoutMs: GLOBAL_TIMEOUT_MS,
      providerAbort,
      beforeFinish: observation?.beginFinish,
      agentId: linkedAgent._id,
      gemieMemoryTurn: linkedAgent.memoryStore === 'gemie',
      ...(personalization ? {} : { personalization: false }),
      state,
      body,
      messages,
      conversationId,
      assistantMessageId,
      ...(replyTo && { replyTo }),
      ...(cut && { cut }),
      ...(host === undefined ? {} : { originApp: host.app }),
      stepBounds: guarded
        ? guardedStepBounds(guarded.limits)
        : turnStepBounds(hostAwaitsResults(host)),
      ...(guarded ? { guarded: { wrapModel: guarded.meter.wrap } } : {}),
      ...(activity === undefined ? {} : { activity }),
      reasoningEffort,
      convertedMessages,
      truncatedTools,
      toolRouting,
      approvalGate,
      toolNameMapping,
      systemPromptTokens,
      requestedModel,
      autonomyRuntime,
      includeUsage,
      inferenceServiceToken: ctx.inferenceServiceToken,
      beforeStreamClose: coordinatedTurn
        ? async () => {
            await coordinatedTurn?.complete();
            coordinatedTurn = null;
          }
        : undefined,
    });

    if (loopResult.status === 'completed') {
      completed = true;
      // Streaming settles before [DONE] and clears the handle. Non-streaming
      // has no client-side send race, so it is completed here as before.
      await coordinatedTurn?.complete();
      return;
    }

    // ── NO RESPONSE: THE TURN FAILED BEFORE ANY OUTPUT ──
    // Kaana's routing and retries are exhausted, the time budget ran out, or
    // the failure is terminal. The caller gets the typed failure, never a
    // stand-in answer; nothing was saved, and the release point refunds.
    log.v1.warn(
      {
        attempts: loopResult.attemptedProviders,
        model: requestedModel,
        failureCode: loopResult.error.code,
        oxyCode: loopResult.error.oxy?.code,
        oxyRequestId: loopResult.error.oxy?.requestId,
        oxyStatus: loopResult.error.oxy?.status,
        reference: requestId,
      },
      'Inference failed before any output, answering with a typed error',
    );
    clearTimeout(globalTimer);
    failTurn(
      loopResult.error,
      await noteProviderLimit(loopResult.error, {
        stream: body.stream === true,
        deepResearch: false,
        voice: responseMode === 'voice',
        personalization,
        boundToRequest:
          host !== undefined ||
          Boolean(mcpServerId) ||
          (Array.isArray(body.skillIds) && body.skillIds.length > 0) ||
          Array.isArray(body.tools) ||
          ctx.creditsFallback,
      }),
    );
    await coordinatedTurn?.fail(new Error('All inference attempts were exhausted'));
    return; // Handled — do not fall to outer catch
  } catch (e: unknown) {
    clearTimeout(globalTimer);
    log.v1.error({ err: e }, 'Request error');
    if (coordinatedTurn) {
      try {
        await coordinatedTurn.fail(e);
      } catch (settleError) {
        log.v1.warn(
          { err: settleError, turnId: coordinatedTurn.id },
          'Failed to settle agent turn',
        );
      }
    }

    // Record agent.end for observability (error path)
    recordEvent({
      type: 'agent.end',
      timestamp: Date.now(),
      durationMs: Date.now() - requestStartTime,
      error: (e as Error)?.message,
    });

    // CRITICAL: Translate error to remove provider information!
    const { toAliaError } = await import('../../lib/errors/index.js');
    const aliaError = toAliaError(e, {
      provider: state.resolved?.provider,
      model: state.resolved?.modelId,
    });

    // Most often an upstream error after text or tools were already streamed.
    // Nothing was saved and nothing is charged: the release point below
    // refunds the reservation.
    if (
      providerAbort.signal.reason instanceof TurnControlError &&
      providerAbort.signal.reason.code === 'turn_cancelled'
    ) {
      if (!res.writableEnded) {
        const error = {
          code: 'turn_cancelled',
          message: 'Generation stopped',
          type: 'cancelled',
          retryable: false,
        };
        if (res.headersSent) sse.writeError(error);
        else res.status(409).json({ error });
      }
    } else {
      // Output may already be out: the reset time is told, and the turn is not run again.
      failTurn(aliaError, await noteProviderLimit(e));
    }
  } finally {
    // Whatever path ended the request, nothing keeps writing to its response.
    sse.stopKeepAlive();
    activity?.end();
    await releaseActivity?.().catch(() =>
      log.v1.warn({ requestId }, 'Conversation activity cleanup failed'),
    );
    clearTimeout(globalTimer);
    observation?.stop();
    if (approvalGate?.stopped) {
      await approvalGate
        .park()
        .then(() => {
          void wakeActionApprovals();
        })
        .catch((err: unknown) =>
          log.v1.warn({ err, requestId }, 'Could not park the approval origin'),
        );
    }
    if (controlIdentity) {
      await chatTurnControl()
        .repository.finish(controlIdentity, requestId, completed)
        .catch((err: unknown) => {
          log.v1.warn({ err, requestId }, 'Turn control finalization failed');
        });
    }
    deltas?.flush();
    // Never rejects (a failed write is logged and dropped), so it runs beside the settlement below.
    void replayLog?.close(completed);
    /**
     * The one place a reservation is released.
     *
     * `reserveCredits` DEBITS on the way in, so every exit that neither charged
     * nor refunded left the person one credit poorer for an answer they never
     * got — the 80s timeout and the catch above both did, each having simply
     * forgotten. Releasing here means the next exit path cannot forget.
     */
    if (state.creditReservation && !state.creditsSettled && state.inferenceAttemptKeys?.size) {
      // The durable intent was written before dispatch. Lost metadata or a 404
      // cannot justify a refund; the existing ledger's worker will reconcile.
      await requestCreditReconciliation(state.creditReservation).catch((err: unknown) => {
        log.v1.warn(
          { err, requestId },
          'Credit reconciliation remains scheduled after interruption',
        );
      });
    } else if (state.creditReservation && !state.creditsSettled) {
      state.creditsSettled = true;
      await safeRefund(state.creditReservation, 'request ended without charging');
    }
    if (state.creditReservation?.operationId && state.creditsSettled) {
      await retireTerminalCreditReconciliation(state.creditReservation.operationId).catch(
        (err: unknown) => {
          log.v1.warn({ err, requestId }, 'Terminal credit scheduling cleanup failed');
        },
      );
    }
    // The turn's own span: a stream answers 200 whether or not the turn it carries failed.
    const errorCode = traceOf(res)?.errorCode;
    turnSpan.end({
      outcome: completed ? 'completed' : errorCode === undefined ? 'incomplete' : 'failed',
      ...(errorCode === undefined ? {} : { errorCode }),
    });
  }
};

router.post('/', handleChatCompletions);

/**
 * GET /v1/chat/completions
 * Health check and stats endpoint
 */
router.get('/', async (_req: Request, res: Response) => {
  res.json({
    status: '🟢 Online',
    service: 'Alia AI Agent System',
    endpoint: '/v1/chat/completions',
  });
});

export default router;
