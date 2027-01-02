/**
 * The guarded entry (ADR 0054): what a turn of a support gemie passes through before, and runs under
 * inside, the ordinary chat engine.
 *
 * It is agent configuration, not a second engine. A gemie whose row holds a tenant's support grant
 * (`support:<tenant>`, `domain/capability-grants.ts`) is answered by `handleChatCompletions` like any
 * other, and this module is the policy that handler applies to it, whoever is asking: an anonymous
 * visitor (`middleware/support-principal.ts`) or a signed-in person. Nothing here looks at her id.
 *
 *  1. {@link admitGuardedTurn}: before the turn exists. What the caller may say is rebuilt from a short
 *     list: one message of text, in one conversation, to this gemie. Everything that chooses a model, a
 *     tool, a feature or a price is gone by then, so the engine cannot honour it. Then the size and
 *     pace limits.
 *  2. {@link loadGuardedHistory}: after the turn is accepted. The conversation is read from the
 *     database, as its owner. What a client claims was said earlier is never believed.
 *  3. {@link screenGuardedTurn}: before the model. The day's budget, the length of the conversation,
 *     repeated off-topic requests and the topic check, each answered in the person's language with no
 *     model behind the answer.
 *  4. {@link supportAgentForTurn} and {@link guardedToolContext}: what she knows and can do in the turn.
 *
 * Gemies pays: no credit is read, held or charged, and no memory is read or written.
 */
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { Request, Response } from 'express';
import { turnContentText } from '@gemies/server/internal';
import { getDb } from '../../db/index.js';
import { findAgentCapabilityGrants } from '../../db/agents/agentRepository.js';
import { findConversation, updateConversationTitle } from '../../db/chat/conversationRepository.js';
import { listMessages, rowsReplaced } from '../../db/chat/messageRepository.js';
import { supportTenantGrant } from '../../domain/capability-grants.js';
import { usableMessageId } from '../../domain/conversation.js';
import { agentPromptName, type HydratedAgent } from '../agent-identity.js';
import { utilityOutputTokens } from '../chat-core.js';
import type { LifecycleContext } from '../chat-lifecycle.js';
import { saveConversationResult } from '../chat-lifecycle.js';
import { buildCompletionResponse } from '../chat/response-shapes.js';
import type { SSEWriter } from '../chat/sse-writer.js';
import type { TurnStepBounds } from '../chat/model-config.js';
import { log } from '../logger.js';
import { writeContentChunk, writeStopChunk } from '../streaming-helpers.js';
import { untrustedPlainText } from '../untrusted-text.js';
import { actorOf, subjectsOf } from './http.js';
import { coreKnowledge, productCatalogue } from './knowledge.js';
import { type SupportMessages, supportMessage } from './messages.js';
import { createTurnMeter, type TurnMeter } from './metered-model.js';
import { budgetExhausted, offTopicStrikes, recordOffTopic, spendTokens } from './policy.js';
import { buildSupportInstructions } from './prompt.js';
import { addSupportCounter, admitSupportRequest, type SupportRateSubject } from './rate-limit.js';
import { databaseSupportStore } from './store.js';
import {
  findSupportTenant,
  SUPPORT_GEMIE_NAME,
  type SupportLimits,
  type SupportTenant,
} from './tenants.js';
import type { SupportActor, SupportStore, SupportToolContext } from './tools.js';
import { checkTopic } from './topic-guard.js';

interface SpokenMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface GuardedTurn {
  readonly tenant: SupportTenant;
  /** The audience's limits: a visitor's, or a signed-in person's. */
  readonly limits: SupportLimits;
  /** Who owns the conversation: the person, or the visitor's principal. Never somebody to bill. */
  readonly ownerId: string;
  /** The signed-in person, or `null` for a visitor. */
  readonly actor: SupportActor | null;
  readonly conversationId: string;
  /** The page's session id of a visitor. */
  readonly sessionId: string | null;
  readonly subjects: readonly SupportRateSubject[];
  readonly text: string;
  readonly locale: string;
  readonly aiNoticeVersion: string | null;
  readonly clientContext: string | null;
  readonly store: SupportStore;
  /** Counts what the turn spends against the tenant's day, and bounds its text. */
  readonly meter: TurnMeter;
  /** What she reads of the conversation, oldest first, ending with this message ({@link loadGuardedHistory}). */
  history: readonly SpokenMessage[];
  /** The stored rows an edit or a regenerate replaces. */
  cut: readonly string[];
  /** The person's messages the conversation holds, this one included. */
  turns: number;
  /** Nothing was said in it before. */
  first: boolean;
}

