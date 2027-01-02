# Customer support

Oxy's customer support is a Gemies assistant with a person one click away. The widget is
[`@oxyhq/support`](../packages/support/README.md) (React and a `<script>` embed); this is the
backend it talks to, `packages/api/src/routes/support.ts`. One backend serves many products: each is
a **tenant** in `lib/support/tenants.ts` (today `oxy`), with its help centre, its support email, the
browser origins that may embed its widget and its bounds, all in code.

## Routes

| Route | Who | What |
| --- | --- | --- |
| `GET /support/embed.js` | anyone | The built `packages/support/dist/embed.global.js`: `application/javascript`, `Cache-Control: public, max-age=300`, `Access-Control-Allow-Origin: *`. The API image builds it in its own stage (`packages/api/Dockerfile`, `support-embed`). |
| `POST /support/chat` | a signed-in person or a visitor | SSE in the shape the widget reads: `choices[0].delta.content` chunks, `alia.conversation`, `alia.approval` when a confirm-gated draft is waiting, `alia.error`, `[DONE]`. |
| `POST /support/handoff` | the same | A ticket for a person: `{ ok, ticketId, status: 'open' }`. A visitor must leave a valid `email`; a signed-in person's is their account's. |
| `GET /v1/action-approvals`, `POST /v1/action-approvals/:id/approve` or `/reject` | signed in | The drafts of [ADR 0044](./adr/0044-action-approvals.md). The widget's `X-Support-Tenant` header is allowed on `/v1`'s CORS for this. |

## Signed out, and why only here

A visitor has no account, so there is nothing to meter: `/alia/chat` and `/v1/chat/completions`
refuse them and keep doing so (ADR 0004; `routes/__tests__/inference-boundary.test.ts`, and
`support-boundary.test.ts` for this side). `/support/chat` reaches the model through
`lib/support/runtime.ts`, a loop of its own, and stands in for credits with the tenant's bounds:

- a burst window and a daily cap per address **and** per session (`lib/support/rate-limit.ts`, Redis
  with an in-process fallback, never fail-open);
- at most 12 messages read, 1 500 characters a message, 8 000 in all, and 600 tokens of answer over
  at most 3 steps, on the cheapest Kaana power level;
- three tools only: help centre search, public status, and a request for a person (which needs an
  email). No memory is read or written for a visitor, and nothing is shared between visitors.

A signed-in person (`Authorization: Bearer`, verified by Oxy's middleware; a bad token is a 401, not a
downgrade) gets larger bounds and their own account's tools. **The actor is `req.user.id`.** No
body field or tool input names a user, and every Oxy call is made as that person
(`oxy.withUser(req, …)`, `lib/support/oxy-account.ts`).

## Tools for a signed-in person

| Tool | Effect |
| --- | --- |
| `support_search_help`, `support_get_service_status` | Read the tenant's public help centre (cached 5 min, stale copy kept an hour) and status. |
| `support_get_account_summary`, `support_list_subscriptions`, `support_list_invoices`, `support_open_billing_portal` | Read the person's own account in Oxy. |
| `support_cancel_subscription`, `support_create_feature_proposal` | Confirm-gated. The policy is applied with approvals **forced on**: the tool saves a frozen ADR 0044 draft under the virtual gemie `support:<tenant>` and runs only after the person presses Confirm. The draft's preview shows facts read from Oxy (plan, end date), not what the model remembers. |
| `support_request_refund`, `support_request_account_deletion`, `support_handoff_to_human` | Always a human: they only open a ticket, with the conversation attached. The assistant never refunds or deletes. |

Executing an approved draft is done by the approve route itself, as the person who just pressed
Confirm, with the bearer of that request (`lib/support/approvals.ts`): the state machine, the
committed `approved → executing` claim and the idempotency key are `executeApprovedAction`'s. Nothing
stores a bearer for a worker. The approval worker only closes a draft that was approved and never
executed (the approving request died), as `failed`.

## Transparency and audit

The widget says it is an AI (EU AI Act, Art. 50) and sends `aiNoticeVersion`; it is recorded on every
turn (`support_audit_logs.action = 'chat_turn'`) and on every ticket. The system prompt makes the
assistant say what it is, answer from the help centre with the article's link, invent no account or
billing data, and hand refunds, account deletion, security problems and anything uncertain to a
person.

## Tables (migration 0213)

`support_tickets`, `support_messages` and `support_audit_logs`, each row carrying its `tenant_id`;
every read in `db/support/supportRepository.ts` filters by it. Step 3's inbox reads these; this step
only writes them.
