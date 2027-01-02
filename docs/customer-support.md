# Customer support

Oxy's customer support is **Oxana**, a Gemies assistant with a person one click away. The widget is
[`@oxyhq/support`](../packages/support/README.md) (React and a `<script>` embed); this is the backend
it talks to, `packages/api/src/routes/support.ts`. One backend serves many products: each is a
**tenant** in `lib/support/tenants.ts` (today `oxy`), with its knowledge feed, its support email, the
browser origins that may embed its widget, its bounds and its gemie, all in code.

## Oxana

She is an ordinary gemie: an `agents` row (`OXANA_GEMIE_ID`, migration 0215), seeded the way Alia's
was (0135) with a placeholder Oxy account until Oxy mints her `bot` account from its registry
(`officialBots`), after which a follow-up migration, like 0212, writes the account id and publishes
her. Her **name is one constant**, `SUPPORT_GEMIE_NAME` in `tenants.ts`: the system prompt, the
widget's header, greeting and labels (served by `GET /support/identity`), the inbox's sender label and
the tests all read it, so a rename is that line (and her Oxy account's display name).

Her look is what every gemie's is: `agents.character`, picked by `avatarCharacterFor` (`@oxy.so/contracts`)
from her id and stored by migration 0215, drawn by Bloom's `AgentAvatar` in her account's colour. No
image is stored or served for her. The plain-DOM widget does not draw characters, so its header shows
her name; her avatar appears where Bloom draws it (the Gemies apps and SDK).

What she has: the engine's identity guard and remit rule (`lib/identity-guard.ts`, the same as every
gemie's), the tenant's knowledge base and a human handoff, **nothing else**. What she does not have:
account reads, billing, confirm-gated writes (`SupportTenant.accountTools` is off for Oxy), memory, the
web, or any model choice. Support answers from the conversation it is given and remembers no visitor,
and nothing is shared between visitors.

## Routes

| Route | Who | What |
| --- | --- | --- |
| `GET /support/embed.js` | anyone | The built `packages/support/dist/embed.global.js`: `application/javascript`, `Cache-Control: public, max-age=300`, `Access-Control-Allow-Origin: *`. The API image builds it in its own stage (`packages/api/Dockerfile`, `support-embed`). |
| `GET /support/identity?tenantId=` | a tenant's site | `{ gemie: { name, character, accentColor }, verification }`: the one source of who the assistant is, and whether a visitor can be verified. Cached 5 minutes. |
| `POST /support/session` | a visitor, from a tenant's page | Cloudflare Turnstile token in, a 30-minute support session out (below). |
| `POST /support/chat` | a signed-in person, or a visitor holding a session | SSE in the shape the widget reads: `choices[0].delta.content` chunks, `alia.conversation`, `alia.handoff`, `alia.error`, `[DONE]`. |
| `POST /support/handoff` | a person or a visitor | A ticket for a person: `{ ok, ticketId, status: 'open' }`. A visitor must leave a valid `email`; a signed-in person's is their account's. Needs no session: it is the way out when verification or the assistant is unavailable. |

## Signed out, and why only here

A visitor has no account, so there is nothing to meter: `/alia/chat` and `/v1/chat/completions`
refuse them and keep doing so (ADR 0004; `routes/__tests__/inference-boundary.test.ts`, and
`support-boundary.test.ts` for this side). `/support/chat` reaches the model through
`lib/support/runtime.ts` and stands in for credits with the bounds of `lib/support/policy.ts`:

1. **Who.** A signed-in person (`Authorization: Bearer`, verified by Oxy's middleware; a bad token is a
   401, not a downgrade), or a visitor with a **support session**: `POST /support/session` checks a
   Cloudflare Turnstile token with `siteverify` and mints 32 random bytes, stored hashed with a 30 min
   expiry and bound to the tenant, the browser origin and the widget session id. Nothing but the two
   support routes reads it, and it grants nothing else. There is **no bypass**: without the tenant's
   `turnstileSiteKey` (public, in `tenants.ts`) and the server's `TURNSTILE_SECRET_KEY`, verification is
   unavailable, `identity.verification` is `null`, `/support/session` answers 503 and the widget offers
   the human inbox and `support@oxy.so`.
2. **How often.** Burst and daily caps per address **and** per session (or per account), Redis with an
   in-process fallback, never fail-open (`lib/support/rate-limit.ts`).
3. **How much.** Messages, characters, answer tokens, tool steps and user turns per conversation, all per
   audience; the cheapest Kaana power level for everybody.
4. **How much in total.** A daily token budget for the whole tenant. When it is spent the stream says so
   (`alia.error` `support_budget_exhausted`, plus the words in the person's language with
   `support@oxy.so`) and no model is asked; the widget opens the human inbox.
5. **Scope.** The system prompt confines her to Oxy; a separate guard call (`topic-guard.ts`), which
   reads the visitor's words as quoted data under its own instructions, refuses off-topic requests with
   a fixed, translated sentence (`messages.ts`, 15 languages) and counts them per address and session:
   `support.abuse.flag` is logged and `support_audit_logs` gets `abuse_flag` from the third, and from
   the eighth the refusal is given with no model call at all.

The values are in `tenants.ts` (`SupportLimits`, `dailyTokenBudget`, `offTopic`), as code constants;
`tenants.test.ts` pins their shape.

The actor of a signed-in person is `req.user.id`. No body field or tool input names a user.

## What she knows

`lib/support/knowledge.ts` reads the tenant's **knowledge feed** (`SupportTenant.knowledgeApiUrl`,
OxyHQ/website `GET /api/support/knowledge`): every published help article, newsroom article, product,
about and legal page, and a curated `core` about the company, in the visitor's language with an English
fallback per document. Published content only; nothing private is, or could be, in it. The `core`
documents are put in the system prompt, so "what is Oxy?" is answered with no search; the
`support_search_knowledge` tool searches everything else (rarity-weighted, accent-insensitive, core first).

**Sync.** The feed's `GET …/version` changes when any document is published, edited, unpublished or
deleted. A copy is trusted for 30 s, then the version is asked again and the feed re-read only when it
moved, so a publication reaches her in about a minute and an unpublished page leaves just as fast, with
no push channel and no secret. A failed refresh keeps the last good copy for an hour; with none, she
says the knowledge is unavailable and offers a person.

## People, and when

She offers a teammate only when the person asks, when she searched and cannot answer, or for refunds,
account deletion, security, legal and abuse reports; never for a question she can answer and never to ask
a signed-in person who they are. The tool `support_handoff_to_human` opens a ticket with the
conversation attached (a visitor must give an email at that moment).

## Transparency and audit

The widget says it is an AI (EU AI Act, Art. 50), names her, and sends `aiNoticeVersion`; it is recorded
on every turn (`support_audit_logs.action = 'chat_turn'`) and on every ticket. The identity guard and the
prompt make her say what she is, answer from the published content with the page's link, invent no
account or billing data, and hand everything uncertain to a person.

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
