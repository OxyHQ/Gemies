import type { ActionApproval } from '../../db/approvals/actionApprovalRepository.js';
import { ActionApprovalGate, approvalReceipt, executeApprovedAction } from '../approvals/policy.js';
import { agentOpensOn } from '../agent-availability.js';
import { deliveryApprovalScopeOf, deliveryConversationOf } from '../automation-delivery.js';
import { findAutomationInputsForRun } from '../../db/automation/automationDefinitionRepository.js';
import { autonomousWorkMayRun, startAutonomousWork } from './work.js';
import { canReachAgent } from '../agent-account.js';
/**
 * Agent Runner — Autonomous Agent Execution Engine (v3)
 *
 * Manus-level architecture:
 *   - Up to 3 action primitives (browser, plan, delegate), partitioned by the
 *     agent's capability grants — see `actionLines`. There is no shell or
 *     workspace filesystem: the sandbox they needed never existed in production
 *   - Web research through Clarity (search and page text; no local browser)
 *   - Stable tool context across iterations (KV-cache optimized): the set is
 *     fixed for the whole run, because a grant is a stored property of the
 *     agent and cannot change between steps
 *   - State instructions instead of tool removal (logit masking principle)
 *   - Event stream: append-only log, persisted to `event_stream_entries`
 *   - Todo at context tail: attention manipulation
 *   - Error retention: failed actions persist in event stream
 *   - One action per iteration: maximum observability
 */

import { generateText, type ModelMessage, stepCountIs } from 'ai';
import { getDb } from '../../db/index.js';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import {
  claimAgentSessionRun,
  createAgentSession,
  findAgentSessionById,
  findAgentSessionStatus,
  releaseAgentSessionRunLease,
  RUNNER_MAX_ATTEMPTS,
  updateAgentSession,
  type AgentSessionRecord,
} from '../../db/agents/agentSessionRepository.js';
import { findAgentById } from '../../db/agents/agentRepository.js';
import { resolveStoredModel, getAIModel } from '../chat-core.js';
import { log } from '../logger.js';
import { EventStream } from './event-stream.js';
import { AgentStateMachine } from './state-machine.js';
import { TodoManager } from './todo-manager.js';
import { BrowserSession } from './browser-session.js';
import { ToolPipeline } from '../tool-pipeline.js';
import { agentIdentityPrompt, oxyRunScopeKey } from '../tools/oxy-services.js';
import { agentSpacePrompt } from './space-prompt.js';
import { agentPromptName, attachAgentIdentity, findAgentByOxyHandle } from '../agent-identity.js';
import { buildIdentityGuard } from '../identity-guard.js';
import { classifyError, getErrorMessage } from '../errors/failover-error.js';
import { finalizeCredits, safeRefund } from '../credits-manager.js';
import { MAX_DELEGATION_DEPTH } from '../constants.js';
import { orchestrate, shouldOrchestrate } from './orchestrator.js';
import { postAgentMessage } from './agent-outreach.js';
import type { AgentRuntimeContext } from './actions.js';
import { followUpReceipt, scheduleAgentFollowUp } from './follow-ups.js';
import { requestedAgentWork, requestedWorkPriorToolCalls } from './work-delivery.js';
import { agentMemoryPromptSection } from './agent-memory-runtime.js';
import { browserEgressUser, resolveComputerActor } from '../computer/computer-actor.js';
import { compactContext } from './context-compaction.js';
import { redactSecrets } from './secret-scanner.js';
import { readCapabilityGrants } from '../../domain/capability-grants.js';
import {
  automationRunIsOpen,
  listAutomationRunActionSteps,
  markAutomationActionStep,
  markAutomationRunForSession,
} from '../../db/automation/automationDefinitionRepository.js';
import { buildContextMessages, buildSystemPrompt } from './run-context.js';
import { owedAnswerRequest } from '../chat/tool-synthesis.js';
import { estimateMessageTokens, estimateTokenCount } from '../token-counter.js';
import { holdRunLease, type RunLease } from './run-lease.js';

export { buildSystemPrompt } from './run-context.js';

/** The longest one run may take: ten minutes. */
const AGENT_MAX_DURATION_MS = 600_000;

/** Why a run stopped before it had an answer: it then writes one from what it found. */
type RunStop = 'steps' | 'tokens' | 'time' | 'errors';

/** What a run that could not answer records as its result: for its task's status, never the person. */
const UNANSWERED_RESULT: Record<RunStop, string> = {
  steps: 'Stopped at the step limit without an answer',
  tokens: 'Stopped at the token budget without an answer',
  time: 'Stopped at the time limit without an answer',
  errors: 'Stopped after repeated tool errors without an answer',
};
export { getRecentActivity } from './run-activity.js';

// ── Main Runner ──

