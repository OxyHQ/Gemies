# 44. Inbox events wake gemies

Status: Accepted

Date: 2026-12-02

## Context

The inbox in ADR 0026 only handed work to the runner on a periodic sweep, after
the full configured interval had elapsed. The email webhook's separate alert
could speak before a subscribed gemie had a chance to act. A process could
also die after claiming the alert or abandon it after one provider error.

## Decision

- `wakeAgent` durably inserts a deduplicated inbox item and submits a BullMQ
  wake. A ten-second window collects bursts, and the per-gemie key retains a
  successor when items arrive during an active wake. If the gemie is still
  working, the job waits for the current session to finish. The minute sweep
  restores missing jobs.
- Wake admission locks the gemie in Postgres. `schedule_interval` specifies a
  rolling budget of `floor(60 / interval)` batches per hour or one batch per
  configured window above 60 minutes. New gemies start at four batches per hour.
  The existing pause settings and Oxy identity requirement still apply.
  Inbox acknowledgement, wake time and the work item commit together.
- The durable Oxy event dispatcher owns the email decision. It assigns one
  subscribed gemie on either mailbox, using the oldest matching subscription.
  A short utility classification gates the wake. Important email starts the
  gemie's normal autonomous runner with the message and mailbox reference.
  The gemie can read and act within its remit. Alia's budgeted alert covers
  mail without a subscriber.
- Email decisions are leased by mailbox and message. A re-delivered event
  recovers an expired lease or a deferred attempt with bounded exponential
  backoff. Pending decisions keep the lease state in the existing reason and
  update timestamp. The stable delivery key covers both an inbox handoff and a fallback
  alert append. Explicit automations still dispatch independently.

## Consequences

The runner uses its existing tool authority, credit reservation and outreach
budget. While a gemie's wake budget is exhausted, its pending inbox items wait
for capacity to return. Three-day inbox retention still applies.

## Alternatives considered

A shorter heartbeat leaves wake latency tied to the sweep and conflates
coalescing with cost control. Immediate delivery without a durable inbox
would lose pending work when Redis or a process fails.

## Enforcement

`agentWork.pgdb.test.ts` covers the rolling budget and concurrent admission.
`work.pgdb.test.ts` exercises immediate session creation and the next wake after
the active session ends. `email-outreach.pgdb.test.ts` exercises abandoned
leases, classifier retries and replay of a partially completed wake handoff.
