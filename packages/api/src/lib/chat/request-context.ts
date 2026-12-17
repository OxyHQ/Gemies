import { readSharedOneCredits } from '../shared-one-credits';
import { randomUUID } from 'node:crypto';
import { hostAwaitsResults, parseHostRequest, type HostRequest } from '../host-tools.js';
import { productCreditPlanId } from '../product-credit-contract';
import {
  ProductCreditAuthorityUnavailableError,
  productCreditSnapshotOrNone,
  readConfiguredProductCreditSnapshot,
  readConfiguredProductCreditSnapshotForService,
} from '../product-credit-access';
/**
 * Pre-flight assembly for /v1/chat/completions: body validation, the parallel
 * prefetch (credits, model, memory, profile, entitlements, linked
 * agent), credit/model/plan gating, and beforeChat hooks.
 *
 * Returns null when a response has already been written (validation error or
 * gate rejection) — the route handler must simply return.
 *
 * Import paths deliberately match the ones the route used inline so the
 * timeout suite's module mocks keep intercepting the same seams.
 */
import { captureCreditPriceBook } from '../credit-price-snapshot.js';
import { admitMachineTurn } from './machine-turn.js';
import { MAX_TOOLS_PER_INFERENCE_REQUEST } from '../inference/tool-limit.js';
import type { Request, Response } from 'express';
import {
  resolveModel,
  resolveDefaultModel,
  resolveFallbackModel,
  type ResolvedModel,
} from '../chat-core.js';
import {
  CREDITS_FALLBACK_LIMITS,
  deviceHashOf,
  fallbackDay,
  reserveFallbackCredits,
} from '../credits-fallback.js';
import { isReasoningEffort, REASONING_EFFORTS, type ReasoningEffort } from '../models/catalogue.js';
import { ModelNotFoundError } from '../models/errors.js';
import {
  USER_RUNTIME_PROVIDER,
  parseUserRuntimeModel,
  userRuntimeCanServe,
  type UserRuntimeSelection,
} from '../inference/user-runtime-bridge.js';
/**
 * The echo of a caller's own `model` string.
 *
 * `redactUnsafeDetail` and not `sanitizeMessage`, the same choice
 * `UnregisteredModelError` documents: route concealment protects Alia's routing
 * decisions, and a string the caller just sent reveals none of them — running
 * the fuller sanitiser on it only mangles the value the message exists to
 * name. What still applies is the absolute half: a caller can put a credential
 * in that field, and a credential is redacted wherever it appears.
 */
import { redactUnsafeDetail } from '../errors/sanitize.js';
import { getDb } from '../../db/index.js';
import type { UserMemoryProfile } from '../../db/memory/userMemoryRepository.js';
import { getOrCreateUserCredits } from '../user-credits-helpers.js';
import { reserveCredits, refundReservation, type CreditReservation } from '../credits-manager.js';
import { isExternalAgent } from '../external-agents/turn.js';
import { chatgptComputerOf } from '../external-agents/chatgpt.js';
import { chatgptRelayEnabled } from '../external-agents/chatgpt-config.js';
import { newComputerTurnState } from '../inference/chatgpt-computer-model.js';
import {
  chatgptComputerUserOf,
  chatgptTurnShape,
  gemieMayUseComputer,
  selectedChatgptComputer,
} from './chatgpt-routing.js';
import type { Entitlements } from '../plan-access.js';
import { readAccountBillingEntitlements } from '../account-billing-entitlements.js';
import { ALIA_GEMIE_ID } from '../../domain/alia-gemie.js';
import {
  buildTurnSkills,
  EMPTY_SKILL_RUNTIME,
  prefetchTurnInputs,
  resolveTurnGemie,
  type TurnAgentResolution,
} from './turn-inputs.js';
import { secondsUntilReset, type UsageWindow } from '../usage-window.js';
import { admitTurnFeatures, usageWindowFor, type FeatureAdmission } from './turn-admission.js';
import {
  PROMPT_SURFACES,
  type OxyUserProfile,
  type PromptSurface,
} from '../system-prompt-builder.js';
import type { SkillRuntime } from '../skills/runtime.js';
import { log } from '../logger.js';
import { refusalMessage, refusalStatus } from '../agent-account.js';
import type { HydratedAgent } from '../agent-identity.js';
import { findMcpServerForUser } from '../../db/integrations/mcpServerRepository.js';
import { runAutonomyBeforeChat, type AutonomyRuntimeContext } from '../autonomy/runtime.js';
import type { ChatMessage, FilePartRef } from '../message-converter.js';
import { FilePartError, filePartsOf, type ResolvedFiles } from '../files/person-files.js';
import { turnFeatureUsesOf, type GatedPart } from '../agent-features.js';
import { appSurfaceOf } from '../app-surface.js';
import { usableMessageId } from '../../domain/conversation.js';
import { isPowerLevel } from '../models/power-levels.js';
import { CHAT_HOLD_RECOVERY_MS } from '../../domain/credit-operation.js';
import { noteUsageLimit } from '../usage-limit/record.js';
import type { OpenAITool } from '../tool-converter.js';
import type { SSEWriter } from './sse-writer.js';

/**
 * Which product surface a turn comes from (`body.surface`). It selects the
 * system prompt, never the model (ADR 0012).
 */

function promptSurfaceOf(value: unknown): PromptSurface | null {
  if (value === undefined || value === null) return 'chat';
  return typeof value === 'string' && (PROMPT_SURFACES as readonly string[]).includes(value)
    ? (value as PromptSurface)
    : null;
}

