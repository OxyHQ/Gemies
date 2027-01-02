import { readAgentApprovalSetting } from '../db/agents/agentApprovalSettings.js';
import {
  applyApprovalPolicy,
  type ActionApprovalGate,
  type ApprovalExecutors,
} from './approvals/policy.js';
import { oxyToolEffects } from './agent/governance.js';
import { copyToolEffects, declareToolEffect, isOxyAppTool } from './agent/tool-effects.js';
import { listOxyAppCatalogs } from './tools/oxy-services.js';
/**
 * THE tool assembler. There is exactly one, and `__tests__/one-assembler.test.ts`
 * is what keeps it that way.
 *
 * ## What it replaced, and what that cost
 *
 * There were FIVE, with no shared code: this one, `buildChatTools`
 * (`services/chat.service.ts`, the Telegram path), `buildActions`
 * (`lib/agent/actions.ts`, the autonomous runner), `buildTriggerTools`
 * (`lib/trigger-engine.ts`) and an inline `ToolSet` literal in
 * `routes/internal.ts` that no census over exported names could see.
 *
 * They diverged in ways nobody chose:
 *
 *  - Only THIS one included `buildOxyServiceTools`, so an agent answering on
 *    its owner's Telegram bot could not reach a single first-party Oxy service.
 *  - Only `buildChatTools` included `canvas` and the former trigger-management
 *    tools, so the main chat could not create proactive work and Telegram could.
 *  - The Telegram tool had TWO NAMES for one factory — `sendTelegram` here,
 *    `sendTelegramMessage` in the other three — so a prompt or a skill naming
 *    one silently did nothing on the other paths. `sendTelegramMessage` won.
 *  - `buildTriggerTools` contributed nothing of its own at all: a pure subset.
 *
 * The collapse is a UNION, not an intersection. A capability that existed on
 * any path exists on all of them now, and what still differs does so because it
 * has a structural precondition — an SSE emitter to push events through, a live
 * session and plan to act on, a device to describe — never because of
 * which function happened to build the set.
 *
 * ## The gemie is an INPUT, and its configuration is what partitions the set
 *
 * `agent` says whose turn this is, and every turn has one: Alia is a gemie too
 * (ADR 0034 §2), and a turn that named none is hers. Before, the only identity
 * in scope was `userId`, so an agent saw exactly what its owner saw and no
 * partition was expressible. The gemie's `capabilityGrants`, read through its
 * `reach` (`readGemieGrants`), are that partition, and its `memoryStore`,
 * `mailbox` and `reach` decide whose memory, whose account and which Oxy lane.
 *
 * Two properties follow:
 *
 *  - **A gemie with no grants gets nothing** beyond `UNGRANTED_TOOLS`. The
 *    three vocabularies this replaced all defaulted the other way — a NULL
 *    `permissions` column meant ALLOWED — so an agent nobody had configured
 *    reached everything its owner could. `domain/capability-grants.ts` argues
 *    the reversal.
 *  - **Only a `reach = 'person'` gemie (Alia) reaches every row** of the
 *    instanced families: the person's own connectors and agents.
 *    A `grants` gemie's set answers `null` to an instance question only for a
 *    bare `agent` grant, so no persona can be mistaken for the person's own
 *    assistant.
 *
 * The grant is read at the point each tool is BUILT, never filtered out
 * afterwards. A filter would need its own copy of which tool belongs to which
 * family, free to drift from the vocabulary; and for the instanced families it
 * would mean fetching a connector's tools in order to discard them.
 */

