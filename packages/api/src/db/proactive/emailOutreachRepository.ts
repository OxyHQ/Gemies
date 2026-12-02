/**
 * The two tables behind "tell me about important emails" (`db/schema/proactive.ts`).
 *
 * Owned by `lib/proactive/email-outreach.ts` and the settings route; nothing
 * else reads or writes them.
 */

import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { ALIA_GEMIE_ID } from '../../domain/alia-gemie.js';
import type { Executor } from '../index.js';
import { agentInboxItems } from '../schema/agent-runtime.js';
import { agentWorkItems } from '../schema/agent-work.js';
import { agents } from '../schema/agents.js';
import { inboxWakeEnabled } from '../agents/agentInboxRepository.js';
import {
  emailAlertPreferences,
  emailOutreachDecisions,
  type EmailOutreachVerdict,
} from '../schema/proactive.js';

/** No row is ON, for Alia and for an agent's own mailbox alike. */
export const EMAIL_ALERTS_DEFAULT = true;

/** The ADR 0034 rollout can still read a pre-0136 Alia preference from the null row. */
function gemieIs(agentId: string) {
  return agentId === ALIA_GEMIE_ID
    ? or(eq(emailAlertPreferences.agentId, agentId), isNull(emailAlertPreferences.agentId))
    : eq(emailAlertPreferences.agentId, agentId);
}

/** Whether this person wants to hear about important email from this gemie (Alia's: their own Inbox). */
export async function isEmailAlertEnabled(
  db: Executor,
  oxyUserId: string,
  agentId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ enabled: emailAlertPreferences.enabled })
    .from(emailAlertPreferences)
    .where(and(eq(emailAlertPreferences.oxyUserId, oxyUserId), gemieIs(agentId)))
    .orderBy(sql`${emailAlertPreferences.agentId} nulls last`)
    .limit(1);
  return row?.enabled ?? EMAIL_ALERTS_DEFAULT;
}

/** Every switch this person has set, keyed by gemie id. Unset ones are absent. */
export async function listEmailAlertPreferences(
  db: Executor,
  oxyUserId: string,
): Promise<Map<string, boolean>> {
  const rows = await db
    .select({ agentId: emailAlertPreferences.agentId, enabled: emailAlertPreferences.enabled })
    .from(emailAlertPreferences)
    .where(eq(emailAlertPreferences.oxyUserId, oxyUserId))
    .orderBy(sql`${emailAlertPreferences.agentId} nulls first`);
  return new Map(rows.map((row) => [row.agentId ?? ALIA_GEMIE_ID, row.enabled]));
}

export async function setEmailAlertPreference(
  db: Executor,
  input: { oxyUserId: string; agentId: string; enabled: boolean },
): Promise<void> {
  await db
    .insert(emailAlertPreferences)
    .values({ oxyUserId: input.oxyUserId, agentId: input.agentId, enabled: input.enabled })
    .onConflictDoUpdate({
      target: [emailAlertPreferences.oxyUserId, emailAlertPreferences.agentId],
      set: { enabled: input.enabled, updatedAt: sql`date_trunc('milliseconds', now())` },
    });
}

const CLAIM_LEASE_MS = 60_000;
const MIN_RETRY_MS = 2 * 60_000;
export const EMAIL_RECOVERY_DELAY_MS = 60 * 60_000;
export const EMAIL_OUTREACH_HORIZON_MS = 24 * EMAIL_RECOVERY_DELAY_MS;
const RECOVERABLE_FAILURE = 'classification_unavailable';

type Decision = typeof emailOutreachDecisions.$inferSelect;
type Recipient = Pick<Decision, 'agentId' | 'oxyUserId'> & { wakeSubscriber: boolean };

interface Claim extends Recipient {
  id: string;
  attempts: number;
  leasedAt: Date;
  createdAt: Date;
  category?: string;
  postedMessageId: string | null;
}

type QueuedEmail = Pick<Decision, 'id' | 'agentId' | 'oxyUserId' | 'updatedAt'> & {
  category: string;
};
type Acquisition =
  | { kind: 'claimed'; claim: Claim }
  | { kind: 'queued'; email: QueuedEmail }
  | { kind: 'busy'; retryAt: Date }
  | { kind: 'settled' };