/**
 * Run a background session, if this worker can claim it.
 *
 * `skipped` means the run was not this worker's to drive — it is settled,
 * another worker holds a live lease on it, or this worker lost the lease
 * mid-run — so the caller must not notify or advance anything on its behalf.
 * `ran` means this worker drove it to wherever it stopped.
 *
 * A run whose worker died is claimed again once its lease lapses (by BullMQ
 * redelivering the stalled job, or by the reaper re-enqueueing it) and
 * RESUMES: its events, plan and step/token counters are persisted every step.
 */
export async function runAgentSession(
  sessionId: string,
  approval?: ActionApproval,
): Promise<'ran' | 'skipped'> {
  const owner = `${hostname()}:${process.pid}:${randomUUID()}`;
  const claim = await claimAgentSessionRun(getDb(), sessionId, owner, new Date(), approval?.id);
  if (!claim.claimed) {
    log.agents.info(
      { sessionId },
      'Session is settled or owned by another worker, skipping execution',
    );
    return 'skipped';
  }
  const lease = holdRunLease(sessionId, owner);
  try {
    if (!approval && claim.attempt > RUNNER_MAX_ATTEMPTS) {
      await abandonExhaustedRun(claim.session);
      return 'ran';
    }
    const outcome = await driveAgentSession(
      claim.session,
      lease,
      claim.attempt > 1 || approval !== undefined,
      approval,
    );
    return lease.lost || outcome === 'parked' ? 'skipped' : 'ran';
  } finally {
    lease.stop();
    await releaseAgentSessionRunLease(getDb(), sessionId, owner).catch((err: unknown) => {
      log.agents.warn({ err, sessionId }, 'Could not release the run lease');
    });
  }
}

/** The agent's way to write to the person, and to schedule its own next look. */
function runOutreach(
  session: AgentSessionRecord,
  eventStream: EventStream,
): NonNullable<AgentRuntimeContext['outreach']> {
  return {
    messageUser: async (message) => {
      const outcome = await postAgentMessage({
        oxyUserId: session.oxyUserId,
        agentId: session.agentId,
        kind: 'check_in',
        idempotencyKey: `${session.id}:${message}`,
        content: message,
      });
      if (outcome.posted) {
        eventStream.append('observation', 'Message delivered to the person.', {
          toolName: 'sendMessageToUser',
        });
        return 'Delivered. The person was notified.';
      }
      return outcome.reason === 'daily_limit'
        ? "Not sent: you have reached today's limit of messages to this person. Keep the result in your work history; it will not be sent automatically."
        : outcome.reason === 'unanswered'
          ? 'Not sent: the person has not answered your last messages. Do not message them again until they reply.'
          : `Not sent (${outcome.reason}).`;
    },
  };
}

/** A run that has now killed its worker too many times is failed and refunded. */
async function abandonExhaustedRun(session: AgentSessionRecord): Promise<void> {
  log.agents.error(
    { sessionId: session._id, attempts: RUNNER_MAX_ATTEMPTS },
    'Agent run interrupted too many times, stopping it',
  );
  await updateAgentSession(getDb(), session._id, {
    status: 'failed',
    result: 'The run was interrupted too many times and was stopped',
    stats: { completedAt: new Date() },
  });
  if (session.creditReservation)
    await safeRefund(session.creditReservation, 'run interrupted too many times');
  await markAutomationRunForSession(getDb(), session._id, 'failed');
}