import type { GatedPart } from './agent-features.js';
import { getToolResultBudget, wrapToolsWithTruncation } from './tools/result-truncation.js';
import type { ToolSet } from 'ai';
import { supportTenantGrant } from '../domain/capability-grants.js';
import { buildGrantedSupportTools, type SupportToolContext } from './support/tools.js';
import { isAliaMemoryTool } from './tools/oxy-tool-names.js';
import {
  getCurrentDateTool,
  webSearchTool,
  webScraperTool,
  generateFileTool,
  createSearchThreadTool,
  buildSendTelegramTool,
  buildAccountTools,
  createSearchAgentsTool,
  createAgentTool,
  listMyAgentsTool,
  updateAgentTool,
  createDeepResearchTool,
  createPlanPreviewTool,
  createAskUserQuestionTool,
  ASK_USER_QUESTION_TOOL,
  createSuggestNewConversationTool,
} from './tools/index.js';
import { getWeatherTool } from './tools/weather.js';
import { getMarketQuoteTool } from './tools/market.js';
import { getFairCoinTool } from './tools/faircoin.js';
import { buildMcpTools } from './tools/mcp.js';
import { getDb } from '../db/index.js';
import { listSpacePeerIds } from '../db/spaces/spaceRepository.js';
import { SPACE_NOTES_TOOL, buildSpaceNotesTool } from './agent/space-notes-tool.js';
import { ALIA_GEMIE_ID } from '../domain/alia-gemie.js';
import { buildSendMessageTool, type GemieChainDelivery } from './tools/send-message.js';
import {
  buildOxyServiceTools,
  type OxyRunScopeEntry,
  type OxyToolAutonomy,
} from './tools/oxy-services.js';
import { convertOpenAIToolsToToolSet, type OpenAITool } from './tool-converter.js';
import { buildHostTools, type AwaitedHostTurn, type HostRequest } from './host-tools.js';
import { log } from './logger.js';
import type { SSEEmitter } from './sse-emitter.js';
import type { HydratedAgent } from './agent-identity.js';
import {
  readGemieGrants,
  type CapabilityGrantSet,
  type InstancedToolSource,
} from '../domain/capability-grants.js';
import { gemieOxyAccountId, oxyActorFor } from './gemie-oxy-actor.js';
import type { DeviceInfo } from './tools/device-info.js';
import {
  applyRuntimePolicy,
  buildRuntimeTools,
  type AgentRuntimeContext,
} from './agent/actions.js';
import type { SkillRuntime } from './skills/runtime.js';
import { CANVAS_TOOL, canvasTool } from './tools/canvas.js';
import { buildAgentMemoryTool } from './agent/agent-memory-runtime.js';
import { buildMobileDeviceTools } from './tools/mobile-device.js';
import { buildCallsTool, type LiveCall } from './calls/calls-tool.js';
import { createGetDeviceInfoTool } from './tools/device-info.js';
import { createAutomationTool } from './tools/automation-create.js';
import {
  budgetTools,
  type BudgetedToolSet,
  type PriorToolCall,
  type ToolRouting,
} from './tool-budget.js';
import { requestInputBudgetBytes, type ModelInputLimits } from './inference/request-budget.js';
import { primaryToolNames } from './agent-primary-tools.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ForUserOptions {
  /** What a support gemie's tools are built from: only a turn of the guarded entry has it (ADR 0054). */
  support?: SupportToolContext;
  /** The signed-in person is chatting directly from their own app session. */
  pairedPhones?: boolean;
  userId: string;
  approvalGate?: ActionApprovalGate;
  accessToken?: string;
  /**
   * The caller holds a live user SESSION — an Oxy bearer, not a service token.
   *
   * Governs only what needs that bearer to exist: minting an agent under the
   * caller's own Oxy tree, and the agent-mode search and delegation tools.
   */
  isDirectSession: boolean;
  /**
   * Whether this turn acts for a specific PERSON and may touch their own data.
   *
   * The distinction `isDirectSession` could not make, and the reason the four
   * assemblers diverged: Telegram, a trigger and an autonomous run all act for
   * a real person while holding no session of their own, so each rebuilt the
   * personal tool set by hand and each ended up with a different one.
   *
   * FALSE for an API-key turn. A developer key carries its owner's `userId`, so
   * every one of these tools would compile and run — and would hand a key
   * HOLDER the key OWNER's memory, messaging accounts and triggers. That is what
   * `isDirectSession` was standing in for here, and it is now said directly.
   */
  actsForPerson: boolean;
  /**
   * The person themselves is in this turn, with their authority: their own session, or a channel
   * that verified it is them and holds the authority they granted (a gemie bot's person, ADR 0037
   * amendment). What only the person may ask for — creating a scheduled task — is offered then,
   * wherever the turn came from. Defaults to `isDirectSession`; an autonomous run, a trigger and a
   * contact writing to a connected account are not the person.
   */
  personPresent?: boolean;
  /**
   * The message this turn answers is the person's own words. Only then may a memory be recorded
   * as said by them, a special category be stored or a memory be forgotten
   * (`agent-memory-runtime.ts`). Defaults to a present person's own conversation: not nested in
   * another turn, not an autonomous run.
   */
  personSpeaking?: boolean;
  /** Names a public channel's own memory namespace. It carries no person's authority. */
  sharedChannelMemory?: { readonly key: string; readonly bindingId: string };
  /** The voice call this turn is speaking in, which its `calls` tool can hang up. */
  liveCall?: LiveCall;
  /**
   * The conversation this turn is in: a task it creates delivers each result there, so a task asked
   * for on Telegram answers on Telegram (`automation-create.ts`).
   */
  conversationId?: string;
  /**
   * The authenticated person present in this turn, when it is not `userId`.
   *
   * An agent's Oxy tools reach its OWNER's apps (the requester Oxy is told is
   * `agent.ownerOxyAccountId`), so they may only be built when the person the
   * agent is answering IS that owner. A stranger on an agent's Telegram bot, or
   * someone delegating to a public agent, is not — and must never be handed the
   * owner's inbox. `null` means nobody identifiable is present. Defaults to
   * `userId`.
   */
  requesterAccountId?: string | null;
  /**
   * The app the person is in, by the request's verified app assertion
   * (`lib/app-surface.ts`, ADR 0021). `sendMessage` and `searchAgents` reach
   * an agent Oxy confines to an app only from that app. Absent: no surface,
   * which reaches no confined agent — the safe answer for every turn with no
   * person's app behind it (a channel, a trigger, an autonomous run).
   */
  surfaceApplicationId?: string | null;
  /**
   * A gemie's turn that is not its live chat with the person: a member of a group room, or either
   * side of a conversation between gemies (`lib/tools/agent-turn.ts`). It never receives
   * `sendMessage`, the catalogue search, agent creation, automations, deep research or the SSE
   * tools: there is no surface to draw them, and a gemie that was written to never writes on.
   */
  nested?: boolean;
  /**
   * The person's own chat with this gemie that this turn is in — narrower than `conversationId`,
   * which a turn for a contact carries too. `sendMessage` exists only with it: a gemie that writes
   * to another continues HERE when the answer comes, and tells the person there (ADR 0042). Only a
   * caller that knows the person is the one in this chat hands it in — the chat route when the
   * person is present (`personPresent`: the app, or their gemie's own Telegram bot) and an external
   * agent's tool lane after checking it (`lib/external-agents/tool-server.ts`). Absent (a contact
   * on a connected account, a voice call, an unattended run): the gemie cannot write to gemies.
   */
  gemieChat?: string;
  /**
   * A nested turn of the gemie that wrote first in a chain between gemies, reading the answer
   * (`lib/chat/gemies/engine.ts`): it may write once more, to `peerId` only, through `deliver`.
   * Absent once the chain has no room left.
   */
  gemieChain?: { readonly peerId: string; readonly deliver: GemieChainDelivery };
  /**
   * The attachments this turn carries (`turnFeatureUsesOf`), so the gates of a gemie this turn
   * writes to are applied to what it could be handed (ADR 0020 §6). Absent: none.
   */
  attachments?: readonly GatedPart[];
  requestId?: string;
  /** Correlation id shared by every Oxy subaction in this run. */
  runId?: string;
  /** Maximum autonomy already selected by the direct request or automation. */
  oxyAutonomy?: OxyToolAutonomy;
  /** Exact durable Oxy authorizations for a normalized background run. */
  oxyRunScope?: Readonly<Record<string, OxyRunScopeEntry>>;
  /** Whether a structured run may still act; asked before each scoped Oxy call. */
  oxyRunIsOpen?: () => Promise<boolean>;
  onOxyStepStatus?: (
    stepId: string,
    status: 'running' | 'succeeded' | 'failed',
    auditEventId?: string,
  ) => Promise<void>;
  /**
   * Whether this turn may use tools AT ALL. No default: every caller states it.
   *
   * Background automation stages pass this explicitly after their exact action
   * authorizations have been resolved. A default would let a new call site
   * accidentally widen a run.
   */
  toolsEnabled: boolean;
  /**
   * The gemie this turn is FOR, already resolved and authorised: the one the
   * turn named, or Alia's (`lib/alia-gemie.ts`) when it named none. It is an
   * input rather than something worked out from `userId` — see the file comment.
   */
  agent: HydratedAgent;
  /**
   * The device on the other end, when the surface knows it.
   *
   * A structural precondition: `getDeviceInfo` can only describe a device that
   * was described to us. Came from `buildChatTools`, whose Telegram caller has
   * one and whose other callers did not.
   */
  deviceInfo?: DeviceInfo | null;
  /**
   * A live autonomous-agent session: its browser, its plan.
   *
   * The other structural precondition. `browser`, `plan` and `delegate` act ON
   * these objects, so they exist only for a turn that has
   * them — which is the runner's, and no other. Absent everywhere else, and
   * that is why they are not simply always-on like the rest.
   */
  runtime?: AgentRuntimeContext | null;
  /** Raw OpenAI-format tools from the client (VS Code, Cursor) */
  editorToolDefinitions?: OpenAITool[];
  /**
   * The UI effects the embedding app can perform on the person's screen
   * (`lib/host-tools.ts`). Built only for a person's own session with a stream
   * to dispatch them on, and never in a nested turn.
   */
  host?: HostRequest;
  /**
   * The explicit-Stop turn its awaited host tools answer within (`lib/chat/host-results.ts`).
   * Without it, a host tool that awaits its result is not offered.
   */
  hostTurn?: AwaitedHostTurn;
  /**
   * `false`: the person turned personalization off for this turn. The `memory` family is denied
   * whatever the agent was granted, so no tool reads or writes what is remembered about them.
   */
  personalization?: boolean;
  /** SSE emitter for tools that need to push events (planPreview, suggestNewConversation) */
  sseEmitter?: SSEEmitter;
  /**
   * Whether this turn may reach the open web.
   *
   * `false` withholds the three tools that fetch from it. Withholding is the
   * only honest implementation of an off switch here: the model decides whether
   * to call a tool, so leaving `webSearch` in the set and asking the prompt not
   * to use it would be a switch the model may overrule.
   */
  webSearch: boolean;
  /**
   * Whether the turn is served by the caller's own device, and therefore
   * reserved no credits.
   *
   * What it withholds is not "expensive tools" in general — it is the ONE tool
   * in this set that reaches inference Alia pays for. `deepResearch` runs
   * `lib/research/research-engine.ts`, which runs hosted catalogue models
   * several times; offered on an unreserved turn it is free hosted inference behind a
   * tool call. The matching request FLAGS are refused at the boundary
   * (`lib/chat/request-context.ts`) — so this is the remaining door. (Writing
   * to a gemie is not one: each turn of that chain reserves its own credits.)
   *
   * Everything else here stays: the web tools reach Clarity Search,
   * and the rest touch the person's own data.
   */
  isLocalRuntime: boolean;
  /**
   * The INSTANCED families this caller will actually use.
   *
   * `undefined` means all four, which is every caller that existed before
   * this. `[]` means none, and the four sources are then not FETCHED at all.
   *
   * ## It is a fetch decision, never a permission one
   *
   * Nothing here can widen what a turn may reach: the grants already decided
   * that, and this can only narrow further. It exists because a caller that is
   * going to DISCARD connector tools should not pay three network round trips
   * to build them first — and `routes/v1/voice.ts` is exactly that: a channel
   * with no surface for a connector's output, on a path where somebody is
   * waiting to speak.
   *
   * `mcpServerId` still narrows WITHIN `mcp` when `mcp` is in the set; the two
   * answer different questions — which families to fetch at all, and which
   * connector the person picked.
   */
  instancedSources?: readonly InstancedToolSource[];
  /**
   * Restrict a normalized background stage to its protocol tools and the exact
   * Oxy actions named by `oxyRunScope`. No user-bound, web,
   * editor, skill, connector, browser or delegation tool is built.
   */
  toolScope?: 'standard' | 'automation_run_scope';
  /**
   * One hosted MCP connector selected for this turn, by the person composing it.
   *
   * `undefined` keeps the compatibility behaviour (all runnable connectors),
   * `null` exposes none, and a string exposes only that owned connector.
   *
   * SEPARATE from the agent's grants, and narrower than either alone: this is
   * one turn's choice, the grants are a standing property of the agent, and
   * what reaches `buildMcpTools` is the intersection. A composer pick the agent
   * was not granted exposes nothing.
   */
  mcpServerId?: string | null;
  /**
   * The skill runtime for this turn, already built.
   *
   * Built in `lib/chat/request-context.ts` rather than here, because the system
   * prompt needs the same read: the index of installed skills and the tools that
   * load them come from one resolution of what this account may reach. Building
   * it twice would mean authorizing twice, and the two could disagree.
   */
  skills?: SkillRuntime | null;
  /**
   * Apps or exact tool names the PERSON picked for this turn, beyond
   * `mcpServerId` (which is always treated as a pick). Always active from the
   * first step, and never dropped — see `lib/tool-budget.ts`.
   */
  pickedApps?: readonly string[];
  /**
   * The tool calls already in this conversation, oldest first, so a tool the
   * conversation used stays loaded (`lib/tool-budget.ts`, "sticky tools").
   */
  priorToolCalls?: readonly PriorToolCall[];
  /**
   * The model this turn runs on, as the catalogue describes it (`catalogue` of
   * the resolved model; absent for a power level). The request input budget —
   * and the share of it the tool definitions may take — is derived from it
   * (`inference/request-budget.ts`), so a smaller-window model gets fewer tools
   * loaded rather than a request it cannot take.
   */
  inputLimits?: ModelInputLimits | null;
}