export interface ChatRequestContext {
  body: Record<string, unknown> & {
    model?: string;
    stream?: boolean;
    skillIds?: unknown;
    conversationId?: string;
    tools?: OpenAITool[];
    mcpServerId?: unknown;
    agentId?: unknown;
  };
  messages: ChatMessage[];
  conversationId: string | undefined;
  /**
   * The id the client drew this turn's reply under, which the reply is stored
   * with — so a vote or a read-aloud on the reply it is still showing finds
   * the row (`lib/conversation-saver.ts`). `undefined` when not sent.
   */
  assistantMessageId: string | undefined;
  /**
   * An edit of a question, or asking for an answer again: the id of the person's message the
   * stored thread is cut back from before this turn is stored (`conversation-saver.ts`). The only
   * way a turn removes messages; `undefined` for a turn that only adds.
   */
  truncateFrom: string | undefined;
  /**
   * How hard this request was asked to think, or `null` for the model's default.
   * Validated at the boundary against the model's catalogue `reasoningEfforts`
   * and forwarded to Oxy as `reasoning: { effort }`.
   */
  reasoningEffort: ReasoningEffort | null;
  /**
   * `'voice'` when the caller says the answer will be spoken (a voice call's
   * turn), else `null`. Only the prompt reads it; routing, tools and billing
   * are the same as for a typed turn.
   */
  responseMode: 'voice' | null;
  /** The embedding app's UI effects and the outcomes of earlier ones (`lib/host-tools.ts`). */
  host: HostRequest | undefined;
  /**
   * `false` when the person turned personalization off for this turn: no memory profile, no
   * recalled memories and no memory tools. The conversation is stored as usual.
   */
  personalization: boolean;
  /**
   * `false` when the caller sent OpenAI's `tool_choice: "none"`: the model is offered no tool, so
   * it can only answer in words (a sample phrase, a title). Absent or `"auto"` is the turn's
   * normal tools.
   */
  toolsEnabled: boolean;
  /**
   * What the model reads for each `file` part, by Oxy Files id: read as the
   * person before the turn was admitted (`lib/files/person-files.ts`). The
   * messages themselves keep the reference, which is what is stored.
   */
  files: ResolvedFiles;
  /**
   * A channel turn reads only its newest message's files; an earlier `file`
   * part is given to the model in words (`convertToAISDKMessages`).
   */
  earlierFilesInWords: boolean;
  /**
   * Everything this turn uses that an agent can gate (`turnFeatureUsesOf`). The
   * gates of a gemie this turn writes to apply to its attachments (`sendMessage`).
   */
  featureUses: GatedPart[];
  deepResearch: boolean | undefined;
  /**
   * Whether Alia may reach the open web for this turn.
   *
   * `true` when the caller said nothing, which is the behaviour every request
   * has had: `lib/tool-pipeline.ts` put `webSearch`, `webScraper` and (then) `browse`
   * in the always-on tool set, and the composer's "Web search" switch reached
   * nothing at all. The switch means something now, and what it means is
   * REMOVAL — a person turning it off gets a turn with no web tools offered to
   * the model, rather than a differently-worded prompt.
   */
  webSearch: boolean;
  /**
   * The hosted MCP connector selected for this turn. Omitted preserves the
   * compatibility path, `null` means none, and a string has been verified as a
   * runnable connector owned by the direct user.
   */
  mcpServerId: string | null | undefined;
  includeUsage: boolean;
  isDirectUserSession: boolean;
  /**
   * The person themselves is in this turn, with their authority: their own session, or a channel
   * that verified it is them (a gemie bot's person, ADR 0037 amendment). Such a turn reads what a
   * person's turn reads (their gemie's memory of them, their answer settings) and runs the gemie's
   * session runtime, wherever it came from. A developer key, a product service and a contact
   * writing to the person's connected account are not the person.
   */
  personPresent: boolean;
  /** What the caller asked for (`body.model`), or the default it resolved to. */
  requestedModel: string;
  /** The surface whose prompt the turn speaks with (`body.surface`). */
  surface: PromptSurface;
  /**
   * Whether this turn is served by the caller's own device.
   *
   * Carried on the context because the TOOL SET depends on it: a turn that
   * reserved no credits must not be handed a tool that spends them.
   */
  isLocalRuntime: boolean;
  clientContext: string | undefined;
  userMemory: UserMemoryProfile | null;
  oxyUser: OxyUserProfile | null;
  /**
   * The skills this turn may reach, and the tools that reach them.
   *
   * Built once, here, because two consumers need the same read: the system
   * prompt takes its index and any explicitly selected bodies, and the tool
   * pipeline takes its tools. Building it twice would authorize twice.
   */
  skills: SkillRuntime;
  entitlements: Entitlements | null;
  /** The turn's gemie: the one the request named, or Alia's. */
  linkedAgent: HydratedAgent;
  /** The app the turn comes from, by its verified app assertion (ADR 0021), or `null`. */
  surfaceApplicationId: string | null;
  /**
   * The verified inbound app-only machine credential. Undefined means the
   * ordinary Alia credential lane. `agentId` never chooses the billing
   * principal: an agent turn is paid by the person present (ADR 0020 §4).
   */
  inferenceServiceToken: string | undefined;
  /** Initial values for the handler's retry-mutable state. */
  creditReservation: CreditReservation | null;
  /**
   * The person ran out of credits and Gemies is funding this turn on the cheapest model with tools
   * paused (`lib/credits-fallback.ts`). Already reflected in `resolved`, `toolsEnabled`, `webSearch`
   * and `deepResearch`; carried so the route can bound the history and tell the client.
   */
  creditsFallback: boolean;
  resolved: ResolvedModel;
  /** The model this turn runs on: `publisher/model`, or the local runtime id. */
  modelId: string;
  autonomyRuntime: AutonomyRuntimeContext | null;
}

