# 49. Commands are idempotent, and a turn's side effects go through a transactional outbox

Status: Accepted (receipts on; the outbox behind a code default, off)

Date: 2026-12-03

## Context

A request is not an action. The same turn start reaches the API twice when a token refresh replays
it, a network drops the response of a request that did commit, or an instance restarts under it.
What follows the answer is no safer: credit settlement and the "your answer is ready" notification
ran inline after the stream, so a process that died between "the answer is stored" and "the effect
ran" lost the effect, and one that retried could run it again.

The API already has the parts. `chat_turn_controls` claims a turn by a client UUID, but a repeat is
only refused (`409 turn_already_started`), never answered. `credit_operations` makes a settlement
replayable, and `credit_reconciliations` recovers interrupted turns from Kaana's receipts, but only
for the opt-in path. Three outboxes exist for one job each (moderation, shared-bot replies,
reactions), each with its own table, claim and retry code.

The pattern that fixes this separates three steps. **Decide**: validate the command and compute its
state change. **Commit**: write the state change, the command's receipt and every effect row in one
database transaction, so an acknowledgement means the intent is durable. **Effect**: a worker runs
the effect after the commit, retrying until it lands or is given up on.

## Decision

1. **Command receipts.** `command_receipts` is keyed `(scope, command_id)`, with the kind of
   command, a fingerprint of the request, `status` (`accepted` or `rejected`), a small JSON
   `result` and a 24-hour `expires_at` swept by the existing expiry registry. `scope` is the
   authority, derived on the server (`user:<id>`, or a turn's authority key), never taken from the
   body. [Repository](../../packages/api/src/db/coordination/commandReceiptRepository.ts)
   - `commitWithReceipt` opens a transaction, inserts the receipt first, runs the command's writes
     in it, then records the outcome. A concurrent duplicate waits on the primary key; when the
     first commits it reads the receipt and runs nothing, and when the first rolls back it runs.
     There is no check-then-run.
   - The same id with a different request fingerprint is refused (`422 idempotency_key_reuse`):
     answering it with another request's result would be worse than refusing.
   - A command that throws leaves no receipt, so a retry after an infrastructure failure runs.
     `rejected` records a command's own deterministic refusal, so a retry is refused the same way.
2. **First targets for receipts.** (a) The chat turn start: the client's `turnId` (also its
   `Idempotency-Key`) is the command id, the claim of `chat_turn_controls` is the command's write,
   and a duplicate is answered `200 chat.turn.receipt` with `Idempotency-Replayed: true`, the
   original request id, and the turn's state as it is now. A turn the store refuses (already
   started, stopped early) is recorded `rejected` and replays as the same 409. (b) `POST /agents`,
   with an optional `Idempotency-Key`: a retry returns the gemie the first attempt made instead of
   a second one. Other mutation endpoints are listed follow-ups.
3. **One effect outbox.** `effect_outbox` holds a row per effect: `kind`, a unique `dedupe_key`, a
   JSON payload, `status` (`pending`, `processing`, `done`, `dead_letter`), attempts against a
   maximum of eight, a lease and the last error.
   [Repository](../../packages/api/src/db/coordination/effectOutboxRepository.ts) ·
   [Worker](../../packages/api/src/lib/effects/worker.ts)
   - `enqueueEffect` refuses anything but a transaction handle and is idempotent on the dedupe key,
     so an effect exists if and only if the state change it follows committed.
   - The worker claims due rows with `FOR UPDATE SKIP LOCKED` under an owner-checked lease and runs
     the kind's handler. Delivery is at least once; every handler is idempotent against its own
     effect. A failure backs off from five seconds, doubling to an hour with jitter; a permanent
     failure, or the eighth, becomes a `dead_letter` that stays, with its error, for ninety days
     and is logged at error level.
   - It is not leader-gated. Row leases already give N instances disjoint work and recover a dead
     instance's claim, which a single leader would not; this is the reasoning of the moderation
     outbox. Leader election stays where it was: the sweep that deletes finished rows.
   - The loop always runs, so rows written while the flag was on still drain after it is turned off.
4. **First targets for the outbox.** (a) `credit.settle`: the turn-finish settlement of a tracked
   credit hold. The handler restores the reservation and calls `finalizeCredits`, whose
   `credit_operations` row already replays an identical settlement and rejects a conflicting one;
   it stands down when credit reconciliation settled the hold from Kaana's receipts first.
   (b) `notification.send`: "your answer is ready" for a client that disconnected; its effect id
   rides in the notification's data so a second run finds it and stops.
5. **The flag.** `EFFECT_OUTBOX_ENABLED` in `lib/effects/config.ts`, a code default and not an
   environment variable (off), decides where a finished turn's
   effects are written. Off, they run inline exactly as before. On, `finalizeChatCredits` writes the
   settlement row and `notifyDisconnectedClient` the notification row; the response still reports
   `credits_charged`, priced from the hold's own captured price book, but `credits_remaining` is
   `null` because the balance is not known until the worker settles. The person's surfaces get it
   from the credits-changed event. The inline path stays until the flag has flipped in production.
6. **Migration `0189`**: `command_receipts`, `effect_outbox`, additive (`deploy-phase=pre`).

## Consequences

- A retried turn start no longer errors; the client is told what the first request started. The
  stream is not replayed from a receipt. The SDK keeps the message and offers no Retry, since Retry
  would send it again, and the answer reaches it through the account's own updates. Following a
  running stream from where it was cut is the resumable-streams work, not this.
- The conversation is still saved in its own transactions, ahead of the effect rows. Folding the
  save into the transaction that enqueues the effects is the next step; until then a crash between
  the two leaves a saved answer and a hold settled by credit reconciliation, as today.
- `credits_remaining: null` is a visible contract change while the flag is on.
- Two tables to sweep, one more loop per instance, and an at-least-once contract every new handler
  must honour.

## Follow-ups

Move the moderation, reaction and shared-bot reply outboxes onto `effect_outbox`; give more mutation
endpoints receipts (conversation create, automation create, action approvals); enqueue
`agent.create`'s work setup and realtime publish as effects; write the conversation save and the
effects in one transaction; alert on `dead_letter` rows.

## Enforcement

`commandReceipts.pgdb.test.ts` (duplicate returns the original result, concurrent duplicates, key
reuse, rollback, expiry), `effectOutbox.pgdb.test.ts` (atomicity under rollback, claim exclusivity
across instances, lease takeover, dead-lettering), `worker.pgdb.test.ts` (retry, backoff, maximum
attempts, several instances), `turn-receipt.pgdb.test.ts` (turn start), `turn-finish-flag.test.ts`
(flag off is the current behaviour) and `expiryTargets`.
