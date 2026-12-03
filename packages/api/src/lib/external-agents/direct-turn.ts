import type { Request, Response } from 'express';
import { makeChunk, writeContentChunk, writeStopChunk } from '../streaming-helpers.js';
import {
  EXTERNAL_CHECKPOINT_TOOL,
  type ExternalActivity,
  type ExternalCheckpoint,
} from '../../domain/external-agent.js';
import { buildCompletionResponse } from '../chat/response-shapes.js';
import type { SSEWriter } from '../chat/sse-writer.js';
import { saveConversationResult, type LifecycleContext } from '../chat-lifecycle.js';
import { getDb } from '../../db/index.js';
import { findExternalSession } from '../../db/agents/externalAgentRepository.js';
import { externalHistoryOf } from './history.js';
import { runExternalAgentTurn } from './turn.js';
import { type ApprovalStreamEvent, createTurnApprovals } from './turn-approvals.js';
import type { ActorActivity } from '../realtime/activity.js';
import { signalStepOutput } from '../realtime/publish.js';
import { StepOutputs } from './step-output.js';

/**
 * The id an external agent's step is stored under: the CLI's own id with this prefix. The client
 * recognises a work-log step by it (`@gemies/sdk` `EXTERNAL_STEP_PREFIX`), so it never changes.
 */
export const EXTERNAL_STEP_PREFIX = 'ext_';

/** A tool the CLI used, as the conversation keeps it (`saveConversation`'s tool invocations). */
interface StoredToolInvocation {
  toolCallId: string;
  toolName: string;
  state: 'call' | 'result';
  args?: unknown;
  result?: unknown;
}

/**
 * Serves a direct (1:1) chat turn with an external agent (ADR 0030): the same OpenAI-shaped stream
 * the app already renders, with the deltas coming from the person's daemon instead of a model.
 *
 * Nothing is charged — the caller leaves the credit reservation unsettled and the handler's release
 * point refunds it. Returns true when an answer was delivered and stored.
 */
