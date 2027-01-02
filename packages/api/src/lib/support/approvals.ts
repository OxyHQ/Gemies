/**
 * Customer support's confirm-gated writes, on ADR 0044's rails.
 *
 * A write the assistant proposes (cancelling a subscription, recording a feature idea) is a frozen
 * draft in `action_approvals`, created by the same `ActionApprovalGate` every gemie uses, with the
 * policy forced on. The person confirms on a card through `POST /v1/action-approvals/:id/approve`;
 * that route then calls `executeSupportApproval` with THEIR request, so the provider call runs
 * once, as them, with the bearer they just sent and never a stored one. The committed
 * `approved → executing` claim, the frozen arguments, the idempotency key and the settled receipt
 * are `executeApprovedAction`'s, unchanged.
 *
 * Support has no gemie row and no conversation in the gemie store, so:
 *  - its drafts name the virtual agent `support:<tenant>` (`supportAgentId`), which is how the
 *    approve route and the approval worker recognise them;
 *  - the worker never resumes them into a chat: one that was approved but never executed (the
 *    approving request died) is closed as failed, because nothing else holds the person's bearer.
 */
import type { Request } from 'express';
import { fingerprint } from '../approvals/intent.js';
import { ActionApprovalGate, executeApprovedAction } from '../approvals/policy.js';
import {
  type ActionApproval,
  claimActionExecution,
  settleActionExecution,
} from '../../db/approvals/actionApprovalRepository.js';
import type { ApiDatabase } from '../../db/index.js';
import { log } from '../logger.js';
import { supportAgentId, supportTenantIdOf } from './agent-id.js';
import { oxyAccountPort, type SupportAccountPort } from './oxy-account.js';
import { findSupportTenant } from './tenants.js';
import { buildSupportTools, type SupportStore } from './tools.js';

function tenantOf(approval: Pick<ActionApproval, 'agentId'>) {
  return findSupportTenant(supportTenantIdOf(approval));
}

/**
 * The gate of one support request: one draft ends its tool phase (ADR 0044). The request is the
 * conversation plus the person's messages so far, so a retry of the same message sees the same
 * draft and a later message starts a new request.
 */
export function supportApprovalGate(input: {
  tenantId: string;
  oxyUserId: string;
  conversationId: string;
  userMessages: readonly string[];
  requestText: string;
}): ActionApprovalGate {
  const requestKey = fingerprint([input.conversationId, input.userMessages]);
  return new ActionApprovalGate({
    agentId: supportAgentId(input.tenantId),
    oxyUserId: input.oxyUserId,
    conversationId: input.conversationId,
    origin: 'chat',
    originId: `${input.conversationId}:${requestKey}`,
    approvalScope: { requestKey, ancestors: [] },
    requestText: input.requestText.slice(0, 8_000),
  });
}

/**
 * Runs the draft the person just approved, as them. Returns the settled row; never throws for a
 * refused or failed dispatch (that is the row's `failed` status), only for an infrastructure fault.
 */
export async function executeSupportApproval(
  db: ApiDatabase,
  req: Request,
  approval: ActionApproval,
  store: SupportStore,
  account: SupportAccountPort = oxyAccountPort(req, approval.oxyUserId),
): Promise<ActionApproval> {
  const tenant = tenantOf(approval);
  if (!tenant || approval.oxyUserId !== req.user?.id) return approval;
  const { approvalExecutors } = buildSupportTools(
    {
      // A draft the person already confirmed is settled whatever the tenant's tools are now: the
      // flag decides whether the assistant may CREATE drafts, never whether a confirmed one runs.
      tenant: { ...tenant, accountTools: true },
      locale: 'en',
      conversationId: approval.conversationId,
      sessionId: null,
      aiNoticeVersion: null,
      clientContext: null,
      actor: {
        userId: approval.oxyUserId,
        name: null,
        username: req.user.username ?? null,
        email: req.user.email ?? null,
      },
      account,
      history: [],
      store,
      admitHandoff: async () => true,
    },
    undefined,
  );
  const settled = await executeApprovedAction(db, approval, approvalExecutors, {
    noAgentSetting: true,
  });
  await store
    .audit({
      tenantId: tenant.id,
      conversationId: approval.conversationId,
      userId: approval.oxyUserId,
      action: 'approval_settled',
      toolName: approval.toolName,
      metadata: { approvalId: approval.id, status: settled.status },
    })
    .catch((err: unknown) => log.general.warn({ err }, 'Support could not audit an approval'));
  return settled;
}

/** How long the approving request has to claim its own draft before the worker may close it. */
const APPROVER_GRACE_MS = 2 * 60_000;

/**
 * The worker's side of a settled support draft. Nothing is resumed into a chat. A draft still
 * `approved` past the grace was never executed (the approving request died, and the bearer is
 * gone with it): it is closed as failed so the person can ask again, never dispatched blind.
 */
export async function closeOrphanedSupportApproval(
  db: ApiDatabase,
  approval: ActionApproval,
  now = new Date(),
): Promise<void> {
  if (approval.status !== 'approved') return;
  const decidedAt = approval.decidedAt?.getTime() ?? 0;
  if (now.getTime() - decidedAt < APPROVER_GRACE_MS) {
    throw new Error('The support approval is still being executed by the approving request');
  }
  const claim = await claimActionExecution(db, approval);
  if (claim?.status !== 'executing') return;
  await settleActionExecution(db, claim.id, {
    status: 'failed',
    error: 'The confirmation did not finish. Ask again and confirm once more.',
  });
}
