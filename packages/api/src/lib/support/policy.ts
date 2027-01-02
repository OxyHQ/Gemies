/**
 * The abuse and cost policy of the support lane, in one place.
 *
 * What a visitor (or anyone) can cost is bounded four ways, all server-side and all in the tenant's
 * code constants (`tenants.ts`), so no request can widen them:
 *  - who may ask: a signed-in person, or a visitor holding a Turnstile-verified session
 *    (`session.ts`); the session is bound to the tenant, the browser origin and the widget session;
 *  - how often: burst and daily caps per address, per session and per account (`rate-limit.ts`);
 *  - how much: message, conversation and answer sizes, steps and turns per conversation;
 *  - how much in total: a daily token budget for the whole tenant. When it is spent the assistant
 *    says so and points to the human inbox and the support address; it never runs past it.
 * Off-topic requests are refused by the scope guard (`topic-guard.ts`) and counted here: a subject
 * is flagged after `offTopic.flagAt` refusals in a day and answered without a model after
 * `offTopic.blockAt`.
 */
import type { Request } from 'express';
import { log } from '../logger.js';
import { addSupportCounter, readSupportCounter, type SupportRateSubject } from './rate-limit.js';
import { checkSupportSession } from './session.js';
import type { SupportTenant } from './tenants.js';

const tenantSubject = (tenant: SupportTenant): SupportRateSubject => ({
  kind: 'tenant',
  id: tenant.id,
});

/** Whether a visitor's request carries a live, matching support session. */
export function hasVisitorSession(req: Request, tenant: SupportTenant, sessionId: string) {
  return checkSupportSession(req.get('x-support-session') ?? undefined, {
    tenantId: tenant.id,
    origin: req.get('origin') ?? '',
    sessionId,
  });
}

export async function budgetExhausted(tenant: SupportTenant): Promise<boolean> {
  return (await readSupportCounter('tokens', tenantSubject(tenant))) >= tenant.dailyTokenBudget;
}

export async function spendTokens(tenant: SupportTenant, tokens: number): Promise<void> {
  if (tokens <= 0) return;
  const total = await addSupportCounter('tokens', tenantSubject(tenant), Math.ceil(tokens));
  // One warning as the day crosses 80% and one at the ceiling: enough to page on, never a flood.
  const warnAt = Math.floor(tenant.dailyTokenBudget * 0.8);
  if (total - tokens < warnAt && total >= warnAt) {
    log.general.warn({ tenant: tenant.id, total }, 'support.budget.warning: 80% of the day spent');
  }
  if (total - tokens < tenant.dailyTokenBudget && total >= tenant.dailyTokenBudget) {
    log.general.error({ tenant: tenant.id, total }, 'support.budget.exhausted');
  }
}

/** The most refusals any of `subjects` has had today. */
export async function offTopicStrikes(subjects: readonly SupportRateSubject[]): Promise<number> {
  const counts = await Promise.all(subjects.map((s) => readSupportCounter('offtopic', s)));
  return Math.max(0, ...counts);
}

/** Counts one refusal against every subject; returns the new highest count. */
export async function recordOffTopic(
  tenant: SupportTenant,
  subjects: readonly SupportRateSubject[],
  context: { conversationId: string },
): Promise<{ strikes: number; flagged: boolean }> {
  const counts = await Promise.all(subjects.map((s) => addSupportCounter('offtopic', s)));
  const strikes = Math.max(0, ...counts);
  const flagged = strikes >= tenant.offTopic.flagAt;
  if (flagged) {
    log.general.warn(
      { tenant: tenant.id, strikes, conversationId: context.conversationId },
      'support.abuse.flag: repeated off-topic requests',
    );
  }
  return { strikes, flagged };
}