/** Everything a guarded turn's request may hold once it is admitted. Anything else is not read. */
const ID = /^[A-Za-z0-9_:.-]{1,128}$/;
const LOCALE = /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8}){0,3}$/;
const NOTICE = /^[A-Za-z0-9._-]{1,40}$/;

function refuse(
  res: Response,
  status: number,
  code: string,
  message: string,
  param: string | null = null,
): null {
  res.status(status).json({ error: { message, type: 'invalid_request_error', param, code } });
  return null;
}

const unavailable = (res: Response): null =>
  refuse(res, 404, 'agent_unavailable', 'The selected agent is unavailable.', 'agentId');

/** The tenant whose support grant the named gemie's row holds, or `null`. */
async function tenantOfNamedAgent(agentId: unknown): Promise<string | null> {
  if (typeof agentId !== 'string' || agentId === '') return null;
  try {
    return supportTenantGrant((await findAgentCapabilityGrants(getDb(), agentId)) ?? []);
  } catch (err) {
    // Not guarded, then: and a support gemie answers nobody outside the guarded entry
    // (`canReachAgent`), so a failed read ends in a refusal and never in an open turn.
    log.general.warn({ err }, 'Could not read whether the named agent is a support gemie');
    return null;
  }
}

/** The last message as text: what the person wrote now. `null` when it is not only text. */
function wordsOf(message: unknown): { id?: string; text: string } | null {
  if (message === null || typeof message !== 'object') return null;
  const { role, content, id } = message as Record<string, unknown>;
  if (role !== 'user') return null;
  let text: string;
  if (typeof content === 'string') text = content;
  else if (
    Array.isArray(content) &&
    content.every(
      (part): part is { type: 'text'; text: string } =>
        part !== null &&
        typeof part === 'object' &&
        (part as { type?: unknown }).type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string',
    )
  ) {
    text = content.map((part) => part.text).join('\n');
  } else return null;
  const named = usableMessageId(id);
  return { text: text.trim(), ...(named === undefined ? {} : { id: named }) };
}

function localeOf(req: Request, asked: unknown): string {
  if (typeof asked === 'string' && asked.length <= 35 && LOCALE.test(asked)) return asked;
  const accepted = req.acceptsLanguages()[0];
  return accepted !== undefined && accepted.length <= 35 && LOCALE.test(accepted) ? accepted : 'en';
}

/**
 * Whether this request is a turn of a support gemie, and if so, whether it may be one.
 *
 * `undefined`: an ordinary turn, untouched. `null`: refused, and already answered. Otherwise
 * `req.body` now holds only what {@link GuardedTurn} allows, the same bytes for the same request, so a
 * client's retry is recognised as one (`turn-receipt.ts`).
 */