export interface ForUserResult {
  approvalExecutors?: ApprovalExecutors;
  /**
   * Every tool the turn may CALL. May hold more than one request can carry;
   * {@link ForUserResult.routing} is what bounds the request, so the two are
   * always passed together.
   */
  tools: ToolSet;
  /** Maps sanitized tool names back to original names (for Google Gemini compat) */
  toolNameMapping: Map<string, string>;
  /**
   * `activeTools` and `prepareStep` for `streamText`/`generateText`: spread it
   * beside `tools`. Empty when the whole set fits in one request.
   */
  routing: ToolRouting;
  /** The system prompt's Apps section — append it. Empty when nothing is routed. */
  appCatalogPrompt: string;
  /** The tools the next step will send, for logs and the context breakdown. */
  activeToolNames: () => string[];
}

/** The result for a set small enough that nothing is routed. */
function unrouted(tools: ToolSet, toolNameMapping: Map<string, string>): ForUserResult {
  return {
    tools,
    toolNameMapping,
    routing: {},
    appCatalogPrompt: '',
    activeToolNames: () => Object.keys(tools),
  };
}

function withBudget(
  budgeted: BudgetedToolSet,
  toolNameMapping: Map<string, string>,
  approvalGate: ActionApprovalGate | undefined,
  agent: HydratedAgent,
): ForUserResult {
  // Budgeting resolves connector membership by tool object identity.
  const approvalExecutors = applyApprovalPolicy(budgeted.tools, approvalGate, async () => {
    if (!agent.ownerOxyAccountId) return false;
    const setting = await readAgentApprovalSetting(getDb(), agent._id);
    return setting?.enabled === true;
  });
  return {
    approvalExecutors,
    // Bounded here, once, for every surface: a chat turn, an Alia task, an
    // agent run and a bot reply all reach the model through this result, and
    // only the chat route used to bound tool output at all.
    tools: wrapToolsWithTruncation(budgeted.tools, getToolResultBudget(128_000)),
    toolNameMapping,
    routing: budgeted.routing,
    appCatalogPrompt: budgeted.appCatalogPrompt,
    activeToolNames: budgeted.activeToolNames,
  };
}

