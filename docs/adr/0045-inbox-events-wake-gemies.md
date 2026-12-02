# 45. Inbox events wake gemies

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
- Wake admission locks the gemie in Postgres and counts its accepted inbox
  batches in a rolling hour. Existing and new gemies default to four wakes.
  A gemie can override that limit in its settings. The legacy
  `schedule_interval` value only records whether attention is enabled.
  At capacity, the job is delayed to the first free slot. The inbox shows
  that time and the worker logs that the budget delayed the wake.
- The durable Oxy event dispatcher assigns one email to the oldest matching
  subscriber eligible for inbox work. Routing and wake admission share the
  eligibility check. Alia's budgeted alert covers important mail when there
  is no eligible subscriber. Important email starts the gemie's autonomous
  runner with the message and mailbox reference.
- An email stays assigned until the runner starts, under the same gemie
  lock that protects rerouting. If the assigned gemie can no longer run
  before that point, the sweep cancels its handoff and releases the classified
  email to another eligible subscriber or to Alia. The mailbox and message
  still share one durable decision and delivery key.
- Classification failures retry from two minutes with a one-hour cap on
  each delay. After 24 hours, a continuing failure creates one durable
  notice to the owner and records a recoverable failure. The event stays
  eligible for hourly probes. Recovery picks up the original email and
  reuses its receipt, so Alia does not post a second alert for it.
  Explicit automations still dispatch independently.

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
leases, a day-long outage and recovery, eligibility before routing, and reassignment before the runner starts.