async function driveAgentSession(
  session: AgentSessionRecord,
  lease: RunLease,
  resuming: boolean,
  approval?: ActionApproval,
): Promise<'parked' | void> {
  const sessionId = session._id;

  if (session.workItemId && !(await startAutonomousWork(sessionId, session.agentId))) {
    await updateAgentSession(getDb(), sessionId, {
      status: 'cancelled',
      result: 'Autonomous work was stopped',
      stats: { completedAt: new Date() },
    });
    if (session.creditReservation)
      await safeRefund(session.creditReservation, 'autonomous work stopped before execution');
    return;
  }
  const found = await findAgentById(getDb(), session.agentId);
  if (!found) {
    await updateAgentSession(getDb(), sessionId, { status: 'failed', result: 'Agent not found' });
    await markAutomationRunForSession(getDb(), sessionId, 'failed');
    return;
  }
  // Identity is resolved ONCE per run, not per prompt: the system prompt, the
  // orchestrator's brief and the delegation events all name the same agent, and
  // three lookups of one account would be three chances to disagree.
  const agent = await attachAgentIdentity(found);

  const agentId = agent._id;
  const userId = session.oxyUserId;

  /**
   * The two fields this function both writes and later READS.
   *
   * Everything else it writes is write-only within one run, so it goes straight
   * to a statement. These two do not: the cancelled branch answers
   * `session.result || 'Session cancelled'`, and the plan is validated before
   * the failure save. Keeping them as locals is what makes the loss of the
   * hydrated document harmless — a stale field on the record would read as
   * current and there would be nothing to notice.
   */
  let sessionResult: string | null = session.result;
  const sessionPlan = session.plan;

  // ── Initialize core components ──

  const eventStream = new EventStream({ agentId, sessionId, userId });
  const stateMachine = new AgentStateMachine();
  const todoManager = new TodoManager();
  const browserSession = new BrowserSession();

  // Restore event stream and plan if resuming
  await eventStream.loadFromDB();
  if (sessionPlan) {
    todoManager.loadFromPersisted(sessionPlan);
  }

  if (
    approval &&
    session.automationRunId &&
    !(await automationRunIsOpen(getDb(), session.automationRunId))
  ) {
    await updateAgentSession(getDb(), sessionId, { status: 'cancelled' });
    if (session.creditReservation)
      await safeRefund(session.creditReservation, 'Routine was stopped');
    return;
  }

  // The claim already marked the row running and stamped its start.
  await markAutomationRunForSession(getDb(), sessionId, 'running');

  if (resuming) {
    // The events and plan were restored above; the task is already in them.
    eventStream.append(
      'system_message',
      'Resumed after an interruption. Continue from the plan and the events so far; do not repeat actions already taken.',
    );
  } else {
    eventStream.append('system_message', `Task received: ${session.task}`);
    eventStream.append('user_message', session.task);
  }

  // Track completion signal
  let taskCompleted = false;
  let taskResult = '';

  const onComplete = (result: string) => {
    taskCompleted = true;
    taskResult = result;
  };

  const routineInputs =
    !approval && session.automationRunId
      ? await findAutomationInputsForRun(getDb(), session.automationRunId)
      : undefined;
  const approvalGate = !approval
    ? new ActionApprovalGate({
        oxyUserId: userId,
        agentId,
        origin: session.automationRunId ? 'routine' : 'work',
        originId: session.automationRunId ?? session.workItemId ?? session.id,
        sessionId,
        conversationId: session.conversationId ?? deliveryConversationOf(routineInputs),
        approvalScope: session.approvalScope ?? deliveryApprovalScopeOf(routineInputs),
        canDraft: !session.parentSessionId,
      })
    : undefined;
  // Agent-to-agent hiring
  const onHireAgent =
    session.depth < MAX_DELEGATION_DEPTH
      ? async (handle: string, task: string): Promise<string> => {
          const targetAgent = await findAgentByOxyHandle(getDb(), handle, { hireableOnly: true });
          if (
            !targetAgent ||
            (await canReachAgent(targetAgent, {
              oxyUserId: session.oxyUserId,
              accessToken: undefined,
              surfaceApplicationId: null,
            })) !== 'reachable'
          )
            throw new Error(`Agent @${handle} not found or not available`);

          eventStream.append('action', `Hiring agent @${handle}: ${task.slice(0, 200)}`, {
            toolName: 'delegate',
            args: { handle, task: task.slice(0, 200) },
          });

          const childSession = await createAgentSession(getDb(), {
            agentId: targetAgent._id,
            oxyUserId: session.oxyUserId,
            parentSessionId: session._id,
            approvalScope: approvalGate?.descendantScope,
            task,
            status: 'queued',
            depth: session.depth + 1,
            config: {
              maxSteps: Math.min(session.config.maxSteps, 20),
              maxTokens: Math.min(session.config.maxTokens, 50000),
              maxVMs: 1,
            },
          });

          await runAgentSession(childSession._id);

          const completed = await findAgentSessionById(getDb(), childSession._id);
          const result = completed?.result || 'No result returned';
          // The child session holds no reservation of its own: what it spent is
          // this session's, billed against this session's reservation and counted
          // against this session's token budget.
          totalTokens += completed?.stats?.totalTokens ?? 0;

          eventStream.append('observation', `Agent @${handle} returned: ${result.slice(0, 500)}`, {
            toolName: 'delegate',
          });

          return result;
        }
      : undefined;

  // A structured stage's exact scope: its declared actions, each once, with its step and limits.
  // Each call is authorized when it is made, on Gemies' own first-party authority (oxy ADR 0066).
  const oxyRunScope = session.automationRunId
    ? Object.fromEntries(
        (
          await listAutomationRunActionSteps(
            getDb(),
            session.automationRunId,
            agent.id,
            session.automationStage ?? undefined,
          )
        ).map((step) => [
          oxyRunScopeKey(step.resource, step.tool),
          { stepId: step.stepId, limits: step.limits },
        ]),
      )
    : undefined;

  // Transition: INITIALIZING → PLANNING
  stateMachine.transition('initialized');

  /**
   * The turn's tools, through the ONE assembler.
   *
   * `runtime` is what makes this an autonomous run rather than a chat turn: it
   * carries the container, the browser and the plan the five primitives act on,
   * and it is what the policy pass wraps. Everything else an agent can reach —
   * memory, triggers, MCP, integrations, and the Oxy services this path could
   * never see before — comes from the same place every other surface gets it.
   */
  const requestedReply = await requestedAgentWork(session.workItemId);
  const {
    tools: allActions,
    routing: toolRouting,
    appCatalogPrompt,
    approvalExecutors,
  } = await ToolPipeline.forUser({
    approvalGate,
    // A requested reply continues its conversation: the tools that conversation used are loaded
    // from the first step, as on its next chat turn, instead of a step spent loading them.
    priorToolCalls: await requestedWorkPriorToolCalls(session.workItemId),
    userId: session.oxyUserId,
    // The model the agent runs on bounds how many tool definitions a request carries.
    inputLimits: (await resolveStoredModel(agent.modelId).catch(() => null))?.catalogue ?? null,
    isDirectSession: false,
    // The run belongs to the account that started the session.
    actsForPerson: true,
    toolsEnabled: true,
    webSearch: true,
    isLocalRuntime: false,
    agent,
    runId: session.automationRunId ?? session.id,
    oxyAutonomy: 'autonomous',
    // An automation stage runs exactly its declared steps. Any other run is the
    // agent working on its own for the session's person.
    ...(oxyRunScope && session.automationRunId
      ? {
          oxyRunScope,
          oxyRunIsOpen: () => automationRunIsOpen(getDb(), session.automationRunId as string),
        }
      : {}),
    toolScope: session.automationRunId ? 'automation_run_scope' : 'standard',
    onOxyStepStatus: async (stepId, status, auditEventId) => {
      try {
        await markAutomationActionStep(getDb(), stepId, status, auditEventId);
      } catch (error: unknown) {
        log.agents.warn(
          { err: error, sessionId, stepId, status, auditEventId },
          'Could not update automation action step',
        );
      }
    },
    runtime: {
      session,
      computerActorId: resolveComputerActor({ agent, oxyUserId: session.oxyUserId }),
      computerEgressUserId: browserEgressUser({ agent, oxyUserId: session.oxyUserId }),
      onComplete,
      onHireAgent,
      // A child run (delegated, orchestrated) reports to its parent, not to
      // the person, so only a top-level run may write to them.
      ...(session.parentSessionId
        ? {}
        : {
            ...(requestedReply ? {} : { outreach: runOutreach(session, eventStream) }),
            scheduleFollowUp: async (at: Date, note: string, now: Date, toolCallId: string) =>
              followUpReceipt(
                await scheduleAgentFollowUp({
                  ownerAccountId: session.oxyUserId,
                  agentId: session.agentId,
                  sourceSessionId: session.id,
                  approvalScope: approvalGate?.descendantScope,
                  at,
                  note,
                  now,
                  toolCallId,
                }),
              ),
          }),
      todoManager,
      browserSession,
      eventStream,
    },
  });

  // Build system prompt (stable prefix — never changes between iterations).
  // The identity guard wraps the agent's own prompt so the Alia identity
  // boundary holds even for custom / archetype agent prompts. The runner picks
  // a model per step, so no single model name is passed here.
  // The agent's OWN name. It used to be told it was Alia, above its own prompt.
  const keepsOwnMemory =
    agent.memoryStore === 'gemie' && readCapabilityGrants(agent.capabilityGrants).allows('memory');
  const memorySection = keepsOwnMemory
    ? await agentMemoryPromptSection(session.oxyUserId, agent._id)
    : '';
  const deliveryPrompt = requestedReply
    ? '\n\nThis is the scheduled reply the person requested. Complete their request now. Write your final result directly to them in their language; it will be delivered automatically in the original conversation. Do not merely report that you sent it or schedule it again.'
    : '';
  const systemPrompt = `${buildIdentityGuard({ agentName: agentPromptName(agent) })}\n\n---\n\n${buildSystemPrompt(agent, session.config, await agentSpacePrompt(agent))}${agentIdentityPrompt(Object.keys(allActions))}${appCatalogPrompt}${memorySection}${deliveryPrompt}`;

  // Persisted every step, so a resumed run keeps counting against the SAME
  // budget instead of starting a fresh one.
  let totalSteps = session.stats.totalSteps ?? 0;
  let totalTokens = session.stats.totalTokens ?? 0;
  /** Set when this worker lost the run mid-way: somebody else settles it. */
  let abandoned = false;
  /**
   * Set when the orchestrator ran the task. It then skips the loop and falls
   * through to the SAME settlement as every other run: it used to write its own
   * status and `return`, which skipped `finalizeCredits`, the automation-run
   * mark and the goal record — an orchestrated hire held its reservation
   * forever and its goal never became a candidate.
   */
  let orchestrated: { success: boolean } | null = null;
  let lastStepHadToolCalls: boolean;
  let iteration = 0;
  let textOnlyCount = 0;
  /** Set when the run stopped short of an answer. */
  let stopped: RunStop | null = null;
  /**
   * The most one step has cost. The loop takes another step only while the budget still holds two
   * more calls, that step and the answer after it, so a run that runs out of room writes its
   * answer within its budget instead of past it.
   */
  let largestStepTokens = 0;

  // ── Error loop detection (Phase 2: Self-Correction) ──
  const toolErrorTracker = new Map<string, { count: number; errors: string[] }>();
  let consecutiveErrors = 0;
  const recentToolNames: string[] = []; // Track last N tool names for model selection

  // ── Session time limit ──
  const sessionStartMs = Date.now();

  try {
    let approvalFailed = false;
    if (approval) {
      const current = await executeApprovedAction(
        getDb(),
        approval,
        agent.status === 'active' && (await agentOpensOn(agent, null)) === 'reachable'
          ? (approvalExecutors ?? new Map())
          : new Map(),
      );
      approvalFailed = current.status !== 'executed';
      eventStream.append(
        'observation',
        redactSecrets(JSON.stringify(approvalReceipt(current))).redacted,
        {
          toolName: current.toolName,
        },
      );
      eventStream.append(
        'system_message',
        'The person’s approval decision is final. Report the recorded outcome. This continuation has no tools.',
      );
    }
    // ── Orchestrator mode check ──
    if (!resuming && !session.automationRunId && shouldOrchestrate(session.task, session.depth)) {
      eventStream.append(
        'system_message',
        'Task complexity detected — activating orchestrated execution',
      );

      const orchResult = await orchestrate({
        task: session.task,
        session: {
          _id: session._id,
          userId: session.oxyUserId,
          agentId: session.agentId,
          depth: session.depth,
          config: session.config,
        },
        agent: { name: agentPromptName(agent), description: agent.description },
        eventStream,
        maxConcurrency: Math.min(session.config.maxVMs, 3),
      });

      if (orchResult.executorResults.length > 0) {
        orchestrated = { success: orchResult.success };
        taskCompleted = orchResult.success;
        taskResult = orchResult.result;
        sessionResult = orchResult.result;
        totalSteps = orchResult.executorResults.length;
        // The executors' sessions carry no reservation of their own; what they
        // spent is billed here, against this session's.
        totalTokens = orchResult.executorResults.reduce((sum, r) => sum + r.totalTokens, 0);
      } else {
        eventStream.append('system_message', 'Single subtask — falling back to standard execution');
      }
    }

    // ── Main execution loop ──

    while (
      orchestrated === null &&
      !stateMachine.isTerminal() &&
      totalSteps < session.config.maxSteps &&
      totalTokens + 2 * largestStepTokens < session.config.maxTokens
    ) {
      if (lease.lost) {
        abandoned = true;
        break;
      }

      // Check for cancellation
      const currentStatus = await findAgentSessionStatus(getDb(), sessionId);
      if (
        currentStatus === null ||
        currentStatus === 'cancelled' ||
        (session.workItemId && !(await autonomousWorkMayRun(sessionId)))
      ) {
        eventStream.append('system_message', 'Session cancelled');
        stateMachine.transition('cancelled');
        break;
      }

      // Global time limit — prevent runaway sessions
      if (Date.now() - sessionStartMs > AGENT_MAX_DURATION_MS) {
        eventStream.append('system_message', 'Session time limit reached (10 minutes).');
        stopped = 'time';
        break;
      }

      // Emit structured task progress for frontend
      const planData = todoManager.toJSON();
      const completedItems = planData.items.filter((i) => i.status === 'completed').length;
      eventStream.append(
        'plan_progress',
        `Step ${totalSteps + 1}/${session.config.maxSteps}`,
        undefined,
        {
          taskProgress: {
            stepIndex: totalSteps,
            maxSteps: session.config.maxSteps,
            totalTokens,
            state: stateMachine.current(),
            planCompleted: completedItems,
            planTotal: planData.items.length,
            elapsedMs: Date.now() - sessionStartMs,
            lastAction: recentToolNames[recentToolNames.length - 1] || null,
          },
        },
      );

      // The agent's own `publisher/model`, or the owner's default when it has
      // none or the catalogue no longer offers it (ADR 0012).
      const activeResolved = await resolveStoredModel(agent.modelId).catch(() => null);
      if (!activeResolved) {
        eventStream.append('error', 'No model is available for this agent');
        stateMachine.transition('error');
        sessionResult = 'No model is available for this agent';
        try {
          await updateAgentSession(getDb(), sessionId, {
            status: 'failed',
            result: 'No model is available for this agent',
          });
        } catch (saveErr: unknown) {
          log.agents.warn({ saveErr, sessionId }, 'Failed to record the no-model failure');
        }
        throw new Error('No model is available for this agent');
      }

      const modelId = activeResolved.modelId;
      eventStream.append(
        'thinking',
        `Step ${totalSteps + 1}: Using model ${modelId} in state ${stateMachine.current()}`,
      );

      const model = getAIModel(activeResolved, 'agent_run');
      const startMs = Date.now();

      // Build context (stable prefix + event stream + todo/state tail)
      const messages = buildContextMessages(eventStream, todoManager, stateMachine, iteration);

      try {
        // One action per iteration (Manus principle)
        const result = await generateText({
          model,
          system: systemPrompt,
          messages,
          ...(approval || approvalGate?.stopped ? {} : { tools: allActions, ...toolRouting }),
          // What each request SENDS is bounded by the per-request tool budget:
          // a tool `loadTools` loaded in an earlier iteration stays loaded, because
          // the routing state lives for the whole run (`lib/tool-budget.ts`).
          maxRetries: 0,
          stopWhen: stepCountIs(1), // One action per iteration (Manus principle)
        });

        // Process the single step
        lastStepHadToolCalls = false;
        if (result.steps) {
          for (const step of result.steps) {
            totalSteps++;

            // Record tool calls in event stream
            if (step.toolCalls.length > 0) {
              lastStepHadToolCalls = true;
              textOnlyCount = 0; // Reset when model uses actions
              for (const tc of step.toolCalls) {
                recentToolNames.push(tc.toolName);
                if (recentToolNames.length > 5) recentToolNames.shift(); // Keep last 5
                const toolInput: Record<string, unknown> =
                  tc.input && typeof tc.input === 'object'
                    ? (tc.input as Record<string, unknown>)
                    : {};
                const argsStr = JSON.stringify(toolInput);
                eventStream.append('action', `${tc.toolName}(${argsStr.slice(0, 300)})`, {
                  toolName: tc.toolName,
                  args: toolInput,
                });

                if (stateMachine.canTransition('action_taken')) {
                  stateMachine.transition('action_taken');
                }
              }
            }

            // Record tool results — with error loop detection
            if (step.toolResults.length > 0) {
              for (const tr of step.toolResults) {
                // The result as the tool pipeline bounded it (`wrapToolsWithTruncation`), whole. It
                // was cut to its first 2,000 characters wherever they ended: twenty unread emails
                // became `{"truncated":true,"preview":"{\"data\":[{\"_id\"…`, the run saw no email
                // to summarise, listed them again and again, and spent its token budget
                // (production 2026-11-14).
                const resultStr =
                  typeof tr.output === 'string'
                    ? tr.output
                    : tr.output != null
                      ? JSON.stringify(tr.output)
                      : '';

                // Secret scanning — redact API keys, tokens, passwords before logging
                const { redacted: safeContent, matches: secretMatches } = redactSecrets(resultStr);
                if (secretMatches.length > 0) {
                  eventStream.append(
                    'system_message',
                    `SECRET DETECTED: ${secretMatches.length} secret(s) redacted. Types: ${secretMatches.map((m) => m.type).join(', ')}`,
                  );
                }

                eventStream.append('observation', safeContent, {
                  toolName: tr.toolName,
                  durationMs: Date.now() - startMs,
                });

                // ── Error loop detection ──
                const isToolError =
                  resultStr.startsWith('Error:') ||
                  resultStr.startsWith('Browser error:') ||
                  resultStr.startsWith('MCP tool error:');
                if (isToolError) {
                  consecutiveErrors++;
                  const key = tr.toolName || 'unknown';
                  const existing = toolErrorTracker.get(key) || { count: 0, errors: [] };
                  existing.count++;
                  existing.errors.push(resultStr.slice(0, 200));
                  toolErrorTracker.set(key, existing);

                  // Inject error loop warning after 2 failures of the same tool
                  if (existing.count >= 2) {
                    eventStream.append(
                      'system_message',
                      `CRITICAL: "${key}" has failed ${existing.count} times. Do NOT retry the same approach. ` +
                        `Try a fundamentally different strategy. Previous errors: ${existing.errors.slice(-2).join('; ')}`,
                    );
                  }

                  // Circuit breaker: 5 consecutive errors → force partial completion
                  if (consecutiveErrors >= 5) {
                    eventStream.append(
                      'system_message',
                      'Too many consecutive errors. Stopping execution.',
                    );
                    stopped = 'errors';
                    break;
                  }
                } else {
                  // Only reset consecutive error count for the specific tool that succeeded.
                  // A successful plan(update) between two failed browser calls should NOT
                  // reset the counter — only a successful browser call should.
                  const successKey = tr.toolName || 'unknown';
                  if (toolErrorTracker.has(successKey)) {
                    toolErrorTracker.delete(successKey);
                    consecutiveErrors = Math.max(0, consecutiveErrors - 1);
                  }
                }

                if (stateMachine.canTransition('observation_received')) {
                  stateMachine.transition('observation_received');
                }
              }
            }
          }
        }

        // Track tokens
        const usageTokens = result.usage?.totalTokens || 0;
        totalTokens += usageTokens;
        largestStepTokens = Math.max(largestStepTokens, usageTokens);

        // Record text response (with secret redaction)
        if (result.text) {
          const { redacted: safeText } = redactSecrets(result.text);
          eventStream.append('response', safeText);
        }

        // State transitions
        if (taskCompleted) {
          if (stateMachine.canTransition('task_completed')) {
            stateMachine.transition('task_completed');
          }
        } else if (!lastStepHadToolCalls && result.text) {
          // Model generated text without calling any action.
          // Only treat as completion if: plan is finished, no plan exists and this is
          // the second text-only response, or we've had 2+ consecutive text-only responses.
          textOnlyCount++;
          const planFinished = !todoManager.hasPending();
          const noPlanYet = todoManager.getItems().length === 0;

          if (approval || planFinished || (noPlanYet && textOnlyCount >= 2) || textOnlyCount >= 3) {
            taskCompleted = true;
            taskResult = result.text;
            if (stateMachine.canTransition('task_completed')) {
              stateMachine.transition('task_completed');
            }
          } else {
            // Nudge the model to continue working instead of talking
            eventStream.append(
              'system_message',
              'You generated text but did not call any action. If you are done, call plan(action="complete", result="..."). Otherwise, continue with your next action.',
            );
          }
        } else if (stateMachine.current() === 'REFLECTING') {
          if (stateMachine.canTransition('continue')) {
            stateMachine.transition('continue');
          }
        } else if (stateMachine.current() === 'PLANNING') {
          if (stateMachine.canTransition('plan_created')) {
            stateMachine.transition('plan_created');
          }
        }

        // Persist event stream and stats
        await eventStream.flush();
        try {
          await updateAgentSession(getDb(), sessionId, {
            eventStream: eventStream.toJSON(),
            stats: { totalSteps, totalTokens, lastActivityAt: new Date() },
          });
        } catch (saveErr: unknown) {
          log.agents.warn({ saveErr, sessionId }, 'Failed to save session mid-loop');
        }

        if (approvalGate?.awaitingDecision) {
          await approvalGate.park();
          return 'parked';
        }

        // Context compaction if event stream is large
        await compactContext(eventStream);

        iteration++;
        if (taskCompleted || stopped !== null) break;
      } catch (err: unknown) {
        const errMsg = getErrorMessage(err);

        // Classify error to determine retry strategy
        const reason = classifyError(err);

        eventStream.append('error', `Model error (${reason}): ${errMsg}`);

        log.agents.error({ err, sessionId, reason }, 'Agent generation error');

        totalSteps++;
        if (totalSteps >= session.config.maxSteps) break;
      }
    }

    if (abandoned) {
      log.agents.warn(
        { sessionId },
        'Lost the run lease; leaving the run to the worker that holds it',
      );
      return;
    }

    // ── A run that stopped short writes its answer from what it found ──
    // It used to end with "Token budget exhausted. Partial progress was made." as its result, which
    // was delivered to the person as the gemie's message (2026-11-14).
    if (orchestrated === null && !taskCompleted && stateMachine.current() !== 'CANCELLED') {
      stopped ??=
        totalSteps >= session.config.maxSteps
          ? 'steps'
          : totalTokens + 2 * largestStepTokens >= session.config.maxTokens
            ? 'tokens'
            : null;
    }
    if (stopped !== null && !taskCompleted) {
      const answer = await writeOwedAnswer({
        agentModelId: agent.modelId,
        system: systemPrompt,
        messages: buildContextMessages(eventStream, todoManager, stateMachine, iteration),
        remainingTokens: session.config.maxTokens - totalTokens,
      });
      totalTokens += answer.tokens;
      if (answer.text) {
        taskCompleted = true;
        taskResult = answer.text;
        eventStream.append('response', redactSecrets(answer.text).redacted);
      }
    }

    // ── Session Complete ──

    const machineState = stateMachine.current();
    /**
     * `undefined` means no terminal branch was taken, which is a real outcome:
     * the loop can exit on a cancellation the state machine already recorded, or
     * with neither budget exhausted and no completion. The source expressed that
     * by simply not assigning `session.status`, so the field kept whatever it
     * held — `running`. Left undefined here, the SET clause omits it and the
     * stored value is likewise untouched.
     */
    let finalStatus: 'completed' | 'cancelled' | 'failed' | undefined;
    if (orchestrated !== null && !orchestrated.success) {
      finalStatus = 'failed';
    } else if (machineState === 'CANCELLED') {
      finalStatus = 'cancelled';
      sessionResult = sessionResult || 'Session cancelled';
    } else {
      if (taskCompleted) {
        finalStatus = 'completed';
        sessionResult = taskResult;
        eventStream.append('complete', 'Task completed.');
      } else if (stopped !== null) {
        // No words at all, even asked for them: a failed run, which reaches the person as a typed
        // failure (`work-delivery.ts`), never as this line.
        finalStatus = 'failed';
        sessionResult = UNANSWERED_RESULT[stopped];
        eventStream.append('system_message', `${UNANSWERED_RESULT[stopped]} - session ending`);
      }
    }

    // Finalize credits based on actual token usage (Manus-style billing)
    let creditsCharged: number | undefined;
    if (session.creditReservation) {
      try {
        const finalized = await finalizeCredits(session.creditReservation, {
          totalTokens,
          promptTokens: 0,
          completionTokens: 0,
        });
        creditsCharged = finalized.creditsCharged;
        eventStream.append('system_message', `Credits charged: ${finalized.creditsCharged}`);
      } catch (creditErr: unknown) {
        log.agents.warn({ creditErr, sessionId }, 'Failed to finalize credits');
      }
    }

    await eventStream.flush();
    try {
      await updateAgentSession(getDb(), sessionId, {
        ...(finalStatus !== undefined && { status: finalStatus }),
        ...(sessionResult !== null && { result: sessionResult }),
        eventStream: eventStream.toJSON(),
        stats: {
          completedAt: new Date(),
          totalSteps,
          totalTokens,
          ...(creditsCharged !== undefined && { creditsCharged }),
        },
      });
      if (finalStatus === 'completed') {
        await markAutomationRunForSession(
          getDb(),
          sessionId,
          approvalFailed || approvalGate?.terminal ? 'failed' : 'succeeded',
        );
      } else if (finalStatus === 'cancelled') {
        await markAutomationRunForSession(getDb(), sessionId, 'cancelled');
      } else if (finalStatus === 'failed') {
        await markAutomationRunForSession(getDb(), sessionId, 'failed');
      }
      if (session.goalId) {
        const { recordAgentGoalRun } = await import('../../db/agents/agentRuntimeRepository.js');
        await recordAgentGoalRun(getDb(), {
          goalId: session.goalId,
          oxyUserId: userId,
          status:
            finalStatus === 'completed'
              ? 'candidate'
              : finalStatus === 'cancelled'
                ? 'cancelled'
                : 'blocked',
          turnsUsed: totalSteps,
          tokensUsed: totalTokens,
        });
      }
    } catch (saveErr: unknown) {
      log.agents.warn({ saveErr, sessionId }, 'Failed to save session on completion');
    }
  } catch (err: unknown) {
    log.agents.error({ err, sessionId }, 'Agent session failed');
    // A worker that lost the run must not settle it: the new owner will.
    if (lease.lost) return;

    // Refund credits on failure
    if (session.creditReservation) {
      await safeRefund(session.creditReservation, 'session failed');
    }

    const sessionErrMsg = getErrorMessage(err);
    eventStream.append('error', `Session failed: ${sessionErrMsg}`);

    /**
     * Sanitize the plan before the save.
     *
     * The plan is built from model output. There is no validator on `plan_items` —
     * it is `jsonb` — so a malformed plan would be STORED rather than refused,
     * and the next resume would hand it to `todoManager.loadFromPersisted`. The
     * check therefore has to be here, and clearing it writes NULL to both plan
     * columns, which the CHECK requires as a pair.
     */
    const clearedPlan =
      sessionPlan !== undefined &&
      sessionPlan.items.length > 0 &&
      !sessionPlan.items.every((item) => item.text && item.id != null);

    try {
      await eventStream.flush();
      await updateAgentSession(getDb(), sessionId, {
        status: 'failed',
        result: sessionErrMsg,
        ...(clearedPlan && { plan: null }),
        eventStream: eventStream.toJSON(),
        stats: { completedAt: new Date() },
      });
      await markAutomationRunForSession(getDb(), sessionId, 'failed');
      if (session.goalId) {
        const { recordAgentGoalRun } = await import('../../db/agents/agentRuntimeRepository.js');
        await recordAgentGoalRun(getDb(), {
          goalId: session.goalId,
          oxyUserId: userId,
          status: 'blocked',
          turnsUsed: totalSteps,
          tokensUsed: totalTokens,
        });
      }
    } catch (saveErr: unknown) {
      log.agents.error({ saveErr, sessionId }, 'Failed to save session in outer catch');
    }
  }
}

