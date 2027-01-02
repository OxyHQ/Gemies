/**
 * Expiry Sweep Registry — this service's retention rules.
 *
 * Postgres has no TTL index. A table with a retention rule and no entry here
 * grows FOREVER — no error, no failing test, no symptom of
 * any kind until disk — and it is invisible in review, because the thing doing
 * the work was never in this codebase to be seen going missing.
 *
 * `db/__tests__/ttlRegistryCoverage.test.ts` is what stops that: it holds the
 * closed record of declared TTL rules and fails when one has no entry here, or
 * an entry measures the wrong column or retention.
 *
 * The active registry covers API usage, notifications, moderation, OAuth state
 * and OAuth sessions. Retention rules whose tables have since been
 * dropped (hosted-provider telemetry, auth health counters, routing logs,
 * legacy trigger runs) have no entry because there is nothing left to sweep.
 *
 * ## The one that cannot be copied, and what to do about it
 *
 * `Notification` is `{createdAt: 1}, expireAfterSeconds: 90d,
 * partialFilterExpression: {status: 'dismissed'}` — a CONDITIONAL delete.
 * `ExpirySweepTarget` is `{table, column, retentionSeconds}` and has no filter,
 * so the condition cannot be handed to it, and the only entry the type permits
 * would delete every notification older than 90 days INCLUDING undismissed ones.
 *
 * The answer is not a predicate field on the shared type. It is to make the
 * CONDITION a COLUMN: a `dismissed_at` written only on dismissal, swept at 90
 * days from IT, with a CHECK binding it to `status = 'dismissed'` so the sweep
 * cannot drift from the condition it replaced. A row never dismissed has NULL
 * and is never swept. Measuring from `createdAt` instead would make a
 * notification dismissed on day 89 vanish the next day while one dismissed on
 * day 1 survived another 89.
 *
 * Mercaria's `packages/backend/src/db/expiryTargets.ts` is the reference.
 *
 * ## Every entry is checked for INTENT, not just replicated
 *
 * A sweep DELETES, unconditionally, once the deadline passes. The per-entry
 * comments below say why that is safe for each table.
 */

import type { ExpirySweepTarget } from '@oxy.so/db/expiry';
import { agentMemories } from './schema/agent-memories';
import { moderationEvents, moderationOutboxes } from './schema/moderation';
import { conversationShares, conversations, messages } from './schema/chat';
import { audioJobs, notifications } from './schema/notifications';
import { MCP_OAUTH_STATE_TTL_SECONDS, mcpOauthStates } from './schema/integrations';
import { emailOutreachDecisions } from './schema/proactive';
import { apiKeyUsage } from './schema/telemetry';
import { oxyFileEvents } from './schema/oxy-files';
import { chatTurnControls } from './schema/chat-turn-controls';
import {
  externalAgentPairings,
  externalAgentToolCalls,
  externalEgressEvents,
} from './schema/external-agents';
import { mobileDeviceActions } from './schema/mobile-devices';
import { externalApprovalGrants, externalApprovalRequests } from './schema/external-approvals';
import { externalTurnCheckpoints } from './schema/external-checkpoints';
import { chatHostResults } from './schema/chat-host-results';
import { accountEvents } from './schema/realtime';
import { commandReceipts } from './schema/command-receipts';
import { usageLimitWaits } from './schema/usage-limit-waits';
import { effectOutbox } from './schema/effect-outbox';
import { ACCOUNT_EVENT_RETENTION_SECONDS } from '../domain/account-events.js';
import { AGENT_MEMORY_SHORT_TERM_RETENTION_SECONDS } from '../domain/agent-memory.js';
import { EXTERNAL_CHECKPOINT_RETENTION_SECONDS } from '../domain/external-agent.js';

const DAY = 24 * 60 * 60;