function leaseReason(
  phase: 'leased' | 'deferred',
  claim: Pick<Claim, 'wakeSubscriber' | 'attempts' | 'category'>,
) {
  return `${phase}:${claim.wakeSubscriber ? 'subscriber' : 'fallback'}:${claim.attempts}${claim.category ? `:${claim.category}` : ''}`;
}

function emailRetryAt(attempts: number, since: Date, createdAt: Date) {
  const horizon = createdAt.getTime() + EMAIL_OUTREACH_HORIZON_MS;
  const next =
    since.getTime() + Math.min(EMAIL_RECOVERY_DELAY_MS, MIN_RETRY_MS * 2 ** (attempts - 1));
  return new Date(since.getTime() < horizon ? Math.min(horizon, next) : next);
}

export function emailInboxKey(id: string) {
  return `inbox-email:${id}`;
}

/** Claim by mailbox and message. A queued email remains assigned until its run starts or releases it. */
export async function claimEmailOutreach(
  db: Executor,
  input: Recipient & {
    mailboxAccountId: string;
    messageId: string;
    eligibleAgentIds?: readonly string[];
  },
  now = new Date(),
): Promise<Acquisition> {
  const { mailboxAccountId, messageId, eligibleAgentIds, ...recipient } = input;
  const { agentId, oxyUserId } = recipient;
  const decisions = emailOutreachDecisions;
  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(decisions)
      .values({
        mailboxAccountId,
        messageId,
        agentId,
        oxyUserId,
        verdict: 'pending',
        reason: leaseReason('leased', { ...recipient, attempts: 1 }),
        updatedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing({ target: [decisions.mailboxAccountId, decisions.messageId] })
      .returning({ id: decisions.id, createdAt: decisions.createdAt });
    if (inserted)
      return {
        kind: 'claimed',
        claim: { ...inserted, ...recipient, attempts: 1, leasedAt: now, postedMessageId: null },
      };

    const [existing] = await tx
      .select()
      .from(decisions)
      .where(emailDecisionKey(mailboxAccountId, messageId))
      .for('update');
    if (!existing) return { kind: 'busy', retryAt: new Date(now.getTime() + CLAIM_LEASE_MS) };
    if (existing.verdict === 'failed' && existing.reason === RECOVERABLE_FAILURE) {
      const retryAt = new Date(existing.updatedAt.getTime() + EMAIL_RECOVERY_DELAY_MS);
      if (retryAt > now) return { kind: 'busy', retryAt };
    } else if (existing.verdict !== 'pending') {
      return { kind: 'settled' };
    }

    const queued = /^queued:([a-z_]+)$/.exec(existing.reason ?? '');
    if (queued)
      return {
        kind: 'queued',
        email: {
          id: existing.id,
          agentId: existing.agentId,
          oxyUserId: existing.oxyUserId,
          category: queued[1],
          updatedAt: existing.updatedAt,
        },
      };

    // Pending claims from before leased delivery have no marker and can be claimed immediately.
    const lease = /^(leased|deferred):(subscriber|fallback):([1-9]\d*)(?::([a-z_]+))?$/.exec(
      existing.reason ?? '',
    );
    const attempts = lease ? Number(lease[3]) : 0;
    if (lease) {
      const retryAt =
        lease[1] === 'deferred'
          ? emailRetryAt(attempts, existing.updatedAt, existing.createdAt)
          : new Date(existing.updatedAt.getTime() + CLAIM_LEASE_MS);
      if (retryAt > now) return { kind: 'busy', retryAt };
    }
    const category = lease?.[4] ?? /^released:([a-z_]+)$/.exec(existing.reason ?? '')?.[1];
    const renewRecipient =
      lease &&
      (lease[2] === 'fallback' || !eligibleAgentIds || eligibleAgentIds.includes(existing.agentId));
    const claim: Claim = {
      ...(renewRecipient
        ? {
            agentId: existing.agentId,
            oxyUserId: existing.oxyUserId,
            wakeSubscriber: lease[2] === 'subscriber',
          }
        : recipient),
      id: existing.id,
      createdAt: existing.createdAt,
      leasedAt: now,
      attempts: attempts + 1,
      category,
      postedMessageId: existing.postedMessageId,
    };
    await tx
      .update(decisions)
      .set({
        agentId: claim.agentId,
        oxyUserId: claim.oxyUserId,
        verdict: 'pending',
        reason: leaseReason('leased', claim),
        updatedAt: now,
      })
      .where(eq(decisions.id, existing.id));
    return { kind: 'claimed', claim };
  });
}

