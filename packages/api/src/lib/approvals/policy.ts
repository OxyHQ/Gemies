import { readAgentApprovalSetting } from '../../db/agents/agentApprovalSettings.js';
import { asSchema, type Tool, type ToolSet, type ToolExecutionOptions } from 'ai';
import {
  type ActionApproval,
  claimActionExecution,
  findOriginApproval,
  hasRejectedApprovalAncestor,
  draftUnlessVetoed,
  parkActionOrigin,
  settleActionExecution,
} from '../../db/approvals/actionApprovalRepository.js';
import { upsertConversation } from '../../db/chat/conversationRepository.js';
import { getDb } from '../../db/index.js';
import {
  approvalOriginKey,
  awaitingApproval,
  type ApprovalReplyChannel,
  type ApprovalScope,
} from '../../domain/action-approval.js';
import { classifyActionRisk } from '../agent/governance.js';
import { analyzeThreat } from '../agent/threat-detector.js';
import {
  approvalTargetOf,
  copyToolEffects,
  isOxyAppTool,
  resolveToolEffect,
  toolEffectOf,
  type ToolEffect,
} from '../agent/tool-effects.js';
import { publishConversation } from '../realtime/conversations.js';

import { approvalIntentFingerprint, fingerprint } from './intent.js';

/** A pending draft expires after 24 hours. */
const APPROVAL_TTL_SECONDS = 24 * 60 * 60;
export const APPROVAL_EXECUTION_TIMEOUT_MS = 75_000;

type Origin = Pick<ActionApproval, 'oxyUserId' | 'agentId' | 'origin' | 'originId'> & {
  conversationId?: string | null;
  sessionId?: string;
  assistantMessageId?: string;
  approvalScope?: ApprovalScope;
  canDraft?: boolean;
  replyChannel?: ApprovalReplyChannel;
  attachments?: ActionApproval['attachments'];
  requestText?: string;
  surfaceApplicationId?: string | null;
  mcpServerId?: string;
  openConversation?: () => Promise<string>;
};

export interface ChatApprovalContext {
  conversationId: string;
  requestIdentity: string | readonly unknown[];
  assistantMessageId?: string;
  replyChannel?: ApprovalReplyChannel;
  attachments?: ActionApproval['attachments'];
  surfaceApplicationId?: string | null;
  mcpServerId?: string;
  openConversation?: () => Promise<string>;
}

/** Both chat runtimes use the gemie that the caller already resolved and authorized. */
export function chatActionApprovalGate(
  agent: { id: string; ownerOxyAccountId: string | null },
  oxyUserId: string,
  requestText: string,
  context: ChatApprovalContext,
) {
  if (!agent.ownerOxyAccountId) return undefined;
  const { conversationId, requestIdentity, ...delivery } = context;
  const requestKey = fingerprint([conversationId, requestIdentity]);
  return new ActionApprovalGate({
    ...delivery,
    agentId: agent.id,
    oxyUserId,
    conversationId,
    origin: 'chat',
    originId: `${conversationId}:${typeof requestIdentity === 'string' ? requestIdentity : requestKey}`,
    approvalScope: { requestKey, ancestors: [] },
    requestText: requestText.slice(0, 8000),
  });
}

interface ApprovalExecutor {
  definition: Tool;
  binding: (
    args: Record<string, unknown>,
    invocation: ToolExecutionOptions,
  ) => Promise<string | undefined>;
  target: (binding?: string) => Promise<string>;
  execute: NonNullable<Tool['execute']>;
}
export type ApprovalExecutors = ReadonlyMap<string, ApprovalExecutor>;

function draftExpiry(): Date {
  return new Date(Date.now() + APPROVAL_TTL_SECONDS * 1000);
}

