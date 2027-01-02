/**
 * Starting a conversation as a support visitor (`POST /v1/conversations/new`, ADR 0054): with the one
 * gemie the session is for, and no faster than a person would.
 */
import type { Request } from 'express';
import type { SupportPrincipal } from '../../middleware/support-principal.js';
import { admitSupportRequest } from './rate-limit.js';
import { findSupportTenant } from './tenants.js';

export type VisitorConversationStart =
  | { readonly ok: true; readonly body: { agentId: string } }
  /** Without a delay: what was asked for does not exist for a visitor. */
  | { readonly ok: false; readonly retryAfterSeconds?: number };

/**
 * The request a visitor's may become: `{ agentId }` and nothing else of theirs. Another gemie, a
 * group or a thread is refused rather than dropped, so nobody believes they got one.
 */
export async function startVisitorConversation(
  req: Request,
  visitor: SupportPrincipal,
): Promise<VisitorConversationStart> {
  const asked = (req.body ?? {}) as Record<string, unknown>;
  const tenant = findSupportTenant(visitor.tenantId);
  if (
    tenant === null ||
    (asked.agentId !== undefined && asked.agentId !== visitor.agentId) ||
    asked.agentIds !== undefined ||
    asked.threadId !== undefined
  ) {
    return { ok: false };
  }
  const admission = await admitSupportRequest(
    'conversation',
    [
      { kind: 'ip', id: req.ip ?? 'unknown' },
      { kind: 'session', id: visitor.sessionId },
    ],
    { perMinute: tenant.anonymous.perMinute, perDay: tenant.anonymous.perDay },
  );
  if (!admission.allowed) return { ok: false, retryAfterSeconds: admission.retryAfterSeconds };
  return { ok: true, body: { agentId: visitor.agentId } };
}
