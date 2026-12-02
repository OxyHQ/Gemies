/**
 * The two tables behind "tell me about important emails" (`db/schema/proactive.ts`).
 *
 * Owned by `lib/proactive/email-outreach.ts` and the settings route; nothing
 * else reads or writes them.
 */

import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { ALIA_GEMIE_ID } from '../../domain/alia-gemie.js';
import type { Executor } from '../index.js';
import {
  emailAlertPreferences,
  emailOutreachDecisions,
  type EmailOutreachVerdict,
} from '../schema/proactive.js';

/** No row is ON, for Alia and for an agent's own mailbox alike. */
export const EMAIL_ALERTS_DEFAULT = true;

/**
 * ROLLOUT WINDOW ONLY (ADR 0034): until migration 0136 (post, same release) rewrites them, a switch
 * set before the cut names Alia as `NULL`. Her gemie's own row wins over such a one. After 0136 no
 * `NULL` exists (0139 makes the column NOT NULL) and this reads only her id.
 */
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
    // `nulls first`, so Alia's own row, read after, wins over a pre-cut NULL (see `gemieIs`).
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
export const MAX_EMAIL_OUTREACH_ATTEMPTS = 5;

interface Claim {
  id: string;
  attempts: number;
  agentId: string;
  oxyUserId: string;
  wakeSubscriber: boolean;
  leasedAt: Date;
}

// Pending rows use reason for the phase, recipient choice and per-email attempt. Their updatedAt
// is the start of the lease or backoff. Terminal rows keep the final category or refusal as before.
function leaseReason(phase: 'leased' | 'deferred', wakeSubscriber: boolean, attempts: number) {
  return `${phase}:${wakeSubscriber ? 'subscriber' : 'fallback'}:${attempts}`;
}

function retryDelay(attempts: number) {
  return 120_000 * 2 ** (attempts - 1);
}

/** Claim an email or reclaim an abandoned attempt. The original recipient survives retries. */
export async function claimEmailOutreach(
  db: Executor,
  input: {
    mailboxAccountId: string;
    messageId: string;
    oxyUserId: string;
    agentId: string;
    wakeSubscriber: boolean;
  },
  now = new Date(),
): Promise<
  { kind: 'claimed'; claim: Claim } | { kind: 'busy'; retryAt: Date } | { kind: 'settled' }
> {
  const { mailboxAccountId, messageId, ...recipient } = input;
  const { wakeSubscriber, ...actor } = recipient;
  const decisions = emailOutreachDecisions;
  return db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(decisions)
      .values({
        mailboxAccountId,
        messageId,
        ...actor,
        verdict: 'pending',
        reason: leaseReason('leased', wakeSubscriber, 1),
        updatedAt: now,
      })
      .onConflictDoNothing({ target: [decisions.mailboxAccountId, decisions.messageId] })
      .returning({ id: decisions.id });
    if (inserted)
      return {
        kind: 'claimed',
        claim: { id: inserted.id, ...recipient, attempts: 1, leasedAt: now },
      };

    const [existing] = await tx
      .select()
      .from(decisions)
      .where(emailDecisionKey(mailboxAccountId, messageId))
      .for('update');
    if (!existing) return { kind: 'busy', retryAt: new Date(now.getTime() + CLAIM_LEASE_MS) };
    if (existing.verdict !== 'pending') return { kind: 'settled' };

    // Pending claims from before leased delivery have no marker and can be claimed immediately.
    const lease = /^(leased|deferred):(subscriber|fallback):([1-9]\d*)$/.exec(
      existing.reason ?? '',
    );
    const attempts = lease ? Math.min(Number(lease[3]), MAX_EMAIL_OUTREACH_ATTEMPTS + 1) : 0;
    if (lease) {
      const delay = lease[1] === 'deferred' ? retryDelay(attempts) : CLAIM_LEASE_MS;
      const retryAt = new Date(existing.updatedAt.getTime() + delay);
      if (retryAt > now) return { kind: 'busy', retryAt };
    }
    const claim = {
      id: existing.id,
      leasedAt: now,
      attempts: Math.min(attempts + 1, MAX_EMAIL_OUTREACH_ATTEMPTS + 1),
      agentId: lease ? existing.agentId : actor.agentId,
      oxyUserId: lease ? existing.oxyUserId : actor.oxyUserId,
      wakeSubscriber: lease ? lease[2] === 'subscriber' : wakeSubscriber,
    };
    await tx
      .update(decisions)
      .set({
        agentId: claim.agentId,
        oxyUserId: claim.oxyUserId,
        reason: leaseReason('leased', claim.wakeSubscriber, claim.attempts),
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
    eq(emailOutreachDecisions.reason, leaseReason('leased', claim.wakeSubscriber, claim.attempts)),
  );
}

/** Only the current attempt may settle an email. */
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
      verdict: outcome.verdict,
      reason: outcome.reason ?? null,
      postedMessageId: outcome.postedMessageId ?? null,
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
      reason: leaseReason('deferred', claim.wakeSubscriber, claim.attempts),
      updatedAt: now,
    })
    .where(ownsClaim(claim));
  return new Date(now.getTime() + retryDelay(claim.attempts));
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