function ownsClaim(claim: Claim) {
  return and(
    eq(emailOutreachDecisions.id, claim.id),
    eq(emailOutreachDecisions.verdict, 'pending'),
    eq(emailOutreachDecisions.updatedAt, claim.leasedAt),
    eq(emailOutreachDecisions.reason, leaseReason('leased', claim)),
  );
}

export async function settleEmailOutreach(
  db: Executor,
  claim: Claim,
  outcome: {
    verdict: Exclude<EmailOutreachVerdict, 'pending'>;
    reason?: string | null;
    postedMessageId?: string | null;
  },
): Promise<void> {
  await db
    .update(emailOutreachDecisions)
    .set({
      ...outcome,
      reason: outcome.reason ?? null,
      postedMessageId: outcome.postedMessageId ?? claim.postedMessageId,
      updatedAt: sql`date_trunc('milliseconds', now())`,
    })
    .where(ownsClaim(claim));
}

export async function deferEmailOutreach(
  db: Executor,
  claim: Claim,
  now = new Date(),
): Promise<Date> {
  await db
    .update(emailOutreachDecisions)
    .set({
      reason: leaseReason('deferred', claim),
      updatedAt: now,
    })
    .where(ownsClaim(claim));
  return emailRetryAt(claim.attempts, now, claim.createdAt);
}

/** The owner has a receipt for the unclassified email. The sweep probes hourly after that. */
export async function markEmailRecoverable(
  db: Executor,
  claim: Claim,
  postedMessageId: string,
  now: Date,
) {
  await db
    .update(emailOutreachDecisions)
    .set({
      verdict: 'failed',
      reason: RECOVERABLE_FAILURE,
      postedMessageId,
      updatedAt: now,
    })
    .where(ownsClaim(claim));
  return new Date(now.getTime() + EMAIL_RECOVERY_DELAY_MS);
}

/** Store a classified handoff under the agent lock, before inserting its inbox item. */
export async function queueEmailOutreach(db: Executor, claim: Claim, category: string) {
  const [agent] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(
      and(
        eq(agents.id, claim.agentId),
        eq(agents.ownerOxyAccountId, claim.oxyUserId),
        inboxWakeEnabled(),
      ),
    )
    .for('update');
  const [changed] = await db
    .update(emailOutreachDecisions)
    .set({
      reason: `${agent ? 'queued' : 'released'}:${category}`,
      updatedAt: new Date(),
    })
    .where(ownsClaim(claim))
    .returning({ id: emailOutreachDecisions.id });
  if (!changed) return 'lost' as const;
  return agent ? ('queued' as const) : ('released' as const);
}

/**
 * Release a classified email before the runner starts. This takes the same agent lock as runner
 * start, so cancellation and rerouting cannot race with a worker starting the previous batch.
 */