export const EXPIRY_TARGETS: readonly ExpirySweepTarget[] = [
  {
    table: messages,
    /**
     * The condition as a column, like `notifications.dismissed_at`: `purge_at` IS the deadline (24 hours
     * after it was written) and a CHECK lets only a support visitor's row have one. Before the
     * conversations, so that a thread never goes while an older message of it stays.
     */
    column: messages.purgeAt,
    retentionSeconds: 0,
    reason:
      "What a support visitor and the gemie said (ADR 0054), 24 hours on: their session is long over and nobody can read it. An account's messages have no date and are never swept. A handoff copied what the team needs into its ticket.",
  },
  {
    table: conversations,
    /** As above, 24 hours after the last thing said in it. */
    column: conversations.purgeAt,
    retentionSeconds: 0,
    reason:
      "A support visitor's conversation (ADR 0054), 24 hours after its last message. An account's conversations have no date and are never swept.",
  },
  {
    table: agentMemories,
    /**
     * Generated from `valid_until` for `short_term` records only, so no other memory is ever
     * swept. Recall hides an expired record at once; this removes it later.
     */
    column: agentMemories.purgeAt,
    retentionSeconds: AGENT_MEMORY_SHORT_TERM_RETENTION_SECONDS,
    reason:
      'Short-term memories (docs/memory-system.md): the person can still see and renew an expired one for a month.',
  },
  {
    table: usageLimitWaits,
    /** `expires_at` is a day past the limit's reset, so retention is ZERO. */
    column: usageLimitWaits.expiresAt,
    retentionSeconds: 0,
    reason:
      'Turns waiting out a usage limit (ADR 0051): a day after the reset the wait is neither shown nor resumed; the conversation keeps what was said.',
  },
  {
    table: commandReceipts,
    /** `expires_at` IS the deadline (24 hours from the command), so retention is ZERO. */
    column: commandReceipts.expiresAt,
    retentionSeconds: 0,
    reason:
      'Idempotent command receipts (ADR 0049): a retry only needs its receipt for as long as a client can still retry; the state the command changed lives in its own tables.',
  },
  {
    table: effectOutbox,
    /**
     * `expires_at` is moved by the row's own state: a finished effect keeps one day, an unfinished one
     * thirty, a dead letter ninety. An UNFINISHED row can therefore be swept, and that is deliberate:
     * thirty days of failed attempts is not going to succeed on the thirty-first.
     */
    column: effectOutbox.expiresAt,
    retentionSeconds: 0,
    reason:
      'Transactional effect outbox (ADR 0049): finished rows are a log, and stuck or dead-lettered ones are kept long enough to be read.',
  },
  {
    table: accountEvents,
    /**
     * From creation. An event only lets a reconnecting client catch up; one older than the window is
     * answered with a reload (`reset`), so deleting it loses nothing the state tables do not hold.
     */
    column: accountEvents.createdAt,
    retentionSeconds: ACCOUNT_EVENT_RETENTION_SECONDS,
    reason: 'Realtime catch-up log (docs/realtime.mdx); the change itself lives in its own table.',
  },
  {
    table: externalAgentPairings,
    column: externalAgentPairings.expiresAt,
    retentionSeconds: 0,
    reason:
      '10-minute single-use pairing codes (hash only); a redeemed or unused code has no value after its deadline.',
  },
  {
    table: externalAgentToolCalls,
    column: externalAgentToolCalls.createdAt,
    retentionSeconds: 90 * DAY,
    reason:
      "An external agent's tool calls (name, risk, outcome, duration; no arguments or results): the audit of its MCP lane for a quarter.",
  },
  {
    table: externalEgressEvents,
    column: externalEgressEvents.createdAt,
    retentionSeconds: 90 * DAY,
    reason:
      "Routing through a person's computer (on, off, bytes and connections per session; no destinations): its audit for a quarter.",
  },
  {
    table: externalApprovalRequests,
    column: externalApprovalRequests.createdAt,
    retentionSeconds: 30 * DAY,
    reason:
      "A CLI's permission questions (tool, command or path, the person's answer and words): kept a month for the conversation's record, then gone.",
  },
  {
    table: externalApprovalGrants,
    column: externalApprovalGrants.expiresAt,
    retentionSeconds: 0,
    reason:
      'Session allowances past their own deadline; one that is read already refuses an expired row, this removes it.',
  },
  {
    table: externalTurnCheckpoints,
    column: externalTurnCheckpoints.createdAt,
    retentionSeconds: EXTERNAL_CHECKPOINT_RETENTION_SECONDS,
    reason:
      "What an external agent's turns changed (ADR 0052): a diff and a revert point for a month, as long as the daemon keeps the refs; the conversation keeps its own copy of the diff.",
  },
  {
    table: chatTurnControls,
    column: chatTurnControls.expiresAt,
    retentionSeconds: 0,
    reason:
      '24-hour turn admission and early-Stop tombstones; no financial or conversation history.',
  },
  {
    table: mobileDeviceActions,
    column: mobileDeviceActions.expiresAt,
    retentionSeconds: 0,
    reason:
      'Expired requests to a mobile device. Results are removed as soon as the turn receives them.',
  },
  {
    table: chatHostResults,
    column: chatHostResults.expiresAt,
    retentionSeconds: 0,
    reason:
      'Unconsumed host answers and interrupted room tool results; completed turns remove their results.',
  },
  {
    table: apiKeyUsage,
    /**
     * `timestamp`, NOT a `created_at` — this table has none, so the event time is
     * the only clock it carries.
     */
    column: apiKeyUsage.timestamp,
    retentionSeconds: 90 * DAY,
    reason:
      'Developer API request records. The longest retention here on purpose: the billing and rate-limit reads work in monthly windows, so a shorter sweep would delete the period being measured.',
  },
  {
    table: notifications,
    /**
     * **The conditional TTL, made expressible.** The rule is
     * `{createdAt: 1}, 90d, partialFilterExpression: {status: 'dismissed'}` —
     * `ExpirySweepTarget` has no predicate, so the entry its type permits would
     * have deleted every notification older than 90 days, dismissed or not.
     *
     * The condition became a COLUMN instead: `dismissed_at`, written only on
     * dismissal, bound to `status` by a CHECK so the two cannot drift. A row
     * never dismissed has NULL and is never swept.
     *
     * Measuring from `created_at` instead would make a notification dismissed on
     * day 89 vanish the next day while one dismissed on day 1 survived another
     * 89.
     */
    column: notifications.dismissedAt,
    retentionSeconds: 90 * DAY,
    reason: 'Dismissed notifications, 90 days from the DISMISSAL rather than from creation.',
  },
  {
    table: audioJobs,
    /** From creation. A job is ephemeral and whatever consumed it kept the URL. */
    column: audioJobs.createdAt,
    retentionSeconds: DAY,
    reason:
      'Audio generation jobs are ephemeral; the shortest retention in the schema, and intended.',
  },
  {
    table: moderationOutboxes,
    /**
     * `expires_at` IS the deadline, so retention is ZERO — the `cache_entries`
     * shape. **This table can hold UNPROCESSED WORK**: `expires_at` is set at
     * insert and never advanced, so a row that never reaches a terminal state
     * leaves after its deadline whether or not it was ever delivered. That is
     * the source's behaviour and this entry reproduces it; without the entry the
     * table simply grows and the documented behaviour silently stops happening.
     */
    column: moderationOutboxes.expiresAt,
    retentionSeconds: 0,
    reason: 'Delivery jobs past their own deadline; a job stuck that long is not going to succeed.',
  },
  {
    table: moderationEvents,
    /** `expires_at` IS the deadline, so retention is ZERO. */
    column: moderationEvents.expiresAt,
    retentionSeconds: 0,
    reason:
      'Inbound dedupe claims; the claim must outlive every redelivery of its event and nothing after.',
  },
  {
    table: oxyFileEvents,
    /**
     * From receipt. A file event's id is remembered only so a redelivery is not
     * handled twice; Oxy dead-letters a delivery after 16 attempts over about
     * four days, so a month outlives every redelivery with room to spare.
     */
    column: oxyFileEvents.createdAt,
    retentionSeconds: 30 * DAY,
    reason: 'Handled Oxy file events, kept only to dedupe at-least-once redeliveries.',
  },
  {
    table: mcpOauthStates,
    /**
     * From CREATION, not from a deadline — this table has no deadline column.
     * The row is consumed by an atomic delete when the callback lands, so the
     * sweep only ever reaps ABANDONED flows.
     */
    column: mcpOauthStates.createdAt,
    retentionSeconds: MCP_OAUTH_STATE_TTL_SECONDS,
    reason: 'Abandoned MCP OAuth handshakes; a completed one deletes its own row.',
  },
  {
    table: conversationShares,
    /**
     * `expires_at` IS the deadline, so retention is ZERO. The public read
     * already refuses an expired link; this only removes the row that would
     * otherwise outlive it forever.
     */
    column: conversationShares.expiresAt,
    retentionSeconds: 0,
    reason: 'Conversation share links past their own deadline (at most 168 hours after sharing).',
  },
  {
    table: emailOutreachDecisions,
    /**
     * From the latest decision update. A recoverable email keeps renewing this clock while
     * the sweep still owns it. A settled receipt survives the whole redelivery window.
     */
    column: emailOutreachDecisions.updatedAt,
    retentionSeconds: 90 * DAY,
    reason:
      'Idempotency keys for email outreach (one per considered email); they hold a verdict, never the email.',
  },
];