export async function admitGuardedTurn(
  req: Request,
  res: Response,
): Promise<GuardedTurn | null | undefined> {
  const visitor = req.supportPrincipal;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const tenantId = visitor?.tenantId ?? (await tenantOfNamedAgent(body.agentId));
  if (tenantId === null) return undefined;
  const tenant = findSupportTenant(tenantId);
  if (tenant === null) return unavailable(res);

  // A visitor reaches one gemie, whatever the request says.
  if (visitor && body.agentId !== undefined && body.agentId !== visitor.agentId) {
    return unavailable(res);
  }
  const agentId = visitor?.agentId ?? (body.agentId as string);
  // A person in their own session, or a visitor: never a service, a channel or a machine.
  const actor = visitor ? null : actorOf(req);
  if (
    !visitor &&
    (actor === null || req.serviceApp || req.channelContext || req.machineCredential)
  ) {
    return unavailable(res);
  }
  const ownerId = visitor?.id ?? (actor as SupportActor).userId;
  const limits = actor ? tenant.signedIn : tenant.anonymous;

  const sent = Array.isArray(body.messages) ? body.messages : [];
  const asked = wordsOf(sent.at(-1));
  if (asked === null) {
    return refuse(
      res,
      400,
      'support_text_only',
      'Support answers written messages: the last message must be the person’s, and only text.',
      'messages',
    );
  }
  if (asked.text === '') return refuse(res, 400, 'no_messages', 'Send a message.', 'messages');
  if (asked.text.length > limits.maxMessageChars) {
    return refuse(
      res,
      413,
      'message_too_long',
      `A message can be at most ${limits.maxMessageChars} characters.`,
      'messages',
    );
  }
  const conversationId = body.conversationId;
  if (typeof conversationId !== 'string' || !ID.test(conversationId)) {
    return refuse(
      res,
      400,
      'conversation_required',
      'Start a conversation first (POST /v1/conversations/new).',
      'conversationId',
    );
  }

  const sessionId = visitor?.sessionId ?? null;
  const subjects = subjectsOf(req, actor, sessionId ?? '');
  const admission = await admitSupportRequest('chat', subjects, {
    perMinute: limits.perMinute,
    perDay: limits.perDay,
  });
  if (!admission.allowed) {
    res.setHeader('Retry-After', String(admission.retryAfterSeconds));
    res.status(429).json({
      error: {
        message: 'Too many messages. Try again later.',
        type: 'rate_limit_error',
        param: null,
        code: 'support_rate_limited',
        retryable: true,
        retryAfter: admission.retryAfterSeconds,
      },
    });
    return null;
  }

  req.body = {
    agentId,
    conversationId,
    stream: body.stream === true,
    messages: [{ ...(asked.id ? { id: asked.id } : {}), role: 'user', content: asked.text }],
    // Validated where every turn's are.
    ...(body.turnId === undefined ? {} : { turnId: body.turnId }),
    ...(body.assistantMessageId === undefined
      ? {}
      : { assistantMessageId: body.assistantMessageId }),
    ...(body.truncateFrom === undefined ? {} : { truncateFrom: body.truncateFrom }),
    // The cheapest level, and the tenant's answer size plus what a reasoning model spends first.
    model: limits.powerLevel,
    max_tokens: utilityOutputTokens(limits.maxOutputTokens),
    personalization: false,
    webSearch: false,
  };

  return {
    tenant,
    limits,
    ownerId,
    actor,
    conversationId,
    sessionId,
    subjects,
    text: asked.text,
    locale: localeOf(req, body.locale),
    aiNoticeVersion:
      typeof body.aiNoticeVersion === 'string' && NOTICE.test(body.aiNoticeVersion)
        ? body.aiNoticeVersion
        : null,
    clientContext:
      typeof body.clientContext === 'string'
        ? untrustedPlainText(body.clientContext, 200) || null
        : null,
    store: databaseSupportStore(),
    meter: createTurnMeter({
      // Characters are a cap on what leaves, whatever the model meters: about four per token.
      maxChars: limits.maxOutputTokens * 6,
      onTokens: (tokens) => countTokens(tenant, tokens),
    }),
    history: [{ role: 'user', content: asked.text }],
    cut: [],
    turns: 1,
    first: true,
  };
}

function countTokens(tenant: SupportTenant, tokens: number): void {
  void spendTokens(tenant, tokens).catch((err: unknown) =>
    log.general.error({ err, tenant: tenant.id, tokens }, 'Support could not count what it spent'),
  );
}

/**
 * Reads the conversation as its owner and makes it the turn's history, newest messages first to fit
 * the limits. `false`: answered, because the conversation is another gemie's or the cut is malformed.
 * A conversation that is somebody else's is simply not there: it is looked up by owner and id.
 */
export async function loadGuardedHistory(
  req: Request,
  res: Response,
  turn: GuardedTurn,
): Promise<boolean> {
  const db = getDb();
  const agentId: string = req.body.agentId;
  const row = await findConversation(db, turn.ownerId, turn.conversationId);
  if (row !== undefined && row.agentId !== agentId) {
    refuse(res, 404, 'conversation_not_found', 'Conversation not found', 'conversationId');
    return false;
  }
  let stored = row === undefined ? [] : await listMessages(db, turn.ownerId, turn.conversationId);
  if (req.body.truncateFrom !== undefined) {
    const from = usableMessageId(req.body.truncateFrom);
    if (from === undefined) {
      refuse(
        res,
        400,
        'invalid_request',
        '"truncateFrom" must be a non-empty string of at most 128 characters.',
        'truncateFrom',
      );
      return false;
    }
    const at = stored.findIndex((message) => (message.clientMessageId ?? message.id) === from);
    if (at >= 0 && stored[at]?.role === 'user') {
      const replaced = stored.slice(at);
      turn.cut = rowsReplaced(
        replaced,
        new Set(replaced.flatMap(({ clientMessageId: id }) => (id === null ? [] : [id]))),
      );
      stored = stored.slice(0, at);
    }
  }

  const spoken = stored.flatMap((message) => {
    if (message.role !== 'user' && message.role !== 'assistant') return [];
    const content = turnContentText(message.content).trim();
    return content === ''
      ? []
      : [
          {
            id: message.clientMessageId ?? message.id,
            role: message.role as SpokenMessage['role'],
            content,
          },
        ];
  });
  turn.turns = spoken.filter((message) => message.role === 'user').length + 1;
  turn.first = spoken.length === 0;

  let room = turn.limits.maxTotalChars - turn.text.length;
  const window: typeof spoken = [];
  for (const message of spoken.slice(-(turn.limits.maxMessages - 1)).reverse()) {
    room -= message.content.length;
    if (room < 0) break;
    window.unshift(message);
  }
  while (window[0]?.role === 'assistant') window.shift();

  turn.history = [
    ...window.map(({ role, content }) => ({ role, content })),
    { role: 'user', content: turn.text },
  ];
  req.body = { ...req.body, messages: [...window, ...req.body.messages] };
  return true;
}