function prettify(value: string): string {
  const words = value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function draftPreview(toolName: string, args: Record<string, unknown>, effect: ToolEffect) {
  return {
    title: prettify(toolName.replace(/^(?:oxy|mcp)_/, '')),
    action: effect === 'outgoing' ? ('send' as const) : ('approve' as const),
    fields: Object.entries(args).map(([name, value]) => ({
      name,
      label: prettify(name === 'chatId' ? 'Recipient' : name),
      value: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
    })),
  };
}

export function approvalReceipt(
  approval: Pick<ActionApproval, 'id' | 'status' | 'result' | 'error'>,
) {
  switch (approval.status) {
    case 'executed':
      return { status: approval.status, result: approval.result };
    case 'rejected':
      return {
        status: approval.status,
        message:
          'The person rejected this action. Do not retry, reword, delegate or use another route for this request.',
      };
    case 'expired':
      return {
        status: approval.status,
        message: 'This draft expired. The person can ask for a new draft in a new message.',
      };
    case 'failed':
      return {
        status: approval.status,
        error: approval.error,
        message: 'Do not retry this action.',
      };
    default:
      return {
        status: 'awaiting_approval',
        approvalId: approval.id,
        message: 'The draft has not run. It is waiting for the person’s decision in chat.',
      };
  }
}

export function channelDecisionText({
  status,
  preview,
}: Pick<ActionApproval, 'status' | 'preview'>) {
  switch (status) {
    case 'executed':
      return preview.action === 'send'
        ? 'The draft was approved and sent.'
        : 'The action was approved and completed.';
    case 'rejected':
      return 'The action was rejected in the Gemies app.';
    case 'expired':
      return 'The action expired in the Gemies app.';
    case 'failed':
      return 'The approved action could not be completed. Check the Gemies app for details.';
    default:
      return 'This action is awaiting approval in the Gemies app.';
  }
}

/**
 * One draft ends the tool phase of the origin. The origin-wide fence also covers a renamed
 * operation, a different connector, and a handoff, which argument equality cannot guarantee.
 */
export class ActionApprovalGate {
  private draft?: Promise<ActionApproval | undefined>;
  private rejected = false;
  private prior?: Promise<ActionApproval | null>;
  current?: ActionApproval;

  private readonly scope: ApprovalScope;

  constructor(private readonly origin: Origin) {
    this.scope = origin.approvalScope ?? {
      requestKey: approvalOriginKey(origin.origin, origin.originId),
      ancestors: [],
    };
  }

  get canDraft() {
    return this.origin.canDraft !== false;
  }

  get descendantScope(): ApprovalScope {
    return {
      requestKey: this.scope.requestKey,
      ancestors: [
        ...this.scope.ancestors,
        approvalOriginKey(this.origin.origin, this.origin.originId),
      ],
    };
  }

  get stopped() {
    return this.draft !== undefined || this.current !== undefined || this.rejected;
  }

  get awaitingDecision() {
    return this.current !== undefined && awaitingApproval(this.current.status);
  }

  get terminal() {
    return (
      this.rejected || this.current?.status === 'rejected' || this.current?.status === 'expired'
    );
  }

  /** A verified channel caller needs words to relay even when inference stops on a tool result. */
  get pendingReply() {
    return this.origin.replyChannel && this.current && awaitingApproval(this.current.status)
      ? channelDecisionText(this.current)
      : undefined;
  }

  async priorDecision() {
    const db = getDb();
    const { oxyUserId, origin, originId } = this.origin;
    this.prior ??= findOriginApproval(db, oxyUserId, origin, originId);
    this.current ??= (await this.prior) ?? undefined;
    if (
      !this.current &&
      !this.rejected &&
      this.scope.ancestors.length > 0 &&
      (await hasRejectedApprovalAncestor(db, oxyUserId, this.scope))
    ) {
      this.rejected = true;
    }
    return this.current;
  }

  async intercept(
    toolName: string,
    args: Record<string, unknown>,
    executor: ApprovalExecutor,
    effect: ToolEffect,
    invocation: ToolExecutionOptions,
  ) {
    this.draft ??= this.save(toolName, args, executor, effect, invocation);
    return this.blockedResult();
  }

  async blockedResult() {
    const approval = this.draft === undefined ? this.current : await this.draft;
    if (this.rejected) {
      return approvalReceipt({ status: 'rejected', id: '', result: null, error: null });
    }
    if (approval) {
      this.current = approval;
      return approvalReceipt(approval);
    }
    return {
      status: 'awaiting_approval',
      message: 'This turn is parked. Wait for the person’s decision.',
    };
  }

  async park(usage?: Parameters<typeof parkActionOrigin>[2]) {
    const approval = this.current ?? (await this.draft);
    if (approval) await parkActionOrigin(getDb(), approval.id, usage);
  }

  private async save(
    toolName: string,
    input: Record<string, unknown>,
    executor: ApprovalExecutor,
    effect: ToolEffect,
    invocation: ToolExecutionOptions,
  ) {
    const db = getDb();
    const {
      oxyUserId,
      agentId,
      origin,
      originId,
      sessionId,
      assistantMessageId,
      requestText,
      surfaceApplicationId,
      mcpServerId,
      replyChannel,
      attachments,
    } = this.origin;
    // The preview and dispatch both read this same value.
    const args = JSON.parse(JSON.stringify(input)) as Record<string, unknown>;
    const existing = await this.priorDecision();
    if (existing || this.rejected) return existing;
    const binding = await executor.binding(args, invocation);
    const [target, conversationId] = await Promise.all([
      executor.target(binding),
      this.origin.openConversation?.() ?? this.origin.conversationId ?? `approval-${agentId}`,
    ]);
    if (origin !== 'chat' && !this.origin.openConversation && !this.origin.conversationId) {
      await upsertConversation(db, {
        oxyUserId,
        agentId,
        conversationId,
        titleOnInsert: 'Action approvals',
        source: 'app',
      });
    }
    const metadata = toolEffectOf(executor.definition);
    const intentFingerprint = approvalIntentFingerprint({
      toolName,
      args,
      binding,
      connector: metadata?.connector,
      recipient: await metadata?.recipient?.(args, invocation),
    });
    const draft = await draftUnlessVetoed(db, {
      requestKey: this.scope.requestKey,
      ancestorOriginKeys: this.scope.ancestors,
      intentFingerprint,
      attachments,
      replyChannel,
      oxyUserId,
      agentId,
      conversationId,
      origin,
      originId,
      sessionId,
      assistantMessageId,
      toolName,
      args,
      preview: draftPreview(toolName, args, effect),
      target,
      idempotencyKey: fingerprint([oxyUserId, origin, originId, toolName, target, args]),
      expiresAt: draftExpiry(),
      requestText,
      surfaceApplicationId,
      mcpServerId,
    });
    if (draft.veto) {
      this.rejected = true;
      return undefined;
    }
    const { row } = draft;
    if (!row) throw new Error('Could not save an action draft');
    void publishConversation(oxyUserId, conversationId).catch(() => undefined);
    return row;
  }
}

export function applyApprovalPolicy(
  tools: ToolSet,
  gate: ActionApprovalGate | undefined,
  enabled: () => Promise<boolean>,
): ApprovalExecutors {
  const executors = new Map<string, ApprovalExecutor>();
  for (const [name, definition] of Object.entries(tools)) {
    const execute = definition.execute;
    if (!execute) continue;
    const executor: ApprovalExecutor = {
      definition,
      binding: async (args, invocation) => approvalTargetOf(definition, args, invocation),
      target: async (binding) =>
        fingerprint([
          name,
          binding,
          toolEffectOf(definition)?.catalogDefinition,
          await asSchema(definition.inputSchema).jsonSchema,
        ]),
      execute,
    };
    const effect = toolEffectOf(definition)?.effect;
    if (
      typeof effect === 'function' ||
      effect === undefined ||
      ['outgoing', 'spend', 'unknown'].includes(effect)
    ) {
      executors.set(name, executor);
    }
    const wrapped = copyToolEffects(definition);
    tools[name] = wrapped;
    wrapped.execute = async (input, options) => {
      if (gate?.stopped) return gate.blockedResult();
      const args =
        input && typeof input === 'object' && !Array.isArray(input)
          ? (input as Record<string, unknown>)
          : {};
      // A setting read happens at the call, so a tool assembled before a toggle still sees it.
      const effect = toolEffectOf(definition)?.effect;
      if (effect === 'read') return execute(input, options);
      // A retry of an already parked origin must see its decision even after a toggle.
      if (gate && ((await gate.priorDecision()) || gate.stopped)) return gate.blockedResult();
      const approvals = await enabled();
      if (gate?.stopped) return gate.blockedResult();
      if (!approvals) return execute(input, options);
      const invocation = { ...options };
      const resolvedEffect = await resolveToolEffect(definition, args, { approvals, invocation });
      const risk = classifyActionRisk(resolvedEffect, args, { catalog: isOxyAppTool(definition) });
      if (gate?.stopped) return gate.blockedResult();
      if (risk.riskLevel === 'R3') return { error: risk.reason };
      if (risk.riskLevel !== 'requires_approval') return execute(input, invocation);
      if (analyzeThreat(name, args).shouldBlock)
        return { error: 'Action blocked by security policy.' };
      if (!gate?.canDraft)
        return { error: 'This action requires approval in the person’s conversation.' };
      return gate.intercept(name, args, executor, resolvedEffect, invocation);
    };
  }
  return executors;
}

function resultError(result: unknown): string | undefined {
  let payload = result;
  if (typeof result === 'string') {
    if (/^(?:MCP tool error:|Error:)/i.test(result))
      return 'The provider could not complete the action.';
    try {
      payload = JSON.parse(result);
    } catch {
      return undefined;
    }
  }
  if (payload && typeof payload === 'object') {
    const data = payload as Record<string, unknown>;
    if (data.error || data.isError === true || data.success === false || data.ok === false) {
      return data.error === 'oxy_app_result_unknown'
        ? 'The provider outcome is unknown. The action will not run again.'
        : 'The provider could not complete the action.';
    }
  }
  return undefined;
}

/** The committed CAS is the only permission to enter the provider's execution function. */
export async function executeApprovedAction(
  db: ReturnType<typeof getDb>,
  approval: ActionApproval,
  executors: ApprovalExecutors,
  /**
   * A draft of customer support (`lib/support/approvals.ts`) belongs to no gemie row: its drafts are
   * always confirmed, so there is no setting to read. Everything else about dispatch is the same.
   */
  options: { noAgentSetting?: boolean } = {},
): Promise<ActionApproval> {
  if (approval.status !== 'approved') return approval;
  // Check the live setting on dispatch. Either value honors this existing draft's
  // explicit decision. The setting controls proposal creation, never auto-dispatch.
  const setting = options.noAgentSetting
    ? { enabled: true }
    : await readAgentApprovalSetting(db, approval.agentId);
  const claim = await claimActionExecution(db, approval);
  if (!claim) throw new Error('An approval worker already owns execution');
  if (claim.status !== 'executing') return claim;
  void publishConversation(claim.oxyUserId, claim.conversationId);
  const executor = executors.get(claim.toolName);
  const invocation: ToolExecutionOptions = {
    toolCallId: claim.idempotencyKey,
    messages: [],
    abortSignal: AbortSignal.timeout(APPROVAL_EXECUTION_TIMEOUT_MS),
  };
  let outcome: Parameters<typeof settleActionExecution>[2];
  try {
    if (
      !setting ||
      !executor ||
      classifyActionRisk(
        await resolveToolEffect(executor.definition, claim.args, { approvals: true, invocation }),
        claim.args,
        { catalog: isOxyAppTool(executor.definition) },
      ).riskLevel !== 'requires_approval' ||
      (await executor.target(await executor.binding(claim.args, invocation))) !== claim.target
    ) {
      throw new Error('tool_changed');
    }
    const result = await executor.execute(claim.args, invocation);
    const error = resultError(result);
    outcome = error ? { status: 'failed', error } : { status: 'executed', result: result ?? null };
  } catch (error) {
    outcome = {
      status: 'failed',
      error:
        error instanceof Error && error.message === 'tool_changed'
          ? 'The tool or connected account changed before the decision.'
          : 'The provider outcome is unknown. The action will not run again.',
    };
  }
  const settled = await settleActionExecution(db, claim.id, outcome);
  if (!settled) throw new Error('The approval execution has already closed');
  return settled;
}
