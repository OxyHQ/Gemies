# 46. Shared bots queue replies until the provider confirms delivery

Status: Proposed

Date: 2026-12-03

## Context

The shared Discord, Slack and WhatsApp bots receive provider events asynchronously. A turn can run
longer than an inbound lease and a worker can die at any point between generating a reply and
recording delivery. Marking an inbound complete before sending left a crash window with no work to
retry. Retrying the turn after a provider accepted its reply could duplicate the reply and the turn’s
tool calls. The Discord Gateway also shares one network address across all of its senders.

## Decision

1. **One answering gemie resolver.** An explicit Discord channel or private DM binding wins. A
   Discord server binding applies to mentions in its unbound channels. The linked sender’s
   `bot_users.answering_agent_id` supplies the default, with Alia as the final fallback.
   The resolver checks current gemie ownership. A bot-user default never makes an unmentioned,
   unbound Discord server message eligible. Shared bindings get per-channel memory, while private
   turns can use the linked person’s tools and memory. Slack and WhatsApp use the same DM binding
   model. [Resolver](../../packages/api/src/lib/channels/bindings.ts#L32)
2. **Pace the verified sender in Postgres.** Workload authorization and signed provider webhooks
   establish the source. Each provider bot-user row schedules a burst of six messages and one
   additional message every six seconds. Excess messages get a future due time and stay in the
   inbound queue. Duplicate deliveries use the existing provider message key and take no slot.
   Deferrals and HTTP rate-limit rejections emit a log and a metric. The coarse Discord ingress
   limiter stays before workload authorization. A valid message envelope can reach authorization
   when that coarse budget is exhausted. [Admission](../../packages/api/src/db/integrations/channelInboundRepository.ts#L55)
3. **Finish the inbound after the reply.** The worker atomically moves the fenced inbound to
   `reply_pending` and creates one outbox row per chunk, clearing the original message payload.
   The outbox lease is 45 seconds. Workers use `FOR UPDATE SKIP LOCKED` to take due rows and a
   fenced row lock to send. The provider request has an 18-second budget. Each chunk has five
   attempts with exponential backoff and jitter, with a two-minute base cap and support for
   provider `Retry-After` on sends. The earliest undelivered chunk blocks the rest. The last delivery
   marks the inbound `done`. If a chunk reaches permanent failure, the inbound and unsent suffix
   fail in the same transaction that writes an in-app notification for the owner when known.
   [Outbox repository](../../packages/api/src/db/integrations/channelReplyRepository.ts#L38) ·
   [Dispatch worker](../../packages/api/src/lib/channels/reply-dispatcher.ts#L21)

4. **Write the sender’s default from Shared bots settings.** The authenticated
   `PUT /agents/me/shared-bot-default` sets an active, owned gemie on the caller’s linked shared
   bot-user rows. A null `agentId` selects Alia. Discord’s successful `/link` fills an empty
   preference on that sender’s row in the same transaction. The resolver rechecks ownership and
   active status, so stale preferences fall through to Alia. The resolved `agent.id` and
   `channel.origin` travel together into `runAgentTurn`. The latter contains `conversationId`,
   `messageId` and the verified `replyChannel`. A private turn from the resolved gemie's owner
   also supplies these values to the approval gate, with the provider message ID in
   `requestIdentity`. [ADR 0044](./0044-action-approvals.md)
5. **Resume turns under the same identity and credit operation.** The inbound ID stays stable
   across leases. A reclaimed channel turn must still resolve to the same gemie, payer and owner
   before it can read its prior result. A single tracked credit operation keyed
   `channel:<inboundId>:inference` is reserved with the checkpoint in one transaction. Generated
   text, usage and model are saved before settling. Recovery reuses them and replays settlement
   against that operation. Terminal failure refunds an unsettled hold in the failure transaction.
6. **Share the tool journal introduced by #197.** Rooms and channels use
   [turn-tool-journal.ts](../../packages/api/src/lib/tools/turn-tool-journal.ts) and
   [turnToolJournalRepository.ts](../../packages/api/src/db/chat/turnToolJournalRepository.ts).
   Reserve the canonical tool-identity and argument fingerprint before dispatch. Commit a
   separate dispatch marker before calling the external tool. A reservation without that marker
   can be resumed. A completed result is replayed. A dispatch with a missing result is unconfirmed,
   so even an effect that may have succeeded is never called again on recovery. A recovered turn
   that dispatched any effect also refuses new effectful fingerprints.
7. **Notify both parties when recovery runs out.** Turn exhaustion and reply exhaustion each
   converge on one terminal transaction. The sender notice occupies the inbound’s unique
   failure slot in the same outbox and uses the same provider reconciliation. The owner receives
   the reason and a receipt with tool names and outcomes where known. That receipt contains no
   tool arguments or raw results and survives long enough to explain a later outbox failure.
   The notice has a retry budget of its own. If the provider continues rejecting sends, the
   notice can fail while the owner’s notification remains available.

### Shared journal API

- `openTurnToolJournal(db, { namespace, turn, authority }, write?)` exposes
  `read`, `reserve`, `begin` and `finish` over the server-only `chat_host_results` namespace.
  Use `channel` with the inbound ID or `room` with the stable reply ID scoped to the user and
  conversation. A caller can supply its own transaction boundary. The repository also exports
  the equivalent primitives for callers that commit room receipts with journal writes.
- `createTurnToolExecution(turnId, journal, prior)` exposes `run(call, execute, signal?)`
  and `settle()`. `toolArgumentFingerprint(identity, args)` canonicalizes JSON object keys.
  `journalTurnTools(tools, execution, nameOf, agentId)` wraps the tools sent to inference.
- #197 should use these shared APIs on rebase and retain its room-specific transcript and
  receipt handling. The optional approval gate uses the existing resolved gemie and shared
  tool pipeline.

## Consequences

- **Discord** supplies a deterministic chunk nonce and sends with `enforce_nonce: true`. The
  shared Gateway also records the bot’s own message-create event when Discord echoes the nonce.
  A duplicate is possible if Discord accepted a POST, both acknowledgements were lost, and
  the retry happens after Discord’s documented nonce window of “the past few minutes”.
  [Discord Create Message](https://docs.discord.com/developers/resources/message#create-message)
- **Slack** stores the chunk ID in message metadata. Slack does not document bot-post idempotency
  via `client_msg_id`. After an uncertain attempt the worker checks the same conversation or
  thread through all relevant history pages and matches both the bot identity and the marker.
  If history cannot be read, it retries reconciliation and eventually reports failure. Thread
  history requires a token with access to that thread. Slack bot tokens can read DM and group-DM
  threads. For public or private channel threads, the method currently requires a user token
  with the corresponding history scope. A duplicate is possible if an earlier accepted post
  is absent from an otherwise successful scan when the worker checks, or becomes visible only
  after the check and before the retry is accepted.
  [Slack postMessage](https://docs.slack.dev/reference/methods/chat.postMessage/) ·
  [Slack history](https://docs.slack.dev/reference/methods/conversations.history/) ·
  [Slack replies](https://docs.slack.dev/reference/methods/conversations.replies/)
- **WhatsApp** correlates signed statuses with the returned WAMID or the chunk and attempt in
  `biz_opaque_callback_data`. A known WAMID stays pending while Meta processes it. A `sent`
  webhook also confirms the WAMID. A `delivered` or `read` webhook completes the chunk, and a
  `failed` webhook triggers a retry. If a known WAMID receives no definitive status within
  15 minutes, the owner sees that delivery could not be confirmed. Meta documents neither a
  client idempotency key for the send nor a message-status lookup endpoint for a WAMID. A duplicate
  is possible when Meta accepted an earlier POST and neither the WAMID acknowledgement nor a
  correlated success status was recorded before the next POST. An unacknowledged attempt waits at
  least 60 seconds for those statuses before retrying.
  [Meta Send Messages](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api) ·
  [Meta Message Status Webhooks](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status)

The provider responses and terminal states are stored together. Chunk text is cleared when it
reaches a terminal state. A completed generation can be replayed after a crash. A stream interrupted
before it finishes may need fresh inference, with completed effects replayed from the journal.
Terminal inbound dedupe keys and their outbox metadata are kept for
eight days. Telegram’s separate Bot API inbox and gemie turn protocol continue under ADR 0037.

## Alternatives considered

Reserving a single irreversible send avoided duplicate attempts but lost replies on worker crashes.
Rerunning the turn on delivery failure could charge the sender again and repeat tool calls. A
provider-agnostic exactly-once protocol would require a durable idempotency guarantee from each
provider.

## Enforcement

API Postgres tests cover the inbound transition, crash recovery, lease takeover, chunk ordering,
owner and sender failure notices, checkpointed tools and credits, and resolver precedence. HTTP
and editor tests cover setting and clearing the default. HTTP tests also cover independent senders
sharing one proxy, rate-limit telemetry, and Discord’s nonce forwarding. The migration journal
and lock checks validate migration 0186.