// ---------------------------------------------------------------------------
// Tool Pipeline
// ---------------------------------------------------------------------------

async function declareCatalogEffects(tools: ToolSet) {
  const catalogTools = Object.entries(tools).filter(([, tool]) => isOxyAppTool(tool));
  if (catalogTools.length === 0) return;
  const catalogs = await listOxyAppCatalogs().catch((err) => {
    log.general.warn({ err }, 'Could not load approval catalog metadata');
    return [];
  });
  const effectOf = oxyToolEffects(catalogs);
  for (const [name, tool] of catalogTools) {
    const metadata = effectOf(name);
    declareToolEffect(tool, metadata?.effect ?? 'unknown', {
      connector: metadata?.connector,
      catalogDefinition: metadata?.catalogDefinition,
    });
  }
}

export class ToolPipeline {
  /** App-only chat carries no human/tool authority and fetches no tool sources. */
  static forMachineTurn(): ForUserResult {
    return unrouted({}, new Map<string, string>());
  }
  /**
   * Assemble the complete tool set for a turn — chat, Telegram, trigger or
   * autonomous run.
   */
  static async forUser(opts: ForUserOptions): Promise<ForUserResult> {
    const {
      userId,
      accessToken,
      isDirectSession,
      actsForPerson,
      personPresent = isDirectSession,
      sharedChannelMemory,
      conversationId,
      liveCall,
      requesterAccountId = opts.userId,
      surfaceApplicationId = null,
      nested = false,
      gemieChat,
      gemieChain,
      attachments = [],
      toolsEnabled,
      agent,
      deviceInfo,
      runtime,
      requestId,
      runId,
      oxyAutonomy,
      oxyRunScope,
      oxyRunIsOpen,
      onOxyStepStatus,
      editorToolDefinitions,
      host,
      hostTurn,
      personalization = true,
      sseEmitter,
      webSearch,
      mcpServerId,
      isLocalRuntime,
      instancedSources,
      skills,
      toolScope = 'standard',
      pickedApps = [],
      priorToolCalls = [],
      inputLimits,
    } = opts;
    const personSpeaking = opts.personSpeaking ?? (personPresent && !nested && !runtime);

    /**
     * A gemie with a tenant's support grant has that tenant's support tools and nothing else, whatever
     * other grants its row holds: strangers talk to it. Before anything is fetched for anybody.
     */
    const supportTenant = supportTenantGrant(agent.capabilityGrants);
    if (supportTenant !== null) {
      return unrouted(
        wrapToolsWithTruncation(
          buildGrantedSupportTools(supportTenant, opts.support),
          getToolResultBudget(128_000),
        ),
        new Map(),
      );
    }

    /**
     * The other agents in this agent's SPACE (ADR 0028), or null when it is in none. A member's reach is
     * cut to them where the tools are built, not asked of the model: it writes only to its peers (and
     * Alia), and the
     * tools that find or start agents outside the space (`searchAgents`, `createAgent`, delegation) are
     * not built at all.
     */
    const spacePeers: readonly string[] | null = agent.spaceId
      ? await listSpacePeerIds(getDb(), agent._id, agent.spaceId)
      : null;

    const toolNameMapping = new Map<string, string>();

    /**
     * What this turn may reach, family by family: the gemie's grants, and every
     * instanced row only for the person's own assistant (`readGemieGrants`). A
     * gemie whose owner has granted nothing reaches nothing — see the file comment.
     */
    const agentGrants: CapabilityGrantSet = readGemieGrants(agent);
    const grants: CapabilityGrantSet = personalization
      ? agentGrants
      : {
          allows: (family) => family !== 'memory' && agentGrants.allows(family),
          instances: (family) => agentGrants.instances(family),
        };

    /**
     * A trigger whose author opted out of tools gets the date and nothing else.
     *
     * Returned before anything is fetched, so an opted-out trigger costs no MCP
     * round trip either — which is what `buildTriggerTools` did by never
     * reaching its own fetch, and is preserved here rather than reasoned away.
     */
    if (!toolsEnabled) {
      return unrouted({ getCurrentDate: copyToolEffects(getCurrentDateTool) }, toolNameMapping);
    }

    /**
     * A gemie's memory belongs to its actor and its subject. Shared channel turns receive only
     * their channel namespace. Nilo is supplied separately through Alia's Oxy tools.
     *
     * The person's words are what the turn answers only in their own conversation: not in a run
     * in the background, a turn one gemie asks of another, or a stage of an automation.
     */
    const memoryActor = gemieOxyAccountId(agent);
    const ownMemory: ToolSet =
      (actsForPerson || sharedChannelMemory) &&
      grants.allows('memory') &&
      agent.memoryStore === 'gemie' &&
      memoryActor !== null
        ? {
            memory: buildAgentMemoryTool({
              oxyUserId: sharedChannelMemory?.key ?? userId,
              agentId: agent._id,
              actorOxyAccountId: memoryActor,
              channelBindingId: sharedChannelMemory?.bindingId,
              personPresent: personSpeaking,
            }),
          }
        : {};

    if (toolScope === 'automation_run_scope') {
      if (!runtime || oxyRunScope === undefined) {
        throw new Error('A structured automation stage requires a runtime and its exact run scope');
      }
      // Legacy rows without a reconciled bot parent get no Oxy tools. `author`
      // is listing metadata and is never an authority fallback.
      const oxyServiceTools =
        agent.ownerOxyAccountId == null ||
        (agent.reach !== 'person' && gemieOxyAccountId(agent) === null)
          ? {}
          : await buildOxyServiceTools(userId, {
              requesterAccountId: agent.ownerOxyAccountId,
              ownerAccountId: agent.ownerOxyAccountId,
              actor: oxyActorFor(agent, agent.ownerOxyAccountId),
              runId: runId ?? requestId,
              autonomy: oxyAutonomy,
              runScope: oxyRunScope,
              ...(oxyRunIsOpen ? { runIsOpen: oxyRunIsOpen } : {}),
              onStepStatus: onOxyStepStatus,
            });
      const tools: ToolSet = {
        getCurrentDate: copyToolEffects(getCurrentDateTool),
        ...buildRuntimeTools(runtime, grants, { withoutDelegation: true, withoutComputer: true }),
        ...ownMemory,
        ...oxyServiceTools,
        // A member of a space woken on its own (a heartbeat, a follow-up) may keep the space's shared
        // notes: what it learned is for its teammates too, and they are its own space's, not an authority
        // over anything outside it (ADR 0028).
        ...(agent.spaceId
          ? {
              [SPACE_NOTES_TOOL]: buildSpaceNotesTool({
                spaceId: agent.spaceId,
                agentId: agent._id,
              }),
            }
          : {}),
      };
      await declareCatalogEffects(tools);
      await applyRuntimePolicy(tools, runtime, new Set());
      return withBudget(
        budgetTools({
          tools,
          sources: { oxy_service: oxyServiceTools, mcp: {} },
          inputBudgetBytes: requestInputBudgetBytes(inputLimits),
        }),
        toolNameMapping,
        opts.approvalGate,
        agent,
      );
    }

    // 1. Convert editor tools from OpenAI format and build name mapping
    const editorTools = Array.isArray(editorToolDefinitions)
      ? convertOpenAIToolsToToolSet(editorToolDefinitions, toolNameMapping)
      : {};

    /**
     * 2. Static tools (server-executed).
     *
     * `getCurrentDate` is ungranted — it is the clock, and it is already
     * unconditional above for a trigger that switched tools off entirely.
     * `generateFile` and `canvas` both produce something to RENDER rather than
     * writing anywhere, which is why they are one family.
     */
    const aliaTools: ToolSet = { getCurrentDate: copyToolEffects(getCurrentDateTool) };
    if (!sharedChannelMemory && grants.allows('artifacts')) {
      aliaTools.generateFile = copyToolEffects(generateFileTool);
      aliaTools[CANVAS_TOOL] = copyToolEffects(canvasTool);
    }

    /**
     * The web reaches this turn only if it was asked for.
     *
     * These were unconditional, and the composer's "Web search" switch
     * toggled a local `Set` that reached no request field and no backend read —
     * so the switch was meaningless in both directions at once: it could not
     * enable searching (already on) and could not disable it (no flag). The
     * flag exists now and this is what it does.
     *
     * There is no `browse` beside them any more. It drove a local Chromium the
     * runtime image does not ship, so it failed at launch in production; a
     * Clarity-backed rewrite would have been `webSearch` plus `webScraper` under
     * a third name.
     */
    if (webSearch && grants.allows('web')) {
      aliaTools.webSearch = copyToolEffects(webSearchTool);
      aliaTools.webScraper = copyToolEffects(webScraperTool);
      // The card tools ride the same grant: each one is the assistant reaching
      // the open internet on the reader's behalf, just at a named service
      // rather than at whatever a search turns up.
      aliaTools.getWeather = copyToolEffects(getWeatherTool);
      aliaTools.getMarketQuote = copyToolEffects(getMarketQuoteTool);
      aliaTools.getFairCoin = copyToolEffects(getFairCoinTool);
    }

    // A device can only be described when the surface knows one.
    if (deviceInfo) aliaTools.getDeviceInfo = createGetDeviceInfoTool(deviceInfo);
    if (
      opts.pairedPhones &&
      isDirectSession &&
      !nested &&
      personPresent &&
      userId &&
      requesterAccountId === userId
    ) {
      Object.assign(aliaTools, await buildMobileDeviceTools(getDb(), userId, agent._id));
    }

    // A gemie's calls ring the person themselves (docs/calls-api.md): only in a turn that is
    // theirs, never one another gemie, a shared channel or somebody else is in.
    if (
      actsForPerson &&
      !sharedChannelMemory &&
      !nested &&
      requesterAccountId === userId &&
      grants.allows('calls')
    ) {
      aliaTools.calls = buildCallsTool({
        oxyUserId: userId,
        agent,
        ...(conversationId ? { conversationId } : {}),
        ...(liveCall ? { liveCall } : {}),
      });
    }

    Object.assign(aliaTools, ownMemory);
    if (ownMemory.memory && actsForPerson) {
      aliaTools.searchThread = createSearchThreadTool(userId, agent._id);
    }

    // 3. Tools bound to the person whose authority this turn holds.
    if (actsForPerson) {
      // Only the accounts this person granted THIS gemie (ADR 0035 as amended), and only those
      // that are connected: a tool the model is shown is a tool it keeps trying. The grant is the
      // person's, not a capability family (`ACCOUNT_GRANTED_TOOLS`). `sendTelegramMessage` writes
      // to the person themselves, through the Telegram they granted it (ADR 0037).
      const accountScope = { agentId: agent._id, oxyUserId: userId };
      Object.assign(
        aliaTools,
        await buildSendTelegramTool(accountScope, runId),
        await buildAccountTools(accountScope),
      );
      // The person asks for it, so only with them present: their session, or a channel that
      // verified it is them.
      if (grants.allows('automation') && !nested && personPresent) {
        aliaTools.createAutomation = createAutomationTool(userId, agent, {
          ...(conversationId ? { conversationId } : {}),
          approvalScope: opts.approvalGate?.descendantScope,
        });
      }
      // `web`, not a family of its own: what it does is read the open web, and
      // it is withheld from an unreserved turn for the reason `isLocalRuntime`
      // gives above. An agent whose owner GATES deep research never offers the
      // tool either: the gate is checked and spent before the credit reservation,
      // and a tool call happens after it, so on such an agent deep research is
      // the `deepResearch` request flag alone (`lib/chat/request-context.ts`).
      if (
        webSearch &&
        !isLocalRuntime &&
        !nested &&
        grants.allows('web') &&
        agent.featureGates.deep_research === undefined
      ) {
        aliaTools.deepResearch = createDeepResearchTool(userId);
      }
    }

    // Minting an agent needs the caller's own credential, so only a session has it.
    if (isDirectSession && !nested && spacePeers === null && grants.allows('delegation')) {
      aliaTools.createAgent = createAgentTool(userId, accessToken);
      // Managing them needs the same: the bearer decides who may act as each agent's account.
      aliaTools.listMyAgents = listMyAgentsTool(userId);
      aliaTools.updateAgent = updateAgentTool(userId, accessToken);
    }

    /**
     * SSE-emitting tools: they need an emitter to push through AND a client
     * that renders what comes out.
     *
     * `isDirectSession` as well as the emitter, because these events drive
     * Alia's own composer — a plan preview, a new-conversation chip — and a
     * developer-key client has no surface for either. Offering
     * them there is a tool the model can call whose whole effect is a frame
     * nobody draws.
     */
    if (sseEmitter && isDirectSession && !nested) {
      aliaTools[ASK_USER_QUESTION_TOOL] = createAskUserQuestionTool();
      aliaTools.planPreview = createPlanPreviewTool((steps) => {
        sseEmitter.emit('alia.plan_preview', {
          eventVersion: 1,
          planId: `plan-${requestId}`,
          steps,
        });
      });
      /**
       * Built per turn, which is what makes its once-per-turn bound real: the
       * closure that remembers it already fired lives in the factory, and the
       * factory runs here.
       */
      aliaTools.suggestNewConversation = createSuggestNewConversationTool((suggestion) => {
        // Spread rather than passed: `SSEEmitter.emit` takes an index
        // signature, which a closed interface does not satisfy. The frame is
        // the same two fields either way.
        sseEmitter.emit('alia.suggest_new_conversation', { ...suggestion });
      });
    }

    // The session primitives: only a turn with a live session can act on one,
    // and only the families it was granted — the source decides, not a filter.
    if (runtime) {
      Object.assign(
        aliaTools,
        buildRuntimeTools(runtime, grants, spacePeers === null ? {} : { withoutDelegation: true }),
      );
    }
    // A member keeps its space's shared notes. Membership is the permission, as it is for writing to
    // its peers.
    if (agent.spaceId && actsForPerson && !nested) {
      aliaTools[SPACE_NOTES_TOOL] = buildSpaceNotesTool({
        spaceId: agent.spaceId,
        agentId: agent._id,
      });
    }
    /**
     * 4. The bulk sources — the FOUR INSTANCED FAMILIES. All of them, on every
     * surface.
     *
     * `buildOxyServiceTools` used to be here alone, so an agent answering on
     * its owner's Telegram bot could not reach one first-party Oxy service —
     * the divergence this collapse exists to end.
     *
     * Two of the three build their tool NAMES from rows — `mcp_x__y` (one row
     * per connected account) and `oxy_x__y` — so nobody could enumerate them
     * when the vocabulary was written and a whole-family grant would be a blank
     * cheque over rows that do not exist yet. That is exactly what an agent
     * inheriting all of its owner's connectors was, and it is why a connector is
     * granted one account at a time.
     *
     * `agent` is the third, and its rows are the person's OWN agents: one tool
     * whose schema names exactly the ones this turn may talk to. It is here
     * rather than beside the catalogue tools below because the selection is a
     * database read, and reading it in parallel with the other two is the
     * difference between one round trip and three in series. It is under
     * `actsForPerson` for the same reason the others are — and that is also what
     * bounds the recursion, since a nested agent turn does not act for a person
     * and therefore never receives this tool.
     *
     * A grant of nothing means NOT FETCHING rather than fetching and
     * discarding: an empty selection short-circuits inside each source, so an
     * agent granted no connector costs no round trip and no cache entry.
     */
    /**
     * A family the CALLER declined is not fetched, which is the whole point of
     * `instancedSources`: three round trips to build tools that are about to be
     * thrown away is latency somebody is standing in.
     */
    const wants = (family: InstancedToolSource): boolean =>
      instancedSources === undefined || instancedSources.includes(family);

    /**
     * Whose apps the `oxy_*` tools bind. The person's own assistant (`reach =
     * 'person'`) works for the person of this turn, who is its "owner" here; a
     * persona's owner is its bot account's parent.
     */
    const personAssistant = agent.reach === 'person';
    const oxyOwnerAccountId = personAssistant ? userId : agent.ownerOxyAccountId;
    // Owner data only for the owner: see `ForUserOptions.requesterAccountId`.
    const ownerIsPresent = oxyOwnerAccountId != null && requesterAccountId === oxyOwnerAccountId;
    /**
     * The actual requester keeps their own apps, including on another person's
     * agent and in background work. Ownership does not substitute identity.
     */
    const requesterIsPresent = !personAssistant && !ownerIsPresent && requesterAccountId != null;
    /**
     * The person's apps (`oxy_*`) and the agent's own bot account (`self_*`),
     * which only its owner's turn carries: a stranger on a shared agent never
     * gets the agent's mail, which may well be about the owner.
     */
    const agentIdentity = personAssistant
      ? undefined
      : requesterIsPresent
        ? { forUser: 'requester' as const, self: false }
        : {
            forUser: 'owner' as const,
            // Only for a gemie whose account is a working one (`mailbox`), on its
            // owner's turn: Oxy admits the bot account while its owner operates it.
            self: agent.mailbox && ownerIsPresent,
          };
    const oxyPersonAccountId = requesterAccountId;
    const [cachedMcpTools, oxyServiceTools, ownAgentTools] = await Promise.all([
      actsForPerson && wants('mcp')
        ? buildMcpTools(userId, mcpSelection(mcpServerId, grants)).catch(bulkFailure('mcp'))
        : {},
      !wants('oxy_service') ||
      (!actsForPerson && personAssistant) ||
      (!ownerIsPresent && !requesterIsPresent) ||
      // A gemie with no Oxy account (ADR 0036) acts as nobody there.
      (!personAssistant && gemieOxyAccountId(agent) === null) ||
      oxyPersonAccountId == null
        ? {}
        : buildOxyServiceTools(userId, {
            requesterAccountId: oxyPersonAccountId,
            ownerAccountId: oxyPersonAccountId,
            actor: oxyActorFor(agent, oxyPersonAccountId),
            ...(agentIdentity ? { agentIdentity } : {}),
            runId: runId ?? requestId,
            autonomy: oxyAutonomy,
            runScope: oxyRunScope,
            ...(oxyRunIsOpen ? { runIsOpen: oxyRunIsOpen } : {}),
            onStepStatus: onOxyStepStatus,
          }).catch(bulkFailure('oxy-service')),
      // A gemie writes to another from the person's own chat (`gemieChat`, which only a
      // caller that verified it hands in), where it continues when the answer comes and the person
      // watches it live, or, nested, as the next message of the chain it is continuing. Writing
      // spends nothing of this turn's: every turn of the chain reserves its own credits from the
      // person (ADR 0042 §3), so a local turn and an external agent's lane may write too.
      actsForPerson && wants('agent')
        ? nested
          ? gemieChain
            ? buildSendMessageTool({
                person: {
                  oxyUserId: userId,
                  isDirectSession,
                  surfaceApplicationId,
                },
                from: agent,
                delivery: { continues: gemieChain.deliver },
                allowedAgentIds: [gemieChain.peerId],
              }).catch(bulkFailure('agent'))
            : {}
          : gemieChat !== undefined
            ? buildSendMessageTool({
                person: {
                  oxyUserId: userId,
                  ...(accessToken ? { accessToken } : {}),
                  isDirectSession,
                  surfaceApplicationId,
                  ...(personalization ? {} : { personalization: false as const }),
                },
                from: agent,
                delivery: { startsIn: gemieChat },
                attachments,
                ...messagingSelection(grants, spacePeers),
              }).catch(bulkFailure('agent'))
            : {}
        : {},
    ]);
    const mcpTools: ToolSet = Object.fromEntries(
      Object.entries(cachedMcpTools as ToolSet).map(([name, value]) => [
        name,
        copyToolEffects(value),
      ]),
    );
    // The three sources come from rows in no promised order. Sorted by name, the
    // tool list — which leads the request — is the same bytes turn after turn,
    // so a provider's prefix cache can serve it.
    Object.assign(
      aliaTools,
      byName(mcpTools),
      /**
       * Alia's memory of the person is Nilo's. It reaches only a gemie whose
       * `memoryStore` is Nilo and that holds the `memory` grant, and not on a
       * turn with personalization off (which denies the family). The catalogue
       * already declares those tools for Oxy's person lane alone; this is the
       * second, local half of "her memory never reaches another gemie".
       */
      byName(
        grants.allows('memory') && agent.memoryStore === 'nilo'
          ? oxyServiceTools
          : Object.fromEntries(
              Object.entries(oxyServiceTools).filter(([name]) => !isAliaMemoryTool(name)),
            ),
      ),
      byName(ownAgentTools),
    );

    // Skills: `loadSkill` and `readSkillFile`. Present for API-key callers too: a skill reaches the
    // model only through the candidate set `lib/skills/runtime.ts` already
    // resolved, so the tools carry their own authorization rather than
    // depending on the session kind.
    // The person's assistant offers the person's installed skills; a persona only those linked to it.
    if (skills && (personAssistant || skills.agentScoped)) Object.assign(aliaTools, skills.tools);

    // 5. Merge server tools with the caller's editor and host tools (never in a nested turn).
    const hostTools =
      host && sseEmitter && isDirectSession && !nested
        ? buildHostTools(host, sseEmitter, hostTurn)
        : {};
    const tools: ToolSet = { ...aliaTools, ...(nested ? {} : editorTools), ...hostTools };

    // 6. The catalogue of gemies `sendMessage` can reach, for finding one to write to.
    if (actsForPerson && !nested && spacePeers === null && grants.allows('delegation')) {
      tools.searchAgents = createSearchAgentsTool(userId, surfaceApplicationId);
    }

    // Gate every assembled server tool, including chat and unattended turns without
    // session primitives. The threat and rollback policy keeps its runtime scope.
    const mcpNames = new Set(Object.keys(mcpTools));
    await declareCatalogEffects(tools);
    if (runtime) await applyRuntimePolicy(tools, runtime, mcpNames);

    /**
     * 8. The budget, after the policy so every tool it can activate is already
     * the wrapped one.
     *
     * One request carries at most 128 tools (`inference/tool-limit.ts`). When
     * this set is larger, connected apps' tools are loaded on demand, one tool
     * at a time — `loadTools`, then
     * `prepareStep` → `activeTools` — instead of being sent all at once or
     * dropped. The composer's connector pick is the person's explicit choice
     * and is active from the first step, and so are the agent's primary tools
     * (`domain/agent-primary-tools.ts`) — its owner's standing choice of what
     * it works with, on whichever lane this turn bound them.
     */
    const pins = [
      ...(typeof mcpServerId === 'string'
        ? Object.keys(mcpTools).map((name) => name.slice(0, name.indexOf('__')))
        : []),
      ...pickedApps,
      ...primaryToolNames(agent.primaryTools, oxyServiceTools),
    ];
    return withBudget(
      budgetTools({
        tools,
        sources: { oxy_service: oxyServiceTools, mcp: mcpTools },
        pins: [...new Set(pins)],
        priorToolCalls,
        inputBudgetBytes: requestInputBudgetBytes(inputLimits),
      }),
      toolNameMapping,
      opts.approvalGate,
      agent,
    );
  }
}

