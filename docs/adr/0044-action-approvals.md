# 44. Human approval for outgoing actions and payments

**Status:** Accepted
**Date:** 2026-12-02
**Amends:** [ADR 0020 §3](./0020-every-agent-is-the-same-agent.md#3-no-agent-asks-for-approval)

Action approvals are an owner-only setting for each gemie. New and existing
gemies default to off. With the setting off, tools execute directly under
existing live authorization, availability and operation limits, as described
in ADR 0020. With the setting on, sending or publishing in the person's name,
spending their money, and effects the pipeline cannot classify require the
person's decision on a frozen draft.

The runtime reads the setting when a tool is called, and again before dispatch
of a saved draft. Turning it off leaves saved drafts pending until the person
decides or they expire. It never schedules a dispatch. An explicit approval of
a saved draft still permits one dispatch, subject to current authority and
tool availability. A retry of a parked origin still sees the same draft. New
origins with the setting off follow ADR 0020.

## Classification

The tool pipeline and agent runtime share explicit tool effect declarations.
Reads run as R0. Internal effects run as R1, with rollback when supported.
Unobserved sandbox activity is R2 and is recorded. Destructive runtime
commands are R3 and remain blocked. With approvals enabled, outgoing, spending
and unknown effects use `requires_approval`. With approvals disabled, they
stay on their existing authorization and runtime paths.

Built-in factories declare an effect in code. The Oxy catalog supplies effects
and capabilities. Financial, external, communication and publication
capabilities take precedence over a contradictory read declaration. An MCP
tool can run as read-only when a curated provider connector explicitly declares
`readOnlyHint: true` without a destructive annotation. Customer-added MCP
servers, absent or ambiguous annotations, and unrecognized tools default to
unknown. Tool names never infer an effect.

A gemie may send a private message directly to another hosted gemie of the same
owner when both ownership checks pass. The server resolves a recipient ID,
handle or display name before classification and uses that resolved identity for
delivery. Cross-owner, external, ambiguous and unresolved recipients require a
draft. Dispatch checks the saved recipient binding again. Ordinary gemie
replies to the person are part of the conversation.

When enabled, approval requires an owner conversation and a durable server
execution path. A surface that cannot carry the owner's draft fails closed.
Raw browser clicks and keyboard input require takeover in this mode because a
frozen click or keystroke cannot describe the external effect of submitting a
form. Reading and navigation to explicit URLs remain available.

## Durable draft and decision

Postgres owns the draft and the work to resume. The record contains the owner,
conversation, agent, origin, tool, validated JSON arguments, preview, selected
target fingerprint, and idempotency key. The preview comes from those same
arguments. If the operation identifies an invoice or recipient by ID, the card
shows that ID. A changed connector, account binding, or tool schema invalidates
the dispatch. Credentials are reacquired through the existing authority lanes.

```text
pending → approved → executing → executed
                               ↘ failed
pending → rejected
pending → expired
```

Only the owner can approve or reject through an interactive Oxy session.
Every transition is a conditional update. A decision after the deadline
returns `expired`. Repeated or conflicting decisions return the existing
state. Pending drafts expire in 24 hours by default.
`ACTION_APPROVAL_TTL_SECONDS` accepts a positive number of seconds with a
seven-day maximum. The worker sweeps pending expirations every minute.

## Execution and continuation

The first draft parks the origin. A retry or regeneration of the same chat
message, the same work item, or the same routine occurrence sees the existing
approval. The unique origin key fences later effects from that same origin.
The original validator's output is dispatched verbatim, using the saved
idempotency key as its call ID. The receipt is supplied to a tools-disabled
continuation.

A rejection closes the rejected origin and fences the work it spawned.
Gemies derives a request key from the owner conversation and the latest
user-authored message ID. For clients without IDs, it uses the user-message
history through that message. Retrying or regenerating the same request keeps
its key. A later user message starts a new request and can produce a fresh
draft, including for the same action.

Background sessions, dated follow-ups and routines carry the request key and
the origins that started them. A rejected origin fences its descendants even
if the model rewords the action or changes tools. That fence also covers child
drafts already waiting to dispatch. Related origins outside that ancestry
match only an exact fingerprint of the tool, connector or server binding,
resolved recipient when available, and normalized arguments. A rejection of
one connector action leaves unrelated actions available. Postgres checks
rejections at draft creation, decision and dispatch.

Expiry closes the existing draft and prevents sending it. An expired draft
does not create a rejection veto.

The worker claims `approved → executing` in a committed transaction before the
provider call. Only one worker can enter that call, and a crash before this
claim leaves the action available for the next worker. Oxy dispatch propagates
the call ID through its existing idempotency mechanism. Arbitrary providers
cannot guarantee an exactly-once outcome if they commit an effect and lose the
reply. An interrupted or ambiguous dispatch settles as failed with an unknown
outcome and is never resent. A resumable worker lease is separate from the
execution claim, so replay can deliver a recorded result without dispatching
again.

A chat turn closes its stream and leaves the draft inline under its reply.
Its continuation writes an idempotent reply to the same conversation.
Background sessions suspend their runner lease, then resume from stored events.
A standing routine retains its run and credit hold, then resumes from its
original task and the recorded receipt. Rejection and expiry produce terminal
feedback, and unsuccessful approvals close the remaining stages of a
session-backed routine. The approval record protects parked origins from the
ordinary abandoned-run sweeps.

Channel bindings and the answering gemie belong to
[PR #199 and ADR 0046](https://github.com/OxyHQ/Gemies/pull/199). Approval uses
the gemie that the channel handler already resolved for the turn. The unbound
shared bot answers as Alia. Alia has no owner approval setting, so its actions
follow the default policy.

For a verified channel turn with approvals enabled, the conversation is available
in the owner's app. The channel receives a fixed waiting message. The continuation
checks the live link or account, then posts a status to the originating channel.
Status messages contain no draft arguments or provider receipts. A channel message
is claimed before delivery to avoid duplicates on continuation retries.

For a verified private message from the resolved gemie's owner, the shared-bot
handler supplies the conversation, provider message ID, and original reply address
to the shared tool pipeline. It opens the owner's conversation before saving a
draft. A recovered turn with a saved draft reuses its outcome alongside the
shared-bot checkpoint and tool journal. The approval receipt uses the same channel
outbound adapter. Shared conversations retain their channel-only tools and memory.

The signed-in SDK reads approval state through `/v1/action-approvals`.
Conversation events invalidate that read across clients.

## Enforcement

The governance tests exercise the common classifier. The Postgres integration
tests exercise concurrent decisions and execution, terminal rejection, expiry,
interrupted dispatch, and continuation of work and routines.
