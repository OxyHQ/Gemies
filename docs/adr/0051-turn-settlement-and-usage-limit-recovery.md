# 51. Every turn is settled once, and a usage limit is a wait with a reset time

Status: Accepted (settlement on; automatic resume behind a code default, off)

Date: 2026-12-03

## Context

A chat turn holds things while it runs: a credit reservation, its control row, a replay buffer, a
response stream, an agent session. Most exits released them in the route's `finally`. The audit
found the exits that did not:

- A process that died between reserving credits and dispatching left the hold debited for good:
  credit reconciliation was scheduled only once a dispatch was recorded, and only for turns with a
  `turnId`.
- A turn that completed without `beginFinish` (a group room) stayed `running` in
  `chat_turn_controls` and later read as `failed`.
- A failed deep research marked the turn completed, and refunded its hold twice over (its own
  refund and the route's).
- An external agent's turn, which may take ten minutes, was cut at the request's 80 s control
  deadline, and a Stop on it was reported as the agent failing.
- A keep-alive timer could outlive a response that failed; an agent session whose request died
  stayed `running` until that person sent to that gemie again.

Separately, a usage limit told the client how long to wait only some of the time (the open stream
dropped `details` and `suggestedAction`), a provider's limit was an ordinary failure, nothing was
stored, and nothing happened when the limit reset.

Reference for the shape of the recovery: T3 Code's provider runtime recovery and usage-limit
recovery worker (pattern only; no code was taken).

## Decision

### Settlement, on

1. A chat hold and its crash recovery commit together (`reserveCredits({ recoverAfterMs })`,
   `CHAT_HOLD_RECOVERY_MS`, 15 minutes). A dispatch brings the recovery forward as before; a
   settlement queued to the effect outbox ends it.
2. `turnControlRepository.finish` is the one terminal write and applies to `running` and
   `finishing`. A stopped turn stays `cancelled`. An external agent's turn extends its deadline.
3. The route's release point is the only refund of a chat hold. Its `finally` also stops the
   keep-alive.
4. The agent run reaper fails chat sessions whose lease lapsed more than 15 minutes ago.

| How a turn ends | Credits | Turn control | Stream |
| --- | --- | --- | --- |
| Success, or the client disconnected | charged | `completed` | stop chunk, `[DONE]` |
| Stop | refunded, or reconciled from Kaana's receipts when dispatched | `cancelled` | `turn_cancelled`, `[DONE]` |
| Provider error, timeout | as for Stop | `failed` | typed error, `[DONE]` |
| Usage window spent | nothing reserved | `failed` | `USAGE_WINDOW_EXCEEDED`, `[DONE]` |
| Provider usage limit | as for Stop | `failed` | typed error with `resetsAt`, `[DONE]` |
| External agent | refunded | as above | as above |
| The process died | reconciled after 15 minutes at the latest | reads `failed` past its deadline | a resume ends with `turn_interrupted` |

### Usage limits

A limit with a known reset time is Gemies' own five-hour window, or an inference refusal with code
`rate_limited` or `quota_exceeded` whose `retryAfterMs` is between one minute and seven days. A
shorter wait is a rate blip that Retry answers; a time is never read out of an error's words. The
ChatGPT-subscription codes (`subscription_sharing_usage_*`) live in the daemon, which reports
`usage_limit` with no reset time and falls back before the first token (ADR 0047), so there is
nothing to record for them.

The refusal carries `resetsAt`, `autoResume`, `retryAfter`, `suggestedAction: "wait"` and
`details.limitType` (`usage_window` or `provider_usage`). A provider limit keeps `type:
"server_error"`: it is not the caller's plan. For a person's own session the wait is stored in
`usage_limit_waits`, one per conversation; any newer turn there supersedes it.

### Automatic resume, off

`USAGE_LIMIT_AUTO_RESUME_ENABLED` in `lib/usage-limit/config.ts`, a code default and not an
environment variable. It is off because a resumed turn spends credits while the person is away.
On:

- Only a turn a background run can answer faithfully is kept: a streamed, typed text message with a
  client id, personalization on, no deep research, voice, embedding host, connector, skills,
  credits fallback or external agent, a gemie that may answer with nobody present (not one confined
  to an app), and no output produced yet. Its message is stored in
  the conversation (no copy elsewhere) and the response says `autoResume: true`.
- A worker claims due waits with `FOR UPDATE SKIP LOCKED` under a lease. It gives a claim back if
  the conversation is busy or the window is still spent, and drops it if the message is no longer
  the last one.
- The resume is `runAgentTurn`: the same gemie for the same person, paying as any turn, with the
  approval gate, and the person's own assistant read-only. The reply is appended, recorded as usage
  and notified.
- It is **at most once**: a failed or abandoned claim is never run again, because its tools may have
  acted. The person is told to send it again.

Migration: `usage_limit_waits`, additive (`deploy-phase=pre`). Rows expire a day after the reset.

## Consequences

- A resumed answer is not identical to the live one: it runs on the gemie's own model rather than
  the level picked in the composer, without the live request's app surface or attachments, without
  streaming, and the person's own assistant only reads.
- Holds of nested and background gemie turns (`runAgentTurn`, rooms, channels) keep their own
  recovery; this decision adds none to them.
- `@gemies/sdk` 10.13.0 raises `UsageLimitError` for provider limits too, with `resetsAt` and
  `autoResume`, and keeps the message in the thread when the server will answer it.

## Enforcement

`chat-completions-timeout.test.ts` (one fixture per terminal path), `credit-reconciliation.pgdb`,
`chatTurnControl.pgdb`, `agentSessionRunLease.pgdb`, `usage-limit/__tests__` (classification, reset
time stored, resume once, concurrent claims, switch off), `stream-usage-limit.test.tsx`.