/** The most an owed answer writes: a reply to the person, not a report. */
const OWED_ANSWER_MAX_OUTPUT_TOKENS = 2_048;

/**
 * The answer a run owes when it stopped short: one tools-disabled call over everything it observed
 * (`owedAnswerRequest`, the chat's own synthesis request), in the person's language. It spends
 * only what the run's budget has left: its input is estimated first, and a call that would not fit
 * is not made (the run then has no answer). Its tokens count against the run; an inference failure
 * here is no answer, never a thrown run.
 */
async function writeOwedAnswer(input: {
  agentModelId: string | null | undefined;
  system: string;
  messages: ModelMessage[];
  remainingTokens: number;
}): Promise<{ text: string; tokens: number }> {
  const inputTokens =
    estimateTokenCount(input.system) +
    input.messages.reduce(
      (sum, message) =>
        sum +
        estimateMessageTokens(
          message.role,
          typeof message.content === 'string' ? message.content : JSON.stringify(message.content),
        ),
      0,
    );
  const outputTokens = Math.min(OWED_ANSWER_MAX_OUTPUT_TOKENS, input.remainingTokens - inputTokens);
  if (outputTokens < OWED_ANSWER_MAX_OUTPUT_TOKENS / 4) return { text: '', tokens: 0 };
  const resolved = await resolveStoredModel(input.agentModelId).catch(() => null);
  if (!resolved) return { text: '', tokens: 0 };
  try {
    const result = await generateText(
      owedAnswerRequest(
        {
          model: getAIModel(resolved, 'agent_run'),
          system: input.system,
          maxRetries: 0,
          maxOutputTokens: outputTokens,
        },
        input.messages,
      ),
    );
    return { text: result.text.trim(), tokens: result.usage?.totalTokens || 0 };
  } catch (err: unknown) {
    log.agents.warn({ err }, 'A run that stopped short could not write its answer');
    return { text: '', tokens: 0 };
  }
}
