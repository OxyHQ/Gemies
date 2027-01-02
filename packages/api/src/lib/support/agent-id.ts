/**
 * How a customer-support draft is told from a gemie's (`lib/support/approvals.ts`).
 *
 * A leaf on purpose: the approve route and the approval worker ask this on every draft, and must
 * not load the support tools to do it.
 */
const SUPPORT_AGENT_PREFIX = 'support:';

/** The virtual gemie a tenant's support drafts are saved under. */
export function supportAgentId(tenantId: string): string {
  return `${SUPPORT_AGENT_PREFIX}${tenantId}`;
}

export function isSupportApproval(approval: { agentId: string }): boolean {
  return approval.agentId.startsWith(SUPPORT_AGENT_PREFIX);
}

export function supportTenantIdOf(approval: { agentId: string }): string {
  return approval.agentId.slice(SUPPORT_AGENT_PREFIX.length);
}