export async function buildChatRequestContext(
  req: Request,
  res: Response,
  sse: SSEWriter,
  globalTimer: NodeJS.Timeout,
  aliaRequestId?: string,
  signal?: AbortSignal,
): Promise<ChatRequestContext | null> {
  const body = req.body;
  const machineTurn = admitMachineTurn(req);
  if (machineTurn && 'error' in machineTurn) {
    res.status(403).json({
      error: {
        code: machineTurn.error,
        message: 'This machine credential authorizes an app-only chat turn.',
      },
    });
    return null;
  }

  // Validate request body
  if (!body || typeof body !== 'object') {
    res.status(400).json({
      error: {
        message: 'Request body must be a JSON object.',
        type: 'invalid_request_error',
        param: null,
        code: 'invalid_request_body',
      },
    });
    return null;
  }

  // Support both "messages" (OpenAI standard) and "input" (Cursor format)
  const messages = body.messages || body.input;

  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    res.status(400).json({
      error: {
        message: 'Request body must include a "messages" array with at least one message.',
        type: 'invalid_request_error',
        param: 'messages',
        code: 'invalid_messages',
      },
    });
    return null;
  }

  /**
   * `fallbackPolicy` is REFUSED, not honoured and not ignored.
   *
   * It used to be validated here and handed to `resolveModel`, which ignored
   * it — a silent no-op behind an accepted parameter. Since #477 fallback is
   * not Alia's to decide: the public Oxy inference request
   * (`OxyResponsesRequest` in `@oxy.so/core`) carries no fallback, substitution
   * or route field at all, and the contract's `authorizedRoutes` is Oxy's own
   * envelope to Kaana — "the result of applying the policy" the application's
   * routing policy resolves server-side (ADR 0017), never a value a caller
   * sets. So a caller sending one is asking for something this API cannot
   * carry, and the honest answer is 400 rather than a request that quietly
   * did something else. Both spellings, because `GET /catalogue` documents
   * the wire name as `fallback_policy`.
   *
   * Refused here, before any credits are reserved, like `messages`.
   */
  const sentFallbackPolicy =
    body.fallbackPolicy !== undefined
      ? 'fallbackPolicy'
      : body.fallback_policy !== undefined
        ? 'fallback_policy'
        : null;
  if (sentFallbackPolicy !== null) {
    const refusal = {
      message:
        `"${sentFallbackPolicy}" is not a request parameter. Fallback between deployments of ` +
        'the model you select is decided by Oxy.',
      type: 'invalid_request_error',
      param: sentFallbackPolicy,
      code: 'invalid_request',
    };
    if (sse.sent) {
      sse.writeError(refusal);
    } else {
      res.status(400).json({ error: refusal });
    }
    return null;
  }

  /**
   * A malformed `assistantMessageId` is refused, not dropped: dropping it
   * stores the reply under a name the client does not hold, which is the
   * silent 404 on every vote and read-aloud this field exists to end.
   */
  const assistantMessageId = usableMessageId(body.assistantMessageId);
  if (body.assistantMessageId !== undefined && assistantMessageId === undefined) {
    const refusal = {
      message: '"assistantMessageId" must be a non-empty string of at most 128 characters.',
      type: 'invalid_request_error',
      param: 'assistantMessageId',
      code: 'invalid_request',
    };
    if (sse.sent) {
      sse.writeError(refusal);
    } else {
      res.status(400).json({ error: refusal });
    }
    return null;
  }

  /** `truncateFrom` names a message, as `assistantMessageId` does: a malformed one is refused, never read as "cut nothing". */
  const truncateFrom = usableMessageId(body.truncateFrom);
  if (body.truncateFrom !== undefined && truncateFrom === undefined) {
    const refusal = {
      message: '"truncateFrom" must be a non-empty string of at most 128 characters.',
      type: 'invalid_request_error',
      param: 'truncateFrom',
      code: 'invalid_request',
    };
    if (sse.sent) {
      sse.writeError(refusal);
    } else {
      res.status(400).json({ error: refusal });
    }
    return null;
  }

  /**
   * More client tools than one inference request can carry at all.
   *
   * A client's own tools are always sent — it executes them itself, so none can
   * be deferred — and the Oxy edge refuses a request with more than
   * {@link MAX_TOOLS_PER_INFERENCE_REQUEST}. Refused here, before credits are
   * reserved; `ToolPipeline.forUser` makes the exact check once Alia's own
   * tools are counted beside them.
   */
  if (Array.isArray(body.tools) && body.tools.length > MAX_TOOLS_PER_INFERENCE_REQUEST) {
    const refusal = {
      message:
        `"tools" has ${body.tools.length} entries; one request may carry at most ` +
        `${MAX_TOOLS_PER_INFERENCE_REQUEST} tools, Alia's own included.`,
      type: 'invalid_request_error',
      param: 'tools',
      code: 'invalid_request',
    };
    if (sse.sent) {
      sse.writeError(refusal);
    } else {
      res.status(400).json({ error: refusal });
    }
    return null;
  }

  // Extract optional parameters for Alia internal features
  const conversationId = body.conversationId as string | undefined;
  const parsedHost = parseHostRequest(body.host);
  if (!parsedHost.ok) {
    clearTimeout(globalTimer);
    res.status(400).json({
      error: {
        message: parsedHost.message,
        type: 'invalid_request_error',
        param: 'host',
        code: 'invalid_host',
      },
    });
    return null;
  }
  const host = parsedHost.host;

  /** Absent means ON. Only `false` changes anything; anything but a boolean is refused. */
  if (body.personalization !== undefined && typeof body.personalization !== 'boolean') {
    clearTimeout(globalTimer);
    res.status(400).json({
      error: {
        message: '"personalization" must be a boolean',
        type: 'invalid_request_error',
        param: 'personalization',
        code: 'invalid_request',
      },
    });
    return null;
  }
  const personalization = body.personalization !== false;

  /** `"auto"` (or absent) and `"none"` are the two a product turn honours; the rest name a tool. */
  if (
    body.tool_choice !== undefined &&
    body.tool_choice !== 'auto' &&
    body.tool_choice !== 'none'
  ) {
    clearTimeout(globalTimer);
    res.status(400).json({
      error: {
        message: '"tool_choice" must be "auto" or "none"',
        type: 'invalid_request_error',
        param: 'tool_choice',
        code: 'invalid_request',
      },
    });
    return null;
  }
  let toolsEnabled = body.tool_choice !== 'none';

  /**
   * The `file` parts, by id, refused here when malformed: before the stream
   * opens and before anything is read, spent or reserved.
   */
  let fileRefs: Map<string, FilePartRef>;
  try {
    fileRefs = filePartsOf(messages, { latestTurnOnly: req.channelContext !== undefined });
  } catch (error: unknown) {
    if (!(error instanceof FilePartError)) throw error;
    clearTimeout(globalTimer);
    res.status(400).json({
      error: {
        message: error.message,
        type: 'invalid_request_error',
        param: 'messages',
        code: error.code,
      },
    });
    return null;
  }
  // Deep research is a request flag, never implied by the model (ADR 0012).
  const deepResearch = body.deepResearch as boolean | undefined;
  // Absent means ON, which is what every request did before the switch existed.
  const webSearch = machineTurn === null && body.webSearch !== false;
  const streamOptions = body.stream_options as { include_usage?: boolean } | undefined;
  const includeUsage = streamOptions?.include_usage === true;

  log.v1.info(
    {
      messageCount: messages.length,
      conversationId,
      deepResearch,
      webSearch,
    },
    'Processing messages',
  );

  // Verified channel binding supplies local identity, never a direct session.
  const localAccountId = req.user?.id ?? req.channelContext?.accountId;
  let autonomyRuntime: AutonomyRuntimeContext | null = null;
  // What was learned about the person ("Priority learnings") is about them: a turn with
  // personalization off reads none of it, as it reads no memory.
  if (localAccountId && personalization) {
    autonomyRuntime = await runAutonomyBeforeChat({
      userId: localAccountId,
      messages,
    }).catch(() => null);
  }

  // Determine if this is a direct user session.
  // A delegated service request has a person in `req.user`, but its principal
  // is still the verified application in `req.serviceApp`. Calling it a direct
  // session would erase the application boundary and expose direct-only
  // context/tools to a machine caller.
  const isDirectUserSession = !!req.user && !req.serviceApp;
  const isDelegatedServiceSession =
    !!req.user?.id && !!req.serviceApp && req.serviceActingAs?.userId === req.user.id;

  /**
   * A host tool that awaits its result is answered on the turn's control route, so it needs the
   * explicit-Stop turn id, a person's own session and a stream to dispatch it on
   * (`lib/chat/host-results.ts`). Refused rather than silently withheld: the host declared it.
   */
  if (
    hostAwaitsResults(host) &&
    (body.turnId === undefined ||
      !isDirectUserSession ||
      req.channelContext ||
      req.machineCredential ||
      body.stream !== true)
  ) {
    clearTimeout(globalTimer);
    res.status(400).json({
      error: {
        message:
          'Invalid host: a tool with awaitsResult needs a turnId, a streamed request and a person’s own session',
        type: 'invalid_request_error',
        param: 'host',
        code: 'invalid_host',
      },
    });
    return null;
  }

  /**
   * An agent id is an exact identity selector, never a hint.
   *
   * Validate it before opening SSE or reserving credits. API keys cannot select
   * a person's agent because they do not carry the direct user session whose
   * Oxy standing authorises it. Both that case and an unauthenticated direct
   * invocation use the same neutral error as a missing/private agent so this
   * boundary does not disclose whether the id exists.
   */
  let requestedAgentId: string | undefined;
  /**
   * A channel turn that names its gemie runs it, and a request cannot name another: a connected
   * account's answering gemie (ADR 0035; `null` is an account no gemie answers, whose turn is
   * refused), or the gemie whose own bot it is (ADR 0037, amendment). Authorised as unattended
   * work, with no bearer (`resolveTurnGemie`).
   */
  const channelGemieId =
    req.channelContext?.kind === 'account' || req.channelContext?.kind === 'gemie_bot'
      ? (req.channelContext.gemieId ?? null)
      : undefined;
  if (body.agentId !== undefined) {
    if (
      typeof body.agentId !== 'string' ||
      body.agentId === '' ||
      body.agentId.trim() !== body.agentId
    ) {
      res.status(400).json({
        error: {
          message: 'agentId must be a non-empty agent id.',
          type: 'invalid_request_error',
          param: 'agentId',
          code: 'invalid_agent_id',
        },
      });
      return null;
    }
    if (
      (!isDirectUserSession && !isDelegatedServiceSession && !req.channelContext) ||
      !localAccountId ||
      (channelGemieId !== undefined && body.agentId !== channelGemieId)
    ) {
      res.status(404).json({
        error: {
          message: 'The selected agent is unavailable.',
          type: 'invalid_request_error',
          param: 'agentId',
          code: 'agent_unavailable',
        },
      });
      return null;
    }
    // Preserve the caller's exact id. Trimming or name-based recovery would be
    // a different identity and is deliberately not attempted.
    requestedAgentId = body.agentId;
  }

  /**
   * The skills the person picked for this message, by name.
   *
   * The same three-state shape the connector selector uses: omitted lets the
   * model discover from the index, `null` withholds skills entirely, and an
   * array names the ones to inline. Whether a name is REACHABLE is not decided
   * here — `buildSkillRuntime` resolves every name against what this account
   * actually installed, so an unknown one is ignored rather than 400ing a chat
   * over a stale composer selection.
   */
  let selectedSkillNames: string[] | null | undefined;
  if (body.skillIds === undefined || body.skillIds === null) {
    selectedSkillNames = body.skillIds as null | undefined;
  } else if (
    !Array.isArray(body.skillIds) ||
    body.skillIds.some((name: unknown) => typeof name !== 'string')
  ) {
    res.status(400).json({
      error: {
        message: 'skillIds must be an array of skill names, or null.',
        type: 'invalid_request_error',
        param: 'skillIds',
        code: 'invalid_skill_ids',
      },
    });
    return null;
  } else {
    selectedSkillNames = (body.skillIds as string[])
      .map((name) => name.trim())
      .filter((name) => name !== '');
  }

  let mcpServerId: string | null | undefined;
  if (body.mcpServerId === undefined || body.mcpServerId === null) {
    mcpServerId = body.mcpServerId;
  } else if (typeof body.mcpServerId !== 'string' || body.mcpServerId.trim() === '') {
    res.status(400).json({
      error: {
        message: 'mcpServerId must be a connector id or null.',
        type: 'invalid_request_error',
        param: 'mcpServerId',
        code: 'invalid_mcp_server_id',
      },
    });
    return null;
  } else if (!isDirectUserSession || !req.user?.id) {
    res.status(400).json({
      error: {
        message: 'The selected connector is unavailable.',
        type: 'invalid_request_error',
        param: 'mcpServerId',
        code: 'mcp_server_unavailable',
      },
    });
    return null;
  } else {
    const selectedServer = await findMcpServerForUser(getDb(), body.mcpServerId, req.user.id);
    if (selectedServer?.status !== 'running') {
      res.status(400).json({
        error: {
          message: 'The selected connector is unavailable.',
          type: 'invalid_request_error',
          param: 'mcpServerId',
          code: 'mcp_server_unavailable',
        },
      });
      return null;
    }
    mcpServerId = selectedServer.id;
  }
  /**
   * What this request runs on, resolved at the boundary and once (ADR 0012):
   *
   *  - **a power level** — `auto`, `instant`, `medium`, `high`, `xhigh`, `pro`
   *    or `ultra` (ADR 0014): Oxy picks the model of that level per request.
   *    What Alia's own app sends.
   *  - **`publisher/model`** — a model from Oxy's catalogue, as `GET /catalogue`
   *    lists it. Anything the catalogue does not offer for chat is a 400
   *    `model_not_found`.
   *  - **absent** — the `auto` power level.
   *  - **`local/<runtime>/<model>`** — the caller's own machine, below.
   */
  if (
    body.model !== undefined &&
    body.model !== null &&
    (typeof body.model !== 'string' || body.model.trim() === '')
  ) {
    clearTimeout(globalTimer);
    res.status(400).json({
      error: {
        message:
          'model must be a power level (auto, instant, medium, high, xhigh, pro, ultra), a model id from GET /catalogue, or omitted for auto.',
        type: 'invalid_request_error',
        param: 'model',
        code: 'invalid_model',
      },
    });
    return null;
  }
  const surface = promptSurfaceOf(body.surface);
  if (surface === null) {
    clearTimeout(globalTimer);
    res.status(400).json({
      error: {
        message: `surface must be one of: ${PROMPT_SURFACES.join(', ')}.`,
        type: 'invalid_request_error',
        param: 'surface',
        code: 'invalid_surface',
      },
    });
    return null;
  }
  /**
   * A model served by the caller's OWN machine short-circuits the resolver.
   *
   * `local/<runtimeId>/<model>` names no Alia route, holds no credential and
   * belongs to no tier, so every question the resolver answers — which key,
   * which deployment, which fallback order — is the wrong question for it. It
   * is also why the gates below are skipped rather than passed: there is no
   * plan that grants someone their own hardware, and nothing to bill for using
   * it. See `lib/inference/user-runtime-bridge.ts`.
   */
  const localRuntime: UserRuntimeSelection | null = parseUserRuntimeModel(body.model);
  /**
   * The person's own ChatGPT on their computer (ADR 0047). `computerUserId` is set only for their
   * own interactive turn with the switch on and the model selected (`chatgpt-routing.ts`); the
   * turn is otherwise a normal hosted one. It is a hosted turn FIRST — reserved, gated and
   * recorded like any — whose model hop tries their computer, so a computer that cannot answer
   * costs the turn nothing but the one-line notice. `computerSelected` is a stale or foreign
   * selection (a channel, a service caller): answered by `auto`, never by their computer.
   */
  const computerSelected = chatgptRelayEnabled() && selectedChatgptComputer(body.model);
  const computerUserId =
    localRuntime === null && computerSelected
      ? chatgptComputerUserOf(chatgptTurnShape(req, body, deepResearch === true))
      : null;
  const computer = computerUserId === null ? null : await chatgptComputerOf(computerUserId);
  if (computerUserId !== null) toolsEnabled = false;
  /**
   * The resolution a local turn uses in place of `resolveModel`.
   *
   * Built inside the gate below rather than in the prefetch, because that is
   * where the owner's id is known to exist: `userRuntimeCanServe` cannot answer
   * true without one, so the narrowing here is the same fact the gate already
   * established rather than an assertion on top of it.
   */
  let localResolved: ResolvedModel | null = null;
  if (localRuntime !== null) {
    /**
     * Checked BEFORE the stream opens. A tab that has since been closed is the
     * ordinary case, not an exceptional one, and answering it with a refusal
     * the picker can act on beats a turn that dies after the headers are out.
     *
     * An unauthenticated caller is refused by the same condition, and that
     * matters more than it looks: this is the one turn that reserves no
     * credits, so "no user" must never mean "no billing".
     */
    const owner = req.user?.id;
    if (owner === undefined || !(await userRuntimeCanServe(owner, localRuntime))) {
      clearTimeout(globalTimer);
      const refusal = {
        message: redactUnsafeDetail(
          `"${String(body.model)}" is served by your own device, and no device offering it is connected. ` +
            'Open Alia where that model runs, then try again.',
        ),
        type: 'invalid_request_error',
        param: 'model',
        code: 'local_runtime_unavailable',
      };
      if (sse.sent) {
        sse.writeError(refusal);
      } else {
        res.status(409).json({ error: refusal });
      }
      return null;
    }

    localResolved = {
      provider: USER_RUNTIME_PROVIDER,
      /**
       * Who released the model is genuinely unknown: the person typed a tag
       * their own server recognises, and Alia has no table mapping it to a
       * publisher. Unknown is recorded as unknown — a guess would be a
       * provenance claim nothing measured.
       */
      publisher: 'unknown',
      model: localRuntime.model,
      modelId: localRuntime.model,
      /**
       * Kaana does not serve this and never can: the deployment is a process on
       * the caller's own machine, reachable from one place that is not a
       * datacentre. `null` is the honest answer rather than an omission, and it
       * is what keeps `getAIModel` out of the Kaana branch entirely.
       */
      oxyInferenceTarget: null,
      keyConfig: {
        provider: USER_RUNTIME_PROVIDER,
        modelId: localRuntime.model,
        userRuntime: { userId: owner, runtimeId: localRuntime.runtimeId },
      },
      catalogue: null,
      powerLevel: null,
    };
  }

  /**
   * A local turn may not escalate into inference Alia pays for.
   *
   * This is the whole safety argument for reserving no credits. The saving is
   * real only while the turn stays on the person's own hardware, and one
   * request flag takes it straight back off:
   *
   *  - **`deepResearch`** runs `lib/research/research-engine.ts`, which resolves
   *    hosted catalogue models and calls them several times per turn. `lib/chat-modes/deep-research-handler.ts`
   *    finalizes credits under `if (creditReservation)`, so with no reservation
   *    that work is charged to nobody.
   *
   * Refused rather than silently downgraded: a person who asked for deep
   * research and got an ordinary answer has been told something untrue about
   * the turn they paid nothing for. The composer hides the control for a local
   * model; this is what answers a client that asks anyway. `sendMessage`, the
   * other way into hosted inference, is withheld by `lib/tool-pipeline.ts`.
   *
   * The `deepResearch` TOOL is withheld separately, in `lib/tool-pipeline.ts` —
   * the model can reach the same engine by calling it, and a flag check here
   * would not see that.
   */
  if (localRuntime !== null && deepResearch === true) {
    clearTimeout(globalTimer);
    const refusal = {
      message:
        'Deep research runs on hosted models, so it is not available for a model running on your device. Pick a model from the catalogue to use it.',
      type: 'invalid_request_error',
      param: 'deepResearch',
      code: 'local_runtime_capability_unavailable',
    };
    if (sse.sent) {
      sse.writeError(refusal);
    } else {
      res.status(400).json({ error: refusal });
    }
    return null;
  }

  /**
   * The hosted model, resolved BEFORE any credit is reserved or the stream is
   * opened, so an unknown model is a plain 400 rather than a refund. The
   * catalogue read is cached (`lib/models/catalogue.ts`).
   */
  // Rooms have their own handler. Machine, service, channel and private-device turns
  // retain their own routing contracts.
  const personalHostedAlia =
    !req.serviceApp &&
    !req.machineCredential &&
    !req.channelContext &&
    (requestedAgentId === undefined || requestedAgentId === ALIA_GEMIE_ID) &&
    localResolved === null &&
    !computerSelected;
  let requested = personalHostedAlia && body.model === 'instant' ? undefined : body.model;
  let requestedEffort = body.reasoningEffort;
  let checkedEntitlements: Promise<Entitlements | null> | undefined;
  let validateDiscardedModel: string | undefined;
  if (
    personalHostedAlia &&
    ((requested != null && requested !== 'auto') || requestedEffort != null)
  ) {
    checkedEntitlements = req.user?.id
      ? readAccountBillingEntitlements(req.user.id, req.accessToken).catch(() => null)
      : Promise.resolve(null);
    if ((await checkedEntitlements)?.features['power-selector'] !== true) {
      // Validate stale catalogue ids as usual; only the automatic route is used for the turn.
      if (typeof requested === 'string' && !isPowerLevel(requested))
        validateDiscardedModel = requested;
      requested = undefined;
      if (isReasoningEffort(requestedEffort)) requestedEffort = undefined;
    }
  }
  let resolved: ResolvedModel;
  if (localResolved !== null) {
    resolved = localResolved;
  } else if (computerSelected) {
    const auto = resolveDefaultModel();
    resolved =
      computerUserId === null
        ? auto
        : {
            ...auto,
            keyConfig: {
              ...auto.keyConfig,
              computerChatgpt: {
                userId: computerUserId,
                agentId: computer?.agentId ?? null,
                state: newComputerTurnState(),
              },
            },
          };
  } else {
    try {
      if (validateDiscardedModel !== undefined) await resolveModel(validateDiscardedModel);
      resolved =
        typeof requested === 'string' ? await resolveModel(requested) : resolveDefaultModel();
    } catch (err: unknown) {
      clearTimeout(globalTimer);
      const refusal =
        err instanceof ModelNotFoundError
          ? {
              message: err.userMessage,
              type: 'invalid_request_error',
              param: 'model',
              code: ModelNotFoundError.WIRE_CODE,
            }
          : {
              message: 'No models available. Please try again.',
              type: 'server_error',
              param: 'model',
              code: 'model_not_available',
            };
      if (!(err instanceof ModelNotFoundError)) log.v1.error({ err }, 'Error resolving model');
      if (sse.sent) {
        sse.writeError(refusal);
      } else {
        res.status(err instanceof ModelNotFoundError ? 400 : 503).json({ error: refusal });
      }
      return null;
    }
  }
  // A local turn is named by the full `local/<runtime>/<model>` the person
  // picked; `resolved.modelId` is only the runtime's own tag.
  const modelId = localRuntime === null ? resolved.modelId : String(body.model);
  const requestedModel = typeof requested === 'string' && !computerSelected ? requested : modelId;

  /**
   * The effort level: `low` | `medium` | `high`, and only one the model
   * declares in its catalogue `reasoningEfforts`. A local model takes none.
   * A power level sets its own effort; a caller's explicit one wins and Oxy
   * keeps only the level's models that accept it.
   */
  let reasoningEffort: ReasoningEffort | null = null;
  if (requestedEffort !== undefined && requestedEffort !== null) {
    const offered: readonly ReasoningEffort[] =
      resolved.powerLevel !== null
        ? REASONING_EFFORTS
        : (resolved.catalogue?.reasoningEfforts ?? []);
    if (!isReasoningEffort(requestedEffort) || !offered.includes(requestedEffort)) {
      clearTimeout(globalTimer);
      const refusal = {
        message: redactUnsafeDetail(
          offered.length === 0
            ? `"${modelId}" does not take a reasoning effort.`
            : `reasoningEffort must be one of: ${offered.join(', ')} for "${modelId}".`,
        ),
        type: 'invalid_request_error',
        param: 'reasoningEffort',
        code: 'invalid_reasoning_effort',
      };
      if (sse.sent) {
        sse.writeError(refusal);
      } else {
        res.status(400).json({ error: refusal });
      }
      return null;
    }
    reasoningEffort = requestedEffort;
  }

  // What the client says about where the turn happens: its `clientContext` (a channel's, an
  // embedding app's), or the first system message of an OpenAI-shaped request. Context of the
  // turn, never a message of the conversation: the saver stores neither.
  let clientContext: string | undefined;
  if (typeof body.clientContext === 'string' && body.clientContext.trim() !== '') {
    clientContext = body.clientContext;
  } else if (messages.length > 0 && messages[0].role === 'system') {
    clientContext = messages[0].content as string;
  }

  // For streaming requests, send SSE headers immediately — before any async work.
  // This gives the client instant feedback that the connection is established and
  // prevents proxy timeouts during pre-stream operations.
  if (body.stream === true) {
    sse.openEarly();
  }

  // --- PARALLEL PRE-STREAMING OPERATIONS ---
  // Run independent operations concurrently to reduce time-to-first-token
  const preStreamStart = Date.now();

  const creditAccountId = localAccountId;
  /**
   * Whether this turn is paid from a local account's credits: a person's own session, or a
   * verified channel turn (a gemie bot's person, a connected account, a linked system bot), whose
   * request the integrations workload carries. A channel turn used to be read as a service call,
   * reserving nothing and refused nothing, so it ran hosted inference unmetered whatever the
   * balance. A delegated service request is paid where its delegation is.
   */
  const paidHere =
    creditAccountId !== undefined && (!req.serviceApp || req.channelContext !== undefined);
  /**
   * The person's memory, profile, entitlements and the turn's agent are the
   * turn's INPUTS, read from an identity by `lib/chat/turn-inputs.ts` — the
   * same reads a voice call makes (ADR 0017 §3). The agent is the one this
   * TURN is for, named by the request rather than inferred; `loadTurnAgent`
   * owns the authorisation and an unresolvable selector is never `none`.
   */
  /** Which Oxy app this turn comes from, read once from its app assertion (ADR 0021). */
  const surfaceApplicationId = await appSurfaceOf(req);
  const identity = {
    oxyUserId: localAccountId,
    accessToken: req.accessToken,
    isDirectUserSession,
    requestedAgentId,
    channelGemieId,
    surfaceApplicationId,
    loadUserMemory: personalization,
  };
  const turnGemie = resolveTurnGemie(identity);
  const turnInputs = prefetchTurnInputs(identity, turnGemie, checkedEntitlements);

  /**
   * What the turn uses that an agent can gate — its attachments, deep research,
   * a `pro`/`ultra` level — is ADMITTED before any credit is reserved (ADR 0020
   * §6): the agent's gates are checked, every document is read as the person,
   * and only then is each gated use spent. A refusal at any step reserves
   * nothing. A turn with nothing to admit (no document, and no agent or nothing
   * it could gate) skips all of it and reserves in parallel with the reads, as
   * before.
   */
  const turnRequestId = aliaRequestId ?? randomUUID();
  const featureUses = turnFeatureUsesOf(messages, turnRequestId, {
    deepResearch: deepResearch === true,
    powerLevel: resolved.powerLevel,
  });
  /** A hosted model named exactly, which no power-level gate can see (`admitTurnFeatures`). */
  const exactHostedModel = localRuntime === null && resolved.powerLevel === null;
  /**
   * Waits on the gemie alone (Alia's is cached), never on the other reads, so the reservation still
   * runs beside them. A gemie with no feature gates has nothing to admit unless a document came.
   */
  const admission: Promise<FeatureAdmission> = turnGemie.then((resolution: TurnAgentResolution) =>
    fileRefs.size === 0 &&
    (resolution.kind !== 'agent' ||
      Object.keys(resolution.agent.featureGates).length === 0 ||
      (featureUses.length === 0 && !exactHostedModel))
      ? { ok: true as const, files: new Map() }
      : admitTurnFeatures({
          turnAgent: Promise.resolve(resolution),
          uses: featureUses,
          fileRefs,
          exactHostedModel,
          person: {
            accountId: localAccountId,
            channel: req.channelContext !== undefined,
            // The person's own session only: a service token is not them.
            ownSession: isDirectUserSession,
            runId: turnRequestId,
          },
          modelAcceptsFiles: resolved.catalogue?.inputModalities.includes('file') === true,
        }),
  );

  /**
   * The reservation promise is kept apart from the batch: a sibling read that
   * rejects must not strand a reservation that lands afterwards. It never
   * rejects itself (its own catch turns a fault into `error: true`).
   */
  const reserve = admission.then((admitted) =>
    admitted.ok && creditAccountId !== undefined && paidHere && localRuntime === null
      ? (async () => {
          signal?.throwIfAborted();
          await getOrCreateUserCredits(creditAccountId);
          // The rolling window first (`lib/usage-window.ts`): a turn that
          // would start with it spent reserves nothing and is refused below.
          // It fails OPEN — a window that cannot be read never stops a turn;
          // the balance still bounds it.
          // An account Oxy says holds no grant keeps legacy funding; an Oxy that
          // cannot answer is NOT that, and refuses the turn below (503).
          // The person's own session reads their grants with their bearer; a channel turn has
          // none (the integrations workload carries it), so its account's grants are read as a
          // service, as background work reads them. Without them it could spend only the legacy
          // balance, and was refused with a subscription allowance left.
          const readSnapshot =
            req.user?.id === creditAccountId && req.accessToken
              ? () => readConfiguredProductCreditSnapshot(creditAccountId, req.accessToken)
              : req.channelContext !== undefined
                ? () => readConfiguredProductCreditSnapshotForService(creditAccountId)
                : undefined;
          const productCreditSnapshot = readSnapshot
            ? await productCreditSnapshotOrNone(readSnapshot)
            : undefined;
          const shared = await readSharedOneCredits(creditAccountId);
          const window = await usageWindowFor(
            creditAccountId,
            shared?.productAllowance?.planId ??
              productCreditPlanId(productCreditSnapshot, creditAccountId),
          );
          if (window?.exhausted) {
            return {
              reservation: null,
              error: false as const,
              window,
              authorityUnavailable: false,
            };
          }
          const priceBook = await captureCreditPriceBook();
          signal?.throwIfAborted();
          const reservation = await reserveCredits(creditAccountId, undefined, {
            priceBook,
            requestedModel,
            aliaRequestId,
            productCreditSnapshot,
            recoverAfterMs: CHAT_HOLD_RECOVERY_MS,
          });
          if (reservation?.productAllocationId && readSnapshot)
            reservation.refreshProductCreditSnapshot = readSnapshot;
          return { reservation, error: false as const, window: null, authorityUnavailable: false };
        })().catch((error) => {
          if (error instanceof ProductCreditAuthorityUnavailableError) {
            log.v1.warn({ err: error }, 'Product credit authority unavailable');
            return {
              reservation: null,
              error: false as const,
              window: null,
              authorityUnavailable: true,
            };
          }
          log.v1.error({ err: error }, 'Error reserving credits');
          return {
            reservation: null,
            error: true as const,
            window: null,
            authorityUnavailable: false,
          };
        })
      : {
          reservation: null,
          error: false as const,
          window: null as UsageWindow | null,
          authorityUnavailable: false,
        },
  );

  let batch: [FeatureAdmission, Awaited<typeof reserve>, Awaited<typeof turnInputs>];
  try {
    batch = await Promise.all([admission, reserve, turnInputs]);
  } catch (error) {
    // A reservation taken while the batch was failing is released, not leaked.
    const landed = await reserve.catch(() => null);
    if (landed?.reservation) await refundReservation(landed.reservation);
    throw error;
  }
  const [admitted, creditResult, { userMemory, oxyUser, entitlements, turnAgent }] = batch;

  log.v1.info({ durationMs: Date.now() - preStreamStart }, 'Pre-stream setup complete');

  /**
   * An attachment the turn may not carry. Nothing was reserved: admission runs
   * before the reservation and the reservation does not run after a refusal.
   */
  if (!admitted.ok) {
    clearTimeout(globalTimer);
    if (sse.sent) {
      sse.writeError(admitted.refusal);
    } else {
      res.status(admitted.status).json({ error: admitted.refusal });
    }
    return null;
  }

  /**
   * A turn with an external agent (ADR 0030 §3) is answered by the person's own CLI, on their own
   * subscription, on their own computer: it costs nothing here, so nothing here may refuse it for
   * credits, a spent plan window or a credit authority that is down. Only a person's own session
   * reaches it (`chat-completions.ts`); the reservation taken above, if any, is refunded at the
   * route's release point, as it always was.
   */
  // An external agent is always a `local` gemie (ADR 0036), so only those are looked up: no other
  // turn pays for the question.
  const externalTurn =
    isDirectUserSession &&
    turnAgent.kind === 'agent' &&
    turnAgent.agent.identity.source === 'local' &&
    (await isExternalAgent(turnAgent.agent._id));

  /**
   * The fallback turn this out-of-credits request may run as, or `null` to refuse it.
   *
   * Only the person's own interactive turn qualifies: their session, or a channel that verified it
   * is them. Voice is spoken and unattended, a machine turn has its own payer, and neither is a
   * person reading a reply they can act on.
   */
  const admitCreditsFallback = async (): Promise<CreditReservation | null> => {
    if (
      localAccountId === undefined ||
      machineTurn !== null ||
      body.responseMode === 'voice' ||
      !(isDirectUserSession || req.channelContext?.kind === 'gemie_bot')
    )
      return null;
    try {
      return await reserveFallbackCredits(localAccountId, deviceHashOf(req, fallbackDay()));
    } catch (error) {
      // A budget that cannot be read is a budget that is not there: the person gets the refusal
      // they always got, never an unmetered turn.
      log.v1.error({ err: error }, 'Error reserving fallback credits');
      return null;
    }
  };

  // Validate credit reservation
  // Only return 402 if reserveCredits explicitly returned null (insufficient credits),
  // not if there was a DB error (original behavior: continue without credits on error)
  let creditReservation = creditResult.reservation;
  try {
    /**
     * A local turn arrives here with no reservation and no error, which is
     * exactly the shape this branch reads as "out of credits" — so the skip has
     * to be repeated here and not only where the reservation is taken. Missed,
     * every local turn 402s before reaching a model, and the person is told to
     * buy credits for running a model on their own hardware.
     */
    /**
     * The plan's rolling window is spent. A 429 the clients already read as a
     * limit to wait out: `retryAfter` is when the oldest spending turn in the
     * window ages out, and it drives the usage dialog's countdown.
     */
    if (!externalTurn && creditResult.window?.exhausted) {
      clearTimeout(globalTimer);
      const window = creditResult.window;
      // When it resets is kept for the conversation, and may answer it then (ADR 0051).
      const notice =
        isDirectUserSession && req.user?.id && window.resetsAt && turnAgent.kind === 'agent'
          ? await noteUsageLimit({
              oxyUserId: req.user.id,
              conversationId,
              agentId: turnAgent.agent._id,
              assistantMessageId,
              messages,
              source: 'plan_window',
              resetsAt: window.resetsAt,
              shape: {
                stream: body.stream === true,
                deepResearch: deepResearch === true,
                voice: body.responseMode === 'voice',
                personalization,
                boundToRequest:
                  host !== undefined ||
                  Boolean(body.mcpServerId) ||
                  (Array.isArray(body.skillIds) && body.skillIds.length > 0) ||
                  Array.isArray(body.tools),
              },
            })
          : undefined;
      const windowError = {
        ...notice,
        message: `You've reached your ${window.hours}-hour usage limit. It frees up as your earlier messages age out.`,
        type: 'rate_limit_error',
        param: null,
        code: 'USAGE_WINDOW_EXCEEDED',
        retryAfter: secondsUntilReset(window),
        suggestedAction: 'wait',
        details: {
          limitType: 'usage_window',
          current: window.used,
          limit: window.limit,
          tier: entitlements?.planId ?? null,
        },
      };
      if (sse.sent) {
        sse.writeError(windowError);
      } else {
        res.status(429).json({ error: windowError });
      }
      return null;
    }

    // Oxy could not say whether this account holds a product grant. Never read
    // as "no grant" (legacy funding) and never as "out of credits" (402).
    if (!externalTurn && creditResult.authorityUnavailable) {
      clearTimeout(globalTimer);
      const unavailable = {
        message: 'Credits are temporarily unavailable. Try again in a moment.',
        type: 'api_error',
        param: null,
        code: 'PRODUCT_CREDITS_UNAVAILABLE',
      };
      if (sse.sent) {
        sse.writeError(unavailable);
      } else {
        res.status(503).json({ error: unavailable });
      }
      return null;
    }

    if (
      !externalTurn &&
      paidHere &&
      !creditReservation &&
      !creditResult.error &&
      localRuntime === null
    ) {
      /**
       * Out of credits. The person's own interactive turn is answered on the platform-funded
       * fallback while today's budget holds (`lib/credits-fallback.ts`); a voice call, a machine, a
       * contact on someone's connected account and a spent budget are refused as ever.
       */
      creditReservation = await admitCreditsFallback();
      if (creditReservation) {
        body.max_tokens = Math.min(
          typeof body.max_tokens === 'number' ? body.max_tokens : Number.POSITIVE_INFINITY,
          CREDITS_FALLBACK_LIMITS.maxOutputTokens,
        );
      }
    }

    if (
      !externalTurn &&
      paidHere &&
      !creditReservation &&
      !creditResult.error &&
      localRuntime === null
    ) {
      clearTimeout(globalTimer);
      const creditError = {
        message: "You've run out of credits. Add more or upgrade your plan to continue.",
        type: 'invalid_request_error',
        param: null,
        code: 'INSUFFICIENT_CREDITS',
      };
      if (sse.sent) {
        sse.writeError(creditError);
      } else {
        res.status(402).json({ error: creditError });
      }
      return null;
    }

    /**
     * A turn that named an agent we could not verify is REFUSED, never answered
     * by somebody else.
     *
     * This is the second, independent cause of the symptom `#453` fixed: the
     * client goes on rendering the agent's name and colour around the reply, so
     * substituting Alia tells the person they are talking to Claudio while Alia
     * answers. An identity failure cannot resolve to "you are someone else"; it
     * either fails or says so out loud, and this is the surface with nowhere to
     * say it.
     *
     * 502 because nothing about the request is wrong and retrying may work, and
     * it is `refusalStatus`/`refusalMessage`'s own answer for this refusal rather
     * than a second opinion about it. The reservation is refunded, matching every
     * other branch here that rejects a request after credits were held — an exit
     * that neither charges nor refunds silently costs the person a credit.
     */
    if (turnAgent.kind === 'identity_unavailable') {
      if (creditReservation) await refundReservation(creditReservation);
      clearTimeout(globalTimer);
      const refusal = {
        message: refusalMessage('identity_unavailable'),
        type: 'server_error',
        param: 'agentId',
        code: 'IDENTITY_UNAVAILABLE',
      };
      if (sse.sent) {
        sse.writeError(refusal);
      } else {
        res.status(refusalStatus('identity_unavailable')).json({ error: refusal });
      }
      return null;
    }

    if (turnAgent.kind === 'resolution_unavailable') {
      if (creditReservation) await refundReservation(creditReservation);
      clearTimeout(globalTimer);
      const refusal = {
        message: 'The selected agent could not be resolved. Please try again.',
        type: 'server_error',
        param: 'agentId',
        code: 'AGENT_RESOLUTION_UNAVAILABLE',
      };
      if (sse.sent) {
        sse.writeError(refusal);
      } else {
        res.status(503).json({ error: refusal });
      }
      return null;
    }

    /**
     * Missing and unauthorised are deliberately the same public refusal. The
     * typed internal reason remains useful for tests and telemetry, but exposing
     * it would let a caller probe private agent ids. Most importantly, neither
     * outcome falls through to Alia: a turn that named a gemie is never answered
     * by the default one.
     */
    if (turnAgent.kind === 'unavailable') {
      if (creditReservation) await refundReservation(creditReservation);
      clearTimeout(globalTimer);
      const refusal = {
        message: 'The selected agent is unavailable.',
        type: 'invalid_request_error',
        param: 'agentId',
        code: 'agent_unavailable',
      };
      if (sse.sent) {
        sse.writeError(refusal);
      } else {
        res.status(404).json({ error: refusal });
      }
      return null;
    }

    /** The gemie this turn is for: the one it named, or Alia's (`lib/chat/turn-inputs.ts`). */
    const linkedAgent = turnAgent.agent;

    // Another person's gemie is never answered by this person's computer (ADR 0047).
    if (
      computerUserId !== null &&
      !gemieMayUseComputer({
        requestedAgentId,
        agentOwnerId: linkedAgent.ownerOxyAccountId,
        userId: computerUserId,
      })
    ) {
      resolved = resolveDefaultModel();
      toolsEnabled = body.tool_choice !== 'none';
    }

    // The caller's already verified machine bearer reaches only Oxy inference,
    // which revalidates it and derives the application's payer. Never fall back
    // to Alia's process credential for this lane. An agent turn has no payer of
    // its own: the person present pays (ADR 0020 §4).
    const inferenceServiceToken: string | undefined = machineTurn?.bearer;

    /**
     * Skills, after the batch rather than inside it: the candidate set includes
     * the skills linked to whichever agent this conversation runs, and that agent
     * is one of the things the batch resolves.
     *
     * Available to API-key callers too, unlike the prompt fragment this replaces.
     * Authorization is now an install owned by `req.user.id`, and a developer key
     * carries its owner's account — so scoping it to interactive sessions would
     * withhold a person's own skills from their own API key for no reason.
     */
    const skills = localAccountId
      ? await buildTurnSkills({
          oxyUserId: localAccountId,
          linkedAgent,
          selectedSkillNames,
        })
      : null;

    /** The fallback runs on the cheapest level whatever was asked, resolved only once it is admitted. */
    const creditsFallback = creditReservation?.fallback !== undefined;
    const fallbackModel = creditsFallback ? resolveFallbackModel() : null;

    log.v1.info(
      {
        provider: (fallbackModel ?? resolved).provider,
        modelId: fallbackModel?.modelId ?? modelId,
      },
      'Using provider',
    );

    return {
      body,
      messages,
      conversationId,
      assistantMessageId,
      truncateFrom,
      reasoningEffort: creditsFallback ? null : reasoningEffort,
      responseMode: body.responseMode === 'voice' ? 'voice' : null,
      host,
      personalization,
      toolsEnabled: toolsEnabled && !creditsFallback,
      files: admitted.files,
      earlierFilesInWords: req.channelContext !== undefined,
      featureUses,
      deepResearch: creditsFallback ? false : deepResearch,
      webSearch: webSearch && !creditsFallback,
      mcpServerId: creditsFallback ? null : mcpServerId,
      includeUsage,
      isDirectUserSession,
      personPresent: isDirectUserSession || req.channelContext?.kind === 'gemie_bot',
      requestedModel,
      surface,
      isLocalRuntime: localRuntime !== null,
      clientContext,
      userMemory,
      oxyUser,
      skills: skills ?? EMPTY_SKILL_RUNTIME,
      entitlements,
      linkedAgent,
      surfaceApplicationId,
      inferenceServiceToken,
      creditReservation,
      creditsFallback,
      resolved: fallbackModel ?? resolved,
      modelId: fallbackModel?.modelId ?? modelId,
      autonomyRuntime,
    };
  } catch (error) {
    // Everything below can throw (a skills lookup, a memory recall). Whatever
    // is thrown, the route never receives this context, so its single release
    // point cannot see the reservation: it is given back here.
    if (creditReservation) await refundReservation(creditReservation);
    throw error;
  }
}
