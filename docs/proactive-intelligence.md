# Background work and proactive outreach

Last updated: 2026-10-06

Alia proactive intelligence has one normalized control plane (`/automations`) and
one elected scheduler (`trigger-engine.ts`). A task always owns its human objective,
schedule and a responsible actor: Alia's gemie by default (`actorSelection: { mode: 'fixed',
agentId: ALIA_GEMIE_ID }`, what an omitted `actorSelection` means), or one of the person's agents.
A gemie whose `task_authority` is `standing` (Alia) runs its tasks herself on `alia-tasks`; any
other runs them as agent sessions (ADR 0034 §2). Nobody has
to pick an agent; agents are optional. Connected work additionally owns exact Oxy
actions, data flow and limits; reminders, research and assistant responses
deliberately carry no fabricated app resource or tool.

The actor model behind this page is [Actors: Alia and agents](./actors.mdx); the
control-plane endpoints are in [API reference](./api-reference.md).

## Who runs a task

| `actorSelection` (`automation_definitions.actor_mode`) | Who is responsible | How it runs |
|---|---|---|
| omitted, or `{ mode: 'fixed', agentId: ALIA_GEMIE_ID }` | Alia's gemie (`task_authority = 'standing'`) | One unattended Alia turn on the `alia-tasks` queue (below), on her standing lane. The run records her gemie (`selected_agent_id`) on the standing lane (`selected_actor_type = 'alia'`, the lane's stored name). |
| `{ mode: 'fixed', agentId }` | that agent | The agent receives the prompt in a durable session; connected actions go through the coordinator. |
| `{ mode: 'automatic', eligibleAgentIds }` | the first eligible agent per action | The coordinator assigns each ordered action to an agent whose live capability map covers it. A standing-authority gemie is never a candidate (`standing_gemie_requires_fixed_selection`). |

The retired `{ mode: 'alia' }` is refused; migration 0135 made every such task `fixed` on Alia's gemie.

Which agent may be named is one rule shared by creation and dispatch
(`mayRunForAutomationOwner`, `lib/automation-actors.ts`): the owner's own agent, or a
public, active marketplace agent — never by `author`, and never an agent Oxy confines to
an app (ADR 0021): an unattended run has no app to be in.
Schemas: `lib/structured-automation-creation.ts`.

## Alia's standing lane

Alia acts for the owner in their Oxy apps the way an assistant reads its owner's
mail: nothing provisioned when the task is saved and nothing to renew. Gemies'
declared first-party authority (Oxy ADR 0066,
[requester authority](./requester-authority.md)) covers it. When a run starts its
scope is built:

- every READ tool of every Oxy app at the owner's account root, repeatable — so
  "summarise my email every morning" works unattended;
- each declared connected action exactly, with its run step and limits, once
  per run.

Each call in the run gets its own two-minute execution authorization for that
exact resource and tool (`createFirstPartyExecutionAuthorization`, kind
`direct_request` with the run id, the step and the declared limits); Oxy checks
the accounts and the declaration live. A watch gets no app reads. New apps are
covered from the next run. Stopping or deleting the task is the off switch.

## Watches

`inputs.watch = { url | query, condition: 'change' | 'contains', value? }` on
an Alia schedule task makes each tick cheap (`lib/alia-watch.ts`): a Clarity
page read or search, normalised and hashed, compared with
`automation_watch_states`. Only when the condition is crossed (a new result
URL, a changed page hash, or `value` newly present) is an Alia run queued, with
the change in `trigger.watch`; it decides whether to tell the person and
replies `NOTHING_TO_REPORT` otherwise. Ticks are free; only the run holds and
spends credits. The run's trigger id `watch:<id>:<hash>` makes it and its
message idempotent. A failing source backs off `min(60, 2^n)` minutes and after
5 failures in a row the task is disabled with one notification.

## Acting on new email

Inbox delivers `new_email` on the signed Oxy event lane (`POST /webhooks/oxy`).
The dispatcher runs the durable email step alongside any explicit automations.
An eligible subscription on either the owner's Inbox or the gemie's own
mailbox assigns the email to one gemie. The oldest eligible subscription wins.
If that gemie becomes unavailable before its run starts, the sweep releases
the email to the next eligible subscriber or to Alia. The gemie can read the message through Inbox and take the
action its remit calls for, then report a useful result through
`sendMessageToUser`. Alia sends a fallback alert for an unclaimed email,
subject to the mailbox's alert preference and her existing outreach budget.

A leased decision in `email_outreach_decisions` deduplicates by mailbox account
and message id. Junk is skipped. The utility tier
classifies sender and subject using a closed schema before a full run can be
enqueued. Sender-controlled fields are fenced as untrusted data. The event
projection retains no body snippet. Only important mail reaches the wake
queue or Alia's fallback alert.

The event stays retryable until its email step settles. Expired leases can be
reclaimed. Classifier retries back off exponentially from two minutes to an
hour. If the failure continues after 24 hours, Alia posts one notice and the
event remains recoverable through hourly probes. The inbox insert and Alia's
conversation append use the same per-email delivery key across retries.

## Following up on a memory

A gemie's memory record may carry `follow_up_at`. When it is due, the gemie offers help with it
as a budgeted `check_in`; never for sensitive or inferred records. See
[memory](./memory-system.md#follow-ups).

## Nothing accepted is lost

The platforms that tell Alia about something do not tell her twice, so what is accepted is stored first
and finished from the store:

- **Oxy events** (`POST /webhooks/oxy`) are stored in `automation_events` before the 202 and
  dispatched in the background. `reapStalledAutomationEvents` (`lib/automation-event-dispatch.ts`, in
  the run reaper's minute sweep) re-dispatches any event still `received` or `matched` after two
  minutes, up to a day old. Dispatching is idempotent by event id.
- **Telegram updates** are stored in the integrations process's `telegram_updates` before Telegram is
  acknowledged (its own update id is the dedup), and swept at startup and every minute until handled
  (ADR 0037).
- **Other messaging-platform messages** (Slack, Discord, ...) are stored in `channel_inbound` before the
  platform is acked, claimed by whichever instance answers, and swept by `reapStalledChannelInbound`
  (`lib/channels/inbound-sweep.ts`) if it died: one retry at most, because a second reply is worse
  than a quiet failure. The dedup is the table's unique key with the same 60-second window, so it holds
  across instances and restarts; the person's text is cleared when the row settles. A storage failure
  answers 500 so the platform retries.
- **A retried run does not repeat an undoable effect**: inside a run, `sendTelegramMessage` claims
  (run, person, message) in Redis before sending and releases the claim if the send fails.
- **Nobody needs to be present to write on Telegram.** A task, a watch or a notification writes to
  the person through the Telegram they linked to the gemie (`sendTelegramMessage`), and from their
  Telegram Business account to a contact (`sendAccountMessage`, where Telegram allows it). The link
  never expires on Gemies' side (ADR 0037).
- **A channel's authority never lapses.** A channel holds no Oxy task: Gemies acts for its person
  on its declared authority, today and next year; disconnecting or unlinking it is what stops it.
- Redis is required in production: the API refuses to boot without `REDIS_URL`
  (`lib/boot-guards.ts`), because without it every queue runs jobs inline and a restart loses them.

## Seeing that it flows

The leader publishes CloudWatch metrics in the `Gemies/Api` namespace (EMF through
`@oxy.so/telemetry/metrics`, one stdout line a minute, no scraper; `lib/observability/operational-metrics.ts`),
read from the stores: `AutomationEventsStalled` and `ChannelInboundStalled` (anything above zero for more
than a minute means a sweep is not taking them), `ChannelInboundFailed`, `AgentInboxPending` and
`QueueJobs{Queue,State}` for the agent-session and Alia-task queues. They are gauges, so read them with
Maximum or Average, not Sum. A queue that cannot be counted is left out so the rest still publishes. Off
ECS nothing is published.

## An agent that notices things

Events an agent asked to hear about land in its **inbox** (`agent_inbox_items`).
The first event enqueues a wake with a ten-second window to collect a batch.
[ADR 0045](./adr/0045-inbox-events-wake-gemies.md) records how wake admission works.

- **Subscriptions** (`agent_subscriptions`, `/agents/:id/subscriptions`) match
  `(account, app, type)` with `*` wildcards and at most 25 per agent. Sources
  are the owner's account or the agent's own mailbox. The dispatcher routes
  events independently of explicit automations.
- **Wake budget** defaults to four wakes per rolling hour and is configurable
  per gemie. The legacy `schedule_interval` only controls whether attention
  is enabled. At capacity, the queue keeps the pending batch until the next
  slot and the inbox shows when it can run. The minute sweep restores lost
  wake jobs.
- **Durable work** commits inbox acknowledgement, the last wake time and
  `agent_work_items` together. At most 20 events enter a batch. Admission
  reserves credits and creates one session in a second transaction. Queue
  redelivery uses the same session and credit reservation.
- **Authority** comes from Gemies' first-party authority for the owner and
  the gemie's live tool grants and resource checks. Events supply context
  for the run.

- **Follow-ups**: exact dates and the originating session preserve provenance,
  context and cumulative budgets. One chain has at most 50 steps and 100,000
  tokens, with existing execution limits. There is no new daily inference cap.
- **Replies requested in chat**: `scheduleFollowUp` is available in the direct
  agent turn, independently of proactive outreach. Relative delays use the
  server clock; absolute times require an explicit timezone. The live requester
  establishes a durable goal task only when scheduling. Binding that task and
  saving the dated continuation commit together. The speaking agent and original
  conversation are preserved; this is never a manual or annual cron task.
- **Requested delivery**: a requested continuation's final reply is posted in
  its originating conversation as a result, outside unsolicited check-in limits.
  `delivery_mode` and `delivered_at` form a durable delivery outbox: a failed
  message write retries without rerunning inference, and a stable message receipt
  deduplicates concurrent delivery or a lost acknowledgement. Deleted conversations
  are not recreated or replaced with another thread. Autonomous initiative remains
  quiet unless the agent explicitly reports something useful.
- **What a requested run delivers**: its answer, never its status. A run that
  reaches its token budget, its steps, its time or repeated tool errors writes
  its answer from what it found (one tools-disabled call, the chat's synthesis
  request); the loop takes a step only while the budget holds two more calls
  (that step and the answer), and the answer's output is capped to what the
  budget has left after its estimated input; one that cannot fit is not made. A run with no words at all is `failed` and delivers a typed failure
  (`{ type: 'failure', code: 'task_unfinished' }`), which the app draws in the
  reader's language (`@gemies/sdk` 6.5.0) and which is relayed to no channel; the
  notification names what was asked. `runResultMessage` in
  `lib/agent/agent-outreach.ts` decides it for every result. The run starts with
  the tools its conversation already used (`priorToolCalls`), and observes each
  tool result whole, as the tool pipeline bounded it (JSON, its lists cut to
  their head when too large), not its first 2,000 characters: a follow-up asked
  to summarise email once spent its 100,000 tokens listing the inbox again
  because the emails it observed were an escaped preview (2026-11-14). Migration
  0175 turned the run status lines already delivered as messages into the typed
  failure.
- **Communication**: useful results and blockers go through `sendMessageToUser`;
  autonomous completions stay quiet otherwise. Check-in limits do not stop work.
  Subscribed agent emails use the same batch instead of a second classifier.
- **Pausing and recovery**: cancel work locally and persist Oxy revocation before
  calling Oxy. Revocation survives process failure and agent deletion. Event and
  work admission retries back off and exhaust after 12 attempts. Inbox items
  older than three days are dismissed. See [ADR 0033](./adr/0033-durable-autonomous-work.md).

## Abandoned Alia runs

An Alia run stores its credit hold on `automation_runs.credit_reservation` and
takes a 15-minute lease when its worker starts (the turn itself aborts at 10).
`lib/alia-task-reaper.ts`, in the agent run reaper's minute sweep, fails a run
whose lease lapsed or that stayed `planned` for 30 minutes, refunds it and tells
the person. Every settlement is a conditional transition of an open run, so the
reaper and a slow worker never both refund or charge.

## How a run executes

1. A trigger fires: a schedule tick, a matched Oxy event, or `POST
   /automations/:id/run` for a manual task.
2. For assistant-only work Alia is responsible for, the run is claimed with
   `selected_actor_type = 'alia'` and queued on `alia-tasks` (`lib/alia-task-queue.ts`).
   `lib/alia-task-run.ts` takes one unattended Alia turn for the owner (default
   model, no agent, web search on), settles the credit hold against the tokens
   spent and posts the answer into the task's own Alia conversation
   (`automation_definitions.conversation_id`, claimed on first delivery) with a
   notification that opens it. A failed last attempt refunds and says so there.
   For assistant-only work an agent is responsible for, that owned agent receives
   the prompt directly.
   For connected work, the coordinator assigns each ordered action to the first eligible agent
   whose live capability map covers it. The first stage must also cover every
   declared source resource.
3. Consecutive actions for the same agent form one stage. Each stage has its
   own session; one run may therefore identify several real Oxy bot accounts.
4. Observation mode records the complete actor/action graph without making a
   session or an external effect.
5. Execution mode loads only that stage's opaque Oxy authorization ids and asks
   Oxy for fresh capability tickets bound to the shared run and exact steps.
6. Stages run sequentially, with one durable session per `(run, stage)`. Each
   declared Oxy action can begin once in that session, and app idempotency keys
   protect effect retries. A prior result reaches the next agent only when the
   definition explicitly names a source and destination for that handoff.
7. The run finishes only after every declared action step succeeds, then sends
   the configured result notification.

An agent's own unattended run (a goal, `continueInBackground`, a follow-up) is a
durable session with a lease and the run reaper (`lib/agent/run-reaper.ts`); its
Oxy calls use Oxy's agent-run authorizations ([agents](./agents.md#oxy-apps-for-the-person-and-as-itself)).

## Triggers

`automationTriggerSchema` (`lib/structured-automation-creation.ts`) has three kinds:

- `schedule` — a five-field `cron` and an IANA `timezone`. `lib/trigger-engine.ts`
  is the one elected scheduler (leader election, a 30-second reconcile, and a
  catch-up for an occurrence missed during a deploy or an outage: the latest one
  inside a window of a quarter of the schedule's own gap, between 30 minutes and
  6 hours — `catchUpWindowMs` — and never more than one run per schedule). A
  recurring schedule may not fire more often than every five minutes
  (`automationScheduleTooFrequent`: the closest pair of the next twelve
  occurrences is compared, so `0,2 * * * *` is refused too); a one-off is exempt.
- `event` — an Oxy app event (`appId`, `eventType`, optional resource), matched by
  `POST /webhooks/oxy` (below).
- `manual` — only `POST /automations/:id/run`.

Runs persist in `automation_runs` and ordered `automation_steps`. Each Oxy step
carries its stable action id, fresh run/step correlation and policy decision.
Agent sessions carry an explicit `(automationRunId, stage)` binding; a unique
database index prevents duplicate sessions for one stage. Alia stores no user
bearer or app credential. The legacy `/triggers` model, its tables and its
`TriggerExecution` records are gone (migrations 0069 and 0070).

A task's `maximumAutonomy` bounds its connected actions: manual execution requires
`execute_on_request` or `autonomous`; background event and schedule execution
requires `autonomous`; `draft` and `read_only` definitions produce no effects.

## Governance

The risk classes (`R0`–`R3`) are documented once, in
[Agents → Governance](./agents.md#governance). Runs execute directly by default
(ADR 0020 §3). For a gemie whose owner has enabled
[action approvals](./adr/0044-action-approvals.md), outgoing, spending and
unknown effects park the work item or routine until a decision or expiry.

The Oxy autonomy vocabulary is `read_only`, `draft`, `execute_on_request` and
`autonomous`; the most restrictive live policy wins. Risk classes still govern
Alia-local tools, while Oxy app effects are authorized by exact action/resource
capability tickets.

## Oxy Service Events

Source: `packages/api/src/routes/oxy-service-events.ts`

Behavior:

- Authenticate the publisher with an Oxy service identity and its signed app catalog.
- Dedupe by `(appId, eventId)` in `automation_events`.
- Match explicit source resources and deterministically build the eligible
  single- or multi-agent stage plan.
- In observation mode, persist the decision graph and execute nothing.
- In execution mode, require live capability coverage plus every durable action authorization before queueing.
- If autonomous execution fails, send an in-app/push fallback notification.

## Prompt suggestions are not an automation

Welcome cards come from the seeded `suggestions` catalogue. `POST
/suggestions/welcome` ranks that pool using the current user's memory when one
is available; opening an authenticated app session does not start inference or
write new suggestions.

`POST /suggestions/generate` remains an explicit authenticated operation for
creating personal suggestions. It makes one request through Oxy on the utility
model — the cheapest chat-usable catalogue model with at least 32k context,
computed rather than configured (ADR 0012). Oxy and Kaana own route selection
and retry, so Alia does not loop over providers or repeat an identical request. An Oxy routing refusal is `503` with its safe request ID; an
empty or schema-invalid model answer is `502`. Neither is presented as an
internal Alia `500`.

### Rendering requested replies

An agent-authored delivery retains `agentInfo` in storage and on the socket. This is authorship,
not evidence of delegation: every gemie in a conversation speaks inline, under its own name. Nobody
from outside joins a chat mid-turn (ADR 0042: a gemie that wants something from another writes to it
in their own conversation).
A scheduled greeting must remain visible both on arrival and after reloading the conversation.