export async function releaseQueuedEmail(db: Executor, email: QueuedEmail, canRun: boolean) {
  return db.transaction(async (tx) => {
    await tx
      .select({ id: agents.id })
      .from(agents)
      .where(eq(agents.id, email.agentId))
      .for('update');
    const [eligible] = await tx
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          eq(agents.id, email.agentId),
          eq(agents.ownerOxyAccountId, email.oxyUserId),
          inboxWakeEnabled(),
        ),
      );
    const inboxKey = and(
      eq(agentInboxItems.agentId, email.agentId),
      eq(agentInboxItems.dedupeKey, emailInboxKey(email.id)),
    );
    const [item] = await tx
      .select({
        status: agentInboxItems.status,
        workId: agentWorkItems.id,
        workStatus: agentWorkItems.status,
      })
      .from(agentInboxItems)
      .leftJoin(
        agentWorkItems,
        sql`${agentWorkItems.id} = ${agentInboxItems.summary}->>'_wakeWorkId'`,
      )
      .where(inboxKey);
    if (
      canRun &&
      eligible &&
      item &&
      (item.status === 'pending' ||
        (item.status === 'delivered' && ['pending', 'running'].includes(item.workStatus ?? '')))
    )
      return false;
    const [released] = await tx
      .update(emailOutreachDecisions)
      .set({
        reason: `released:${email.category}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(emailOutreachDecisions.id, email.id),
          eq(emailOutreachDecisions.agentId, email.agentId),
          eq(emailOutreachDecisions.verdict, 'pending'),
          eq(emailOutreachDecisions.reason, `queued:${email.category}`),
          eq(emailOutreachDecisions.updatedAt, email.updatedAt),
        ),
      )
      .returning({ id: emailOutreachDecisions.id });
    if (!released) return false;
    if (item?.workId) {
      await tx
        .update(agentWorkItems)
        .set({ status: 'cancelled', failure: 'inbox_reassigned', updatedAt: new Date() })
        .where(
          and(
            eq(agentWorkItems.id, item.workId),
            inArray(agentWorkItems.status, ['pending', 'running']),
          ),
        );
      // The cancelled batch never started. Other event types keep their original place in
      // this inbox, while the email dispatcher independently reassigns its queued emails.
      await tx
        .update(agentInboxItems)
        .set({
          status: 'pending',
          deliveredAt: null,
          summary: sql`${agentInboxItems.summary} - '_wakeWorkId'`,
        })
        .where(
          and(
            eq(agentInboxItems.agentId, email.agentId),
            eq(agentInboxItems.status, 'delivered'),
            sql`${agentInboxItems.summary}->>'_wakeWorkId' = ${item.workId}`,
            sql`${agentInboxItems.dedupeKey} not like 'inbox-email:%'`,
          ),
        );
    }
    await tx.delete(agentInboxItems).where(inboxKey);
    return true;
  });
}

/** Called under the agent lock at runner start, before any work can act on its batch. */
export async function startInboxEmails(
  db: Executor,
  agentId: string,
  workId: string,
): Promise<boolean> {
  const [result] = await db.execute<{ allowed: boolean }>(sql`
    with batch as (
      select d.id, d.mailbox_account_id, d.oxy_user_id
      from email_outreach_decisions d
      join agent_inbox_items i on i.agent_id = d.agent_id and i.dedupe_key = 'inbox-email:' || d.id
      where d.agent_id = ${agentId} and d.verdict = 'pending' and d.reason like 'queued:%'
        and i.summary->>'_wakeWorkId' = ${workId} and i.status = 'delivered'
    ), permission as (
      select not exists (
        select 1 from batch b
        where not exists (
          select 1 from agent_subscriptions s where s.agent_id = ${agentId}
            and s.source_account_id = b.mailbox_account_id and s.owner_account_id = b.oxy_user_id
            and s.enabled and s.app_id in ('inbox', '*') and s.event_type in ('new_email', '*')
        )
      ) as allowed
    ), started as (
      update email_outreach_decisions d
      set verdict = 'important', reason = substring(d.reason from 8), updated_at = now()
      from batch b, permission p where d.id = b.id and p.allowed
      returning d.id
    )
    select allowed from permission`);
  return result?.allowed === true;
}

function emailDecisionKey(mailboxAccountId: string, messageId: string) {
  return and(
    eq(emailOutreachDecisions.mailboxAccountId, mailboxAccountId),
    eq(emailOutreachDecisions.messageId, messageId),
  );
}

export async function findEmailOutreach(db: Executor, mailboxAccountId: string, messageId: string) {
  const [row] = await db
    .select()
    .from(emailOutreachDecisions)
    .where(emailDecisionKey(mailboxAccountId, messageId))
    .limit(1);
  return row ?? null;
}
