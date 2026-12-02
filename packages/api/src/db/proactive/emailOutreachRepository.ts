/**
 * The two tables behind "tell me about important emails" (`db/schema/proactive.ts`).
 *
 * Owned by `lib/proactive/email-outreach.ts` and the settings route; nothing
 * else reads or writes them.
 */

import { and, eq, isNull, lte, or, sql } from 'drizzle-orm';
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

type Decision = typeof emailOutreachDecisions.$inferSelect;
type Claim = Pick<Decision, 'id' | 'attempts' | 'agentId' | 'oxyUserId' | 'wakeSubscriber'>;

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
  const availableAt = new Date(now.getTime() + CLAIM_LEASE_MS);
  const dec = emailOutreachDecisions;
  const [claim] = await db
    .insert(dec)
    .values({ ...input, verdict: 'pending', attempts: 1, availableAt })
    .onConflictDoUpdate({
      target: [dec.mailboxAccountId, dec.messageId],
      set: {
        attempts: sql`${dec.attempts} + 1`,
        availableAt,
        updatedAt: now,
        // Pending rows from the old pipeline have no assigned acting recipient.
        agentId: sql`case when ${dec.attempts} = 0 then ${input.agentId} else ${dec.agentId} end`,
        wakeSubscriber: sql`case when ${dec.attempts} = 0 then ${input.wakeSubscriber} else ${dec.wakeSubscriber} end`,
        oxyUserId: sql`case when ${dec.attempts} = 0 then ${input.oxyUserId} else ${dec.oxyUserId} end`,
      },
      setWhere: and(
        eq(dec.verdict, 'pending'),
        or(isNull(dec.availableAt), lte(dec.availableAt, now)),
      ),
    })
    .returning({
      id: dec.id,
      attempts: dec.attempts,
      agentId: dec.agentId,
      oxyUserId: dec.oxyUserId,
      wakeSubscriber: dec.wakeSubscriber,
    });
  if (claim) return { kind: 'claimed', claim };
  const existing = await findEmailOutreach(db, input.mailboxAccountId, input.messageId);
  if (existing && existing.verdict !== 'pending') return { kind: 'settled' };
  return { kind: 'busy', retryAt: existing?.availableAt ?? availableAt };
}

function ownsClaim(claim: Claim) {
  return and(
    eq(emailOutreachDecisions.id, claim.id),
    eq(emailOutreachDecisions.attempts, claim.attempts),
    eq(emailOutreachDecisions.verdict, 'pending'),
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
      availableAt: null,
      updatedAt: sql`date_trunc('milliseconds', now())`,
    })
    .where(ownsClaim(claim));
}

export async function deferEmailOutreach(
  db: Executor,
  claim: Claim,
  now = new Date(),
): Promise<Date> {
  const availableAt = new Date(now.getTime() + 120_000 * 2 ** (claim.attempts - 1));
  await db
    .update(emailOutreachDecisions)
    .set({ availableAt, updatedAt: now })
    .where(ownsClaim(claim));
  return availableAt;
}

export async function findEmailOutreach(db: Executor, mailboxAccountId: string, messageId: string) {
  const [row] = await db
    .select()
    .from(emailOutreachDecisions)
    .where(
      and(
        eq(emailOutreachDecisions.mailboxAccountId, mailboxAccountId),
        eq(emailOutreachDecisions.messageId, messageId),
      ),
    )
    .limit(1);
  return row ?? null;
}
