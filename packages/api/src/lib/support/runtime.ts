/**
 * One support turn: the model, the tools and the bounds they run under.
 *
 * The assistant is the tenant's support gemie (`SUPPORT_GEMIE_NAME`). Its tools are the knowledge
 * search and the human handoff; the account tools exist only for a tenant that turns them on.
 *
 * This is NOT `handleChatCompletions` and must not become a second mount of it: that handler is
 * authenticated and metered per account (ADR 0004, `routes/__tests__/inference-boundary.test.ts`),
 * and support's signed-out visitors are neither. This is a small loop of its own, on the same
 * Kaana model adapter, with every bound set by the tenant: how many messages it reads, how many
 * steps it takes, how many tokens it may write in total.
 */
import { type ModelMessage, stepCountIs, streamText } from 'ai';
import { KaanaError } from '@kaana.ai/sdk';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import { awaitingApproval } from '../../domain/action-approval.js';
import { log } from '../logger.js';
import { getAIModel, resolveModel, utilityOutputTokens } from '../chat-core.js';
import type { PowerLevel } from '../models/power-levels.js';
import { buildSupportSystemPrompt } from './prompt.js';
import { supportApprovalGate } from './approvals.js';
import { coreKnowledge } from './knowledge.js';
import { SUPPORT_GEMIE_NAME, type SupportLimits, type SupportTenant } from './tenants.js';
import {
  buildSupportTools,
  SUPPORT_TOOL_NAMES,
  type SupportActor,
  type SupportHandoff,
  type SupportToolContext,
} from './tools.js';

/** The first try and one more. */
const MODEL_ATTEMPTS = 2;

/** Tools that only read: running them twice changes nothing anywhere. */
const REPEATABLE_TOOLS: ReadonlySet<string> = new Set([
  SUPPORT_TOOL_NAMES.searchKnowledge,
  SUPPORT_TOOL_NAMES.accountSummary,
  SUPPORT_TOOL_NAMES.listSubscriptions,
  SUPPORT_TOOL_NAMES.listInvoices,
]);

/**
 * May the turn start over after this failure? Only when the person has read nothing yet, Kaana
 * itself says the request can be repeated (`retryable`, and it failed before any output), and every
 * tool the failed try ran only reads. A ticket, a draft or a refund request is never run twice.
 * The second try is a new model request with its own idempotency key; if it fails too, the
 * failure is reported as it is.
 */
function canRepeatTurn(
  error: unknown,
  emitted: number,
  toolsCalled: readonly string[],
  signal: AbortSignal,
): boolean {
  return (
    !signal.aborted &&
    emitted === 0 &&
    error instanceof KaanaError &&
    error.retryable &&
    !error.afterOutput &&
    toolsCalled.every((name) => REPEATABLE_TOOLS.has(name))
  );
}

export interface SupportTurnInput {
  tenant: SupportTenant;
  actor: SupportActor | null;
  account: SupportToolContext['account'];
  locale: string;
  aiNoticeVersion: string;
  clientContext: string | null;
  sessionId: string;
  conversationId: string;
  /** Already bounded by the route (`boundMessages`). Ends with the person's message. */
  messages: readonly { role: 'user' | 'assistant'; content: string }[];
  store: SupportToolContext['store'];
  admitHandoff: SupportToolContext['admitHandoff'];
  fetcher?: SupportToolContext['fetcher'];
  signal: AbortSignal;
}

export interface SupportTurnSink {
  text(delta: string): void;
}

export interface SupportTurnResult {
  /** The confirm-gated draft this turn parked or found, when the person has yet to decide. */
  approval: { id: string; toolName: string; status: string } | null;
  outputTokens: number;
  /** Input and output tokens of the whole turn, counted against the tenant's daily budget. */
  totalTokens: number;
  toolsCalled: string[];
  /** Tickets the assistant opened this turn, with the way back into each (`alia.handoff`). */
  handoffs: SupportHandoff[];
}

export type SupportModelFactory = (
  level: PowerLevel,
  oxyUserId: string | undefined,
) => Promise<LanguageModelV3>;

/** The hosted model: a Kaana power level, attributed to the account when there is one. */
export const hostedSupportModel: SupportModelFactory = async (level, oxyUserId) =>
  getAIModel(await resolveModel(level), 'chat', oxyUserId);

export class SupportInputError extends Error {
  constructor(
    readonly code: 'no_messages' | 'message_too_long' | 'conversation_too_long' | 'bad_order',
    message: string,
  ) {
    super(message);
    this.name = 'SupportInputError';
  }
}

/**
 * The newest `maxMessages` of the conversation, checked against the tenant's size bounds. Too long
 * is refused rather than trimmed: cutting a person's message in half answers a question they did
 * not ask.
 */