export interface GuardedAnswer {
  readonly kind: keyof SupportMessages;
  readonly text: string;
}

const audit = (turn: GuardedTurn, entry: Omit<Parameters<SupportStore['audit']>[0], 'tenantId'>) =>
  turn.store
    .audit({
      tenantId: turn.tenant.id,
      conversationId: turn.conversationId,
      userId: turn.actor?.userId ?? null,
      aiNoticeVersion: turn.aiNoticeVersion,
      ...entry,
    })
    .catch((err: unknown) =>
      log.general.error({ err, action: entry.action }, 'Support could not write an audit row'),
    );

/** The turn on the record before anything answers it: one that fails or is abandoned still happened. */
export async function auditGuardedTurn(turn: GuardedTurn): Promise<void> {
  await audit(turn, {
    action: 'chat_turn',
    metadata: {
      signedIn: turn.actor !== null,
      locale: turn.locale,
      messages: turn.history.length,
      ...(turn.sessionId === null ? {} : { sessionId: turn.sessionId }),
      // How the person was told they are talking to an AI: the notice their client names, or else the
      // engine's own identity guard, which opens her prompt on every turn.
      aiDisclosure: turn.aiNoticeVersion === null ? 'identity_guard' : 'client_notice',
    },
  });
}

/** The answer that ends the turn without the assistant, or `null` when she should answer. */
export async function screenGuardedTurn(
  turn: GuardedTurn,
  model: LanguageModelV3,
  signal: AbortSignal,
): Promise<GuardedAnswer | null> {
  const { tenant, limits } = turn;
  const say = (kind: keyof SupportMessages): GuardedAnswer => ({
    kind,
    text: supportMessage(kind, turn.locale, {
      name: SUPPORT_GEMIE_NAME,
      email: tenant.supportEmail,
    }),
  });

  // Counted beside what is stored: asking the same question again replaces its rows, not the count.
  const today = await addSupportCounter('turns', {
    kind: 'conversation',
    id: `${turn.ownerId}\n${turn.conversationId}`,
  });
  if (Math.max(turn.turns, today) > limits.maxTurns) return say('turnLimit');
  if (await budgetExhausted(tenant)) {
    log.general.warn({ tenant: tenant.id }, 'support.budget.refused: the day is spent');
    return say('busy');
  }
  if ((await offTopicStrikes(turn.subjects)) >= tenant.offTopic.blockAt) return say('offTopic');

  const { verdict } = await checkTopic({
    model: createTurnMeter({
      maxChars: Number.POSITIVE_INFINITY,
      onTokens: (tokens) => countTokens(tenant, tokens),
    }).wrap(model),
    tenantName: tenant.name,
    assistantName: SUPPORT_GEMIE_NAME,
    products: await productCatalogue(tenant, turn.locale),
    messages: turn.history,
    signal,
  });
  if (verdict !== 'off_topic') return null;
  const { strikes, flagged } = await recordOffTopic(tenant, turn.subjects, {
    conversationId: turn.conversationId,
  });
  await audit(turn, {
    action: flagged ? 'abuse_flag' : 'off_topic_refused',
    metadata: { strikes, ...(turn.sessionId === null ? {} : { sessionId: turn.sessionId }) },
  });
  return say('offTopic');
}

/**
 * Names a new conversation after its first words: a title is not worth a model request nobody pays
 * for. Said on the stream like a generated one.
 */
