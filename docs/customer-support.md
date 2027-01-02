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
| `GET /support/tickets`, `GET\|POST /support/tickets/:id/messages` | the request's customer | Read what the team answered and write back ([below](#the-customers-way-back)). |
| `/support/staff/*` | staff with Oxy's `support.operate` | The inbox ([below](#the-human-inbox)). |
| `POST /support/inbound-email` | Oxy Inbox's workload only | Mail sent to `support@oxy.so`, forwarded by Oxy ([below](#email-in-and-out)). |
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

## The human inbox

Step 3. Staff work in **oxy.so `/admin` → Support** (OxyHQ/website), which calls `/support/staff/*`
in the browser with the staff member's own Oxy session. (There is no Gemies team panel: the app has
no staff surface and ships two locales, while the admin area has the 15 site locales and Oxy's
operator gate.) Everything the inbox does is in `routes/support-staff.ts`:

| Route | Does |
| --- | --- |
| `GET /support/staff/me` | Whether the session holds the key; the only staff route that answers a non-staff person with a 200. |
| `GET /support/staff/:tenant/tickets` | List by `status`, `category`, `channel`, `assignee` (`me`, `unassigned`, an id), `awaiting=staff`, `q`; newest activity first, cursor pages, counts. |
| `GET …/tickets/:id` | The ticket, its whole transcript **with internal notes**, decisions and audit trail. |
| `POST …/reply` | A staff reply: the customer sees it in the widget and by email. Sets the ticket `pending`, takes it if nobody had. |
| `POST …/notes` | An internal note. Never mailed, never selected for a customer. |
| `POST …/assign` | `"me"`, `null` or `{ username }`. |
| `POST …/status` | `open`, `pending`, `resolved`, `closed`. |
| `POST …/decisions` | Records a refund or account-deletion decision (`approved`/`denied`, a note, an amount for an approved refund). |

**Who may.** Whoever holds the operator key `support.operate` on the Gemies application
(`SUPPORT_STAFF_PERMISSION`), asked of Oxy with the request's own verified session (oxy ADR 0056: the
key is declared in Oxy's first-party registry, `seedOxyApplicationsSpecs.ts`, and follows the owning
organization's owner and admin roles; nothing here keeps a list of people). A write asks Oxy afresh
(`fresh: true`), a read may reuse a 30 s answer. A person without the key gets a 404 (the route does not
exist for them), no session a 401, an Oxy that cannot answer a 503 (never "not staff"), and a service
token or app key is refused. **Tenant isolation**: the tenant is in the path and every repository
function filters by it; the key is the application's, not a tenant's, so today one team serves every
tenant.

**Decisions.** A refund or an account deletion is decided by a person and recorded in
`support_decisions` with the reviewer (the session's account, never a body field) and the time
(`now()`), append-only (a later decision supersedes, the earlier one stays). The ticket says whether
the person is `identity: "account"` (opened in a signed-in widget session) or `"unverified"` (a
visitor's typed address, or any email), and the inbox must make that visible next to the form.
Gemies executes nothing: the refund is made in Peable/Stripe and the deletion in Oxy, by a person.

## The customer's way back

`lib/support/ticket-access.ts` decides who is a ticket's customer, and every refusal is the same 404:

- a **signed-in** person reaches the tickets whose `user_id` is their verified account (and
  `GET /support/tickets` lists their open ones, so another device finds them);
- a **visitor** reaches the one ticket whose secret they were handed when they asked for a person
  (`ticketToken` in the handoff answer and in the chat stream's `alia.handoff` event, 32 random bytes,
  stored only as a SHA-256). The widget's session id opens nothing: it travels in every body and audit
  row;
- a ticket opened **by email** has neither and is unreachable from the widget.

`listCustomerMessages` never selects an internal note or a system line and the customer's view
(`customerMessage`) carries no staff ids. A follow-up reopens a `pending`/`resolved` ticket and is
refused (409) on a `closed` one, so the widget asks for a new conversation.

## Email in and out

`support@oxy.so` is an alias of the `oxy` mailbox (`INBOX_ADDRESS_ALIASES`), read by people in Oxy
Inbox. Step 3 keeps that exactly as it was and adds a copy for Gemies:

```
sender MX → Cloudflare Email Routing → worker → Oxy API /email/inbound → oxy mailbox (people, as before)
                                                        │ same transaction: outbox row
                                                        ▼
                Oxy's outbox worker → POST api.gemies.ai/support/inbound-email (Oxy service identity)
```

- **Nothing is lost or bounced if Gemies is unavailable**: the mail is in the mailbox before the copy
  is queued, the copy is retried (at least once) and dead-lettered on a permanent 4xx, and the answer
  to Cloudflare does not depend on it. Spam-filed mail stays in the mailbox's Spam folder.
- **Caller**: only Oxy's Inbox workload (`first_party` authority *and* `OXY_INBOX_APPLICATION_ID`).
- **Idempotent** on the Message-ID (`support_messages.email_message_id`, unique per tenant).
- **Threading**: `In-Reply-To`/`References` are matched to Message-IDs of mail already on a ticket
  (received, or minted for a staff reply). The reply joins that ticket **only if the sender is the
  ticket's requester and the ticket is not closed**; anything else opens a ticket of its own with an
  internal note naming the one it resembles. A `From` header is a claim: an email never sets
  `user_id`, never attaches by address alone to a widget conversation, and email tickets are
  `identity: "unverified"` for staff.
- **Loops**: mail from our own address, `Auto-Submitted` other than `no`, `Precedence: bulk|list|junk`,
  list headers, `X-Auto-Response-Suppress`, a null return path, delivery reports, and `mailer-daemon`
  /`no-reply` senders are not turned into tickets (one `email_ignored` audit row says why; the mail
  is in the mailbox). Gemies never sends an acknowledgement or an auto-reply: the only mail it asks
  for is a staff reply, written by a person. A sender is paced (5 a minute, 40 a day), and what is
  over the pace stays in the mailbox.
- **Only humans answer**: nothing closes, refuses or answers an email, with AI or otherwise.
- **Out**: a staff reply is a `support.email.send` row of the effect outbox (ADR 0049), written in
  the same transaction as the reply, so it is mailed even if Oxy is down when Send is pressed. The
  handler calls Oxy's `POST /support/email` (service identity, `Idempotency-Key` = the Message-ID
  minted here) which sends From `support@oxy.so` through the existing outbound path (SES, DKIM, the
  suppression list). `support_messages.email_delivery` is `pending`, `sent`, or `failed` (a refusal no
  retry fixes); a reply whose retries are exhausted dead-letters in the outbox at error level.

## Tables (migrations 0213, 0214)

`support_tickets`, `support_messages` and `support_audit_logs`, each row carrying its `tenant_id`;
every read in `db/support/supportRepository.ts` filters by it. Step 3 (0214) adds
`support_decisions`, the ticket's `assignee_name`, `customer_token_hash`, `last_message_at` and
`awaiting_staff`, and the message's `via`, `email_message_id`, `email_delivery` and
`client_request_id` (a double click or a retry stores and mails one reply).