export function boundMessages(
  messages: readonly { role: 'user' | 'assistant'; content: string }[],
  limits: SupportLimits,
): { role: 'user' | 'assistant'; content: string }[] {
  const window = messages.slice(-limits.maxMessages);
  if (window.length === 0) throw new SupportInputError('no_messages', 'Send a message.');
  if (window[window.length - 1]?.role !== 'user') {
    throw new SupportInputError('bad_order', 'The last message must be the person’s.');
  }
  let total = 0;
  for (const message of window) {
    if (message.content.length > limits.maxMessageChars) {
      throw new SupportInputError(
        'message_too_long',
        `A message can be at most ${limits.maxMessageChars} characters.`,
      );
    }
    total += message.content.length;
  }
  if (total > limits.maxTotalChars) {
    throw new SupportInputError(
      'conversation_too_long',
      'This conversation is too long. Start a new one, or ask for a person.',
    );
  }
  return window.map(({ role, content }) => ({ role, content }));
}

export async function runSupportTurn(
  input: SupportTurnInput,
  model: SupportModelFactory,
  sink: SupportTurnSink,
): Promise<SupportTurnResult> {
  const limits = input.actor ? input.tenant.signedIn : input.tenant.anonymous;
  const userMessages = input.messages.filter((message) => message.role === 'user');
  const gate =
    input.actor && input.tenant.accountTools
      ? supportApprovalGate({
          tenantId: input.tenant.id,
          oxyUserId: input.actor.userId,
          conversationId: input.conversationId,
          userMessages: userMessages.map((message) => message.content),
          requestText: userMessages.at(-1)?.content ?? '',
        })
      : undefined;

  const handoffs: SupportHandoff[] = [];
  const { tools } = buildSupportTools(
    {
      tenant: input.tenant,
      locale: input.locale,
      conversationId: input.conversationId,
      sessionId: input.sessionId,
      aiNoticeVersion: input.aiNoticeVersion,
      clientContext: input.clientContext,
      actor: input.actor,
      account: input.account,
      history: input.messages,
      store: input.store,
      admitHandoff: input.admitHandoff,
      recordHandoff: (handoff) => handoffs.push(handoff),
      ...(input.fetcher ? { fetcher: input.fetcher } : {}),
    },
    gate,
  );

  const modelMessages: ModelMessage[] = input.messages.map((message) => ({
    role: message.role,
    content: message.content,
  }));

  const system = buildSupportSystemPrompt({
    tenant: input.tenant,
    assistantName: SUPPORT_GEMIE_NAME,
    coreFacts: await coreKnowledge(input.tenant, input.locale, {
      ...(input.fetcher ? { fetcher: input.fetcher } : {}),
    }),
    actor: input.actor,
    locale: input.locale,
    aiNoticeVersion: input.aiNoticeVersion,
    clientContext: input.clientContext,
    now: new Date(),
  });
  // Characters are a cap on what leaves, whatever the model meters: about four per token.
  const charBudget = limits.maxOutputTokens * 6;

  for (let attempt = 1; ; attempt += 1) {
    const toolsCalled: string[] = [];
    let emitted = 0;
    try {
      const result = streamText({
        model: await model(limits.powerLevel, input.actor?.userId),
        system,
        messages: modelMessages,
        tools,
        // Each step may write the tenant's answer size (plus the allowance a reasoning model spends
        // before its first word); the whole turn may write no more than the answer size in total.
        maxOutputTokens: utilityOutputTokens(limits.maxOutputTokens),
        stopWhen: [
          stepCountIs(limits.maxSteps),
          ({ steps }) =>
            steps.reduce((sum, step) => sum + (step.usage.outputTokens ?? 0), 0) >=
            utilityOutputTokens(limits.maxOutputTokens),
        ],
        abortSignal: input.signal,
      });

      for await (const part of result.fullStream) {
        if (part.type === 'text-delta' && part.text) {
          const room = charBudget - emitted;
          if (room <= 0) continue;
          const text = part.text.length > room ? part.text.slice(0, room) : part.text;
          emitted += text.length;
          sink.text(text);
        } else if (part.type === 'tool-call') {
          toolsCalled.push(part.toolName);
        } else if (part.type === 'error') {
          throw part.error;
        }
      }

      const usage = await result.totalUsage;
      const current = gate?.current;
      return {
        approval:
          current && awaitingApproval(current.status)
            ? { id: current.id, toolName: current.toolName, status: current.status }
            : null,
        outputTokens: usage?.outputTokens ?? 0,
        totalTokens: (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0),
        toolsCalled,
        handoffs,
      };
    } catch (error) {
      if (attempt >= MODEL_ATTEMPTS || !canRepeatTurn(error, emitted, toolsCalled, input.signal)) {
        throw error;
      }
      log.general.warn(
        { err: error, tenant: input.tenant.id, conversationId: input.conversationId, toolsCalled },
        'Support repeats a turn the model failed before it said anything',
      );
    }
  }
}