export async function serveExternalDirectTurn(input: {
  req: Request;
  res: Response;
  sse: SSEWriter;
  requestId: string;
  modelId: string;
  stream: boolean;
  replyLayout?: 'bubbles';
  agentId: string;
  messages: readonly { role: string; content?: unknown }[];
  lifecycle: LifecycleContext;
  signal: AbortSignal;
  /** Called once, just before the stream ends, to settle the coordinated agent turn. */
  beforeFinish?: () => Promise<void>;
  /** Server-loaded observations, encoded in the existing external task interface. */
  reactionContext?: string;
  /** Called with the reason when no answer was delivered (offline, a folder the computer refuses…). */
  onFailure?: (message: string) => void;
  /** What the person's other surfaces show while the agent answers (`lib/realtime/activity.ts`). */
  activity?: ActorActivity;
}): Promise<boolean> {
  const { res, sse, requestId, modelId } = input;
  const { task, history } = externalHistoryOf(input.messages);

  if (input.stream) {
    sse.ensureHeaders();
    sse.startKeepAlive();
    res.write(
      `data: ${JSON.stringify(makeChunk(requestId, modelId, [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }]))}\n\n`,
    );
  }

  // A session opened from the app names the folder it works in (ADR 0043).
  const session = input.lifecycle.conversationId
    ? await findExternalSession(getDb(), {
        conversationId: input.lifecycle.conversationId,
        agentId: input.agentId,
      })
    : undefined;

  // What the CLI does on the way is shown the way any tool's work is: a call, then its result: what it
  // acts on (a path, a command), how long it took, what a command printed (bounded, `StepOutputs`)
  // and, for an edit, the patch of each file it changed (`file-changes.ts`). The conversation's own
  // SSE carries the result; a person who opens a running command in the thread follows its output on
  // the step's topic (`step.output`) instead, so a collapsed step costs nothing but its status.
  const toolInvocations: StoredToolInvocation[] = [];
  const startedAt = new Map<string, number>();
  const { userId, conversationId } = input.lifecycle;
  const outputs = new StepOutputs({
    ...(userId && conversationId
      ? {
          publish: (id, snapshot) =>
            signalStepOutput(userId, conversationId, `${EXTERNAL_STEP_PREFIX}${id}`, snapshot),
        }
      : {}),
  });
  let toolIndex = 0;
  /** A step of the turn, as a tool call: stored with the answer and written on its stream. */
  const openStep = (
    toolCallId: string,
    toolName: string,
    args: Record<string, unknown>,
  ): StoredToolInvocation => {
    const invocation: StoredToolInvocation = { toolCallId, toolName, state: 'call', args };
    toolInvocations.push(invocation);
    if (input.stream && !res.writableEnded) {
      res.write(
        `data: ${JSON.stringify(
          makeChunk(requestId, modelId, [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: toolIndex++,
                    id: toolCallId,
                    type: 'function',
                    function: { name: toolName, arguments: JSON.stringify(args) },
                  },
                ],
              },
              finish_reason: null,
            },
          ]),
        )}\n\n`,
      );
    }
    return invocation;
  };
  const closeStep = (invocation: StoredToolInvocation, output: Record<string, unknown>): void => {
    invocation.state = 'result';
    invocation.result = output;
    if (input.stream && !res.writableEnded) {
      res.write(
        `event: alia.tool_result\ndata: ${JSON.stringify({
          eventVersion: 1,
          tool_call_id: invocation.toolCallId,
          name: invocation.toolName,
          output,
        })}\n\n`,
      );
    }
  };
  const onActivity = (activity: ExternalActivity): void => {
    input.activity?.set('tool', activity.tool);
    const toolCallId = `${EXTERNAL_STEP_PREFIX}${activity.id}`;
    let invocation = toolInvocations.find((t) => t.toolCallId === toolCallId);
    if (!invocation) {
      const now = Date.now();
      startedAt.set(activity.id, now);
      invocation = openStep(toolCallId, activity.tool, {
        ...(activity.summary ? { summary: activity.summary } : {}),
        startedAt: new Date(now).toISOString(),
      });
    }
    if (activity.outputDelta) outputs.append(activity.id, activity.outputDelta);
    if (activity.output) outputs.replace(activity.id, activity.output);
    if (activity.status === 'running') return;
    const settled = outputs.settle(activity.id);
    const began = startedAt.get(activity.id);
    closeStep(invocation, {
      status: activity.status,
      ...(activity.summary ? { summary: activity.summary } : {}),
      ...(activity.changes ? { changes: activity.changes } : {}),
      ...(began === undefined ? {} : { durationMs: Math.max(0, Date.now() - began) }),
      ...(activity.exitCode === undefined ? {} : { exitCode: activity.exitCode }),
      ...(settled
        ? { output: settled.text, ...(settled.truncated ? { outputTruncated: true } : {}) }
        : {}),
    });
  };

  // What the turn changed, kept as one more step: the thread draws its files and their diffs from
  // it, and names the checkpoint a revert goes back before (ADR 0052).
  const onCheckpoint = (checkpoint: ExternalCheckpoint): void => {
    const step = openStep(
      `${EXTERNAL_STEP_PREFIX}checkpoint_${checkpoint.id}`,
      EXTERNAL_CHECKPOINT_TOOL,
      {},
    );
    closeStep(step, {
      status: 'done',
      checkpointId: checkpoint.id,
      agentId: input.agentId,
      files: checkpoint.files,
      changes: checkpoint.changes,
    });
  };

  // The CLI asking the person for permission, and that question closing: named events the
  // conversation turns into a card the person answers (`POST /agents/external/:id/approvals/:request`).
  // A question the person already allowed for the session is answered without being shown as open.
  const emitApproval = (event: ApprovalStreamEvent): void => {
    if (res.writableEnded) return;
    if (event.kind === 'request') {
      res.write(
        `event: alia.cli_permission_request\ndata: ${JSON.stringify({
          eventVersion: 1,
          requestId: event.requestId,
          agentId: input.agentId,
          tool: event.tool,
          ...(event.summary ? { summary: event.summary } : {}),
          expiresAt: event.expiresAt,
          options: event.options,
        })}\n\n`,
      );
      return;
    }
    res.write(
      `event: alia.cli_permission_resolved\ndata: ${JSON.stringify({
        eventVersion: 1,
        requestId: event.requestId,
        decision: event.outcome,
        ...(event.auto ? { auto: true } : {}),
      })}\n\n`,
    );
  };
  const approvals =
    input.stream && input.lifecycle.userId
      ? createTurnApprovals(
          {
            agentId: input.agentId,
            ownerOxyUserId: input.lifecycle.userId,
            ...(input.lifecycle.conversationId
              ? { conversationId: input.lifecycle.conversationId }
              : {}),
            turnId: requestId,
            emit: emitApproval,
          },
          {
            db: getDb(),
            answer: (agentId, approvalId, answer) =>
              void import('./relay.js').then((relay) =>
                relay.answerExternalApproval(agentId, approvalId, answer),
              ),
          },
        )
      : undefined;

  const result = await runExternalAgentTurn({
    agentId: input.agentId,
    task: input.reactionContext ? `${task}\n\n${input.reactionContext}` : task,
    history,
    ...(input.replyLayout && { replyLayout: input.replyLayout }),
    ...(input.lifecycle.conversationId ? { threadKey: input.lifecycle.conversationId } : {}),
    ...(session ? { cwd: session.cwd } : {}),
    ...(session?.cliSessionId ? { resumeId: session.cliSessionId } : {}),
    signal: input.signal,
    onActivity,
    onCheckpoint,
    ...(approvals ? { onApproval: approvals.onApproval } : {}),
    ...(input.stream
      ? {
          onTextDelta: (text: string) => {
            input.activity?.set('writing');
            if (res.writableEnded) return;
            writeContentChunk(res, requestId, modelId, text);
          },
        }
      : {}),
  });
  // However the turn ended (answered, stopped, failed, its daemon gone), no question stays open.
  await approvals?.close();
  sse.stopKeepAlive();
  outputs.close();
  // A Stop is not the agent failing: the route ends the stream as stopped, as for any other turn.
  input.signal.throwIfAborted();

  if (result.error !== undefined || result.response.trim() === '') {
    const reason = result.error ?? 'The external agent returned no answer';
    input.onFailure?.(reason);
    const error = {
      message: reason,
      type: 'server_error',
      code: 'agent_unavailable',
      retryable: true,
    };
    if (sse.sent) sse.writeError(error);
    else res.status(503).json({ error });
    return false;
  }

  await input.beforeFinish?.();
  await saveConversationResult(
    input.lifecycle,
    result.response,
    toolInvocations.length > 0 ? toolInvocations : undefined,
  );

  if (input.stream) {
    writeStopChunk(res, requestId, modelId);
    sse.done();
  } else {
    res.json(
      buildCompletionResponse({
        requestId,
        model: modelId,
        content: result.response,
        finishReason: 'stop',
        toolCalls: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        aliaUsage: {
          system_prompt_tokens: 0,
          billable_tokens: 0,
          credits_charged: 0,
          credits_remaining: 0,
          credit_warning: null,
        },
      }),
    );
  }
  return true;
}