function byName(tools: ToolSet): ToolSet {
  return Object.fromEntries(Object.entries(tools).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Which gemies this turn may write to, beyond what `canReachAgent` already decides for the person
 * present.
 *
 * The person's own assistant, and a gemie whose owner wrote the bare `agent` grant, write to any
 * gemie the person could open themselves. A gemie granted named ids writes only to those, and one
 * without the grant to none (`[]`, and the tool is not built). A member of a space writes exactly to
 * its peers and to Alia, who stays outside every space (ADR 0028).
 */
function messagingSelection(
  grants: CapabilityGrantSet,
  spacePeers: readonly string[] | null,
): { allowedAgentIds?: readonly string[] } {
  // In a space, being a member IS the permission to write to the other members and to Alia, and
  // nothing beyond them: the gemie's own `agent` grant neither widens it nor is needed.
  if (spacePeers !== null) return { allowedAgentIds: [...spacePeers, ALIA_GEMIE_ID] };
  const granted = grants.instances('agent');
  return granted === null ? {} : { allowedAgentIds: granted };
}

/**
 * The MCP connectors this turn may reach: the composer's pick AND the grants.
 *
 * Two allow-lists over one set, and the answer is their intersection. They mean
 * different things — `pick` is one turn's choice from Alia's composer, the
 * grants are a standing property of the agent — so neither can stand in for the
 * other, and a pick the agent was not granted has to expose nothing rather than
 * override the grant.
 *
 * `undefined` survives only when BOTH sides are unrestricted, which is the
 * person's own assistant with no pick: that is the one case that still means
 * every connected connector.
 */
function mcpSelection(
  pick: string | null | undefined,
  grants: CapabilityGrantSet,
): readonly string[] | undefined {
  const granted = grants.instances('mcp');
  if (pick === null) return [];
  if (granted === null) return pick === undefined ? undefined : [pick];
  return pick === undefined ? granted : granted.filter((id) => id === pick);
}

/**
 * A bulk source that could not be loaded contributes NOTHING, loudly.
 *
 * One source failing used to take the other two with it: all three shared a
 * `Promise.all` inside a single `try`, so an MCP connector being down cost the
 * turn its integrations and its Oxy services as well. Catching per source is
 * what makes "the connector is down" a smaller event than "the turn has no
 * tools".
 */
function bulkFailure(source: string): (err: unknown) => ToolSet {
  return (err: unknown) => {
    log.general.warn(
      { err, source },
      'A tool source failed to load; the turn continues without it',
    );
    return {};
  };
}