export async function titleGuardedConversation(turn: GuardedTurn, res: Response | null) {
  if (!turn.first) return;
  const title = turn.text.replace(/\s+/g, ' ').slice(0, 60).trim();
  try {
    await updateConversationTitle(getDb(), turn.ownerId, turn.conversationId, title);
  } catch (err) {
    log.general.warn(
      { err, conversationId: turn.conversationId },
      'Support could not title a chat',
    );
    return;
  }
  res?.write(
    `event: alia.title\ndata: ${JSON.stringify({
      eventVersion: 1,
      title,
      conversationId: turn.conversationId,
    })}\n\n`,
  );
}

/**
 * Answers the turn with the service's own words: streamed and stored like any answer, so the
 * conversation reads the same afterwards. `alia.support` says why, for a client that offers a person.
 */
export async function serveGuardedAnswer(input: {
  answer: GuardedAnswer;
  turn: GuardedTurn;
  res: Response;
  sse: SSEWriter;
  requestId: string;
  modelId: string;
  stream: boolean;
  lifecycle: LifecycleContext;
  beforeFinish?: () => Promise<void>;
}): Promise<void> {
  const { answer, turn, res, sse, requestId, modelId } = input;
  if (input.stream) {
    sse.ensureHeaders();
    res.write(
      `event: alia.support\ndata: ${JSON.stringify({
        eventVersion: 1,
        kind: answer.kind,
        conversationId: turn.conversationId,
      })}\n\n`,
    );
    writeContentChunk(res, requestId, modelId, answer.text);
  }
  await input.beforeFinish?.();
  await saveConversationResult(input.lifecycle, answer.text);
  if (input.stream) {
    writeStopChunk(res, requestId, modelId);
    sse.done();
    return;
  }
  res.json(
    buildCompletionResponse({
      requestId,
      model: modelId,
      content: answer.text,
      aliaMeta: { support: answer.kind },
    }),
  );
}

/** The gemie as this turn runs her: her own instructions, then the support ones. */
export async function supportAgentForTurn(
  turn: GuardedTurn,
  agent: HydratedAgent,
): Promise<HydratedAgent> {
  const instructions = buildSupportInstructions({
    tenant: turn.tenant,
    assistantName: agentPromptName(agent),
    actor: turn.actor,
    locale: turn.locale,
    clientContext: turn.clientContext,
    coreFacts: await coreKnowledge(turn.tenant, turn.locale),
    products: await productCatalogue(turn.tenant, turn.locale),
    now: new Date(),
  });
  const own = agent.systemPrompt?.trim();
  return { ...agent, systemPrompt: own ? `${own}\n\n${instructions}` : instructions };
}

/**
 * What her tools are built from (`ToolPipeline.forUser`). `res` is the open stream, which a ticket the
 * assistant opens is announced on: a visitor's way back into it exists only there.
 */
export function guardedToolContext(turn: GuardedTurn, res: Response | null): SupportToolContext {
  const audited = new Set<string>();
  return {
    tenant: turn.tenant,
    locale: turn.locale,
    conversationId: turn.conversationId,
    sessionId: turn.sessionId,
    aiNoticeVersion: turn.aiNoticeVersion,
    clientContext: turn.clientContext,
    actor: turn.actor,
    // No tool of hers reads or changes an account.
    account: null,
    history: turn.history,
    store: turn.store,
    admitHandoff: async () =>
      (
        await admitSupportRequest('handoff', turn.subjects, {
          perMinute: 5,
          perDay: turn.limits.handoffsPerDay,
        })
      ).allowed,
    recordHandoff: (handoff) => {
      if (res === null || res.writableEnded) return;
      res.write(
        `event: alia.handoff\ndata: ${JSON.stringify({
          eventVersion: 1,
          ...handoff,
          conversationId: turn.conversationId,
        })}\n\n`,
      );
    },
    recordToolCall: (toolName) => {
      if (audited.has(toolName)) return;
      audited.add(toolName);
      void audit(turn, { action: 'tool_call', toolName });
    },
  };
}

/** The engine's loop, bounded by the tenant: its steps, and what all of them may write together. */
export function guardedStepBounds(limits: SupportLimits): TurnStepBounds {
  return {
    maxSteps: limits.maxSteps,
    maxToolCalls: limits.maxSteps * 2,
    maxOutputTokens: utilityOutputTokens(limits.maxOutputTokens),
    answerOnLastStep: true,
  };
}
