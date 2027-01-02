# Customer support

Oxy's customer support is **Oxana**, a gemie with a person one click away. She is talked to like every
gemie: from the Gemies SDK's dialog, on `/v1`, through the ordinary chat engine. What is particular to
support is who may reach her without an account, and the policy her turns run under
([ADR 0054](./adr/0054-a-support-gemie-answers-people-with-no-account.md)).

One backend serves many products: each is a **tenant** in `lib/support/tenants.ts` (today `oxy`), with its
knowledge feed, its support email, the browser origins a visitor may write from, its bounds and its gemie,
all in code.

## Oxana

She is an ordinary `agents` row (`OXANA_GEMIE_ID`, migration 0216) with one grant, `support:oxy`. That
**operator grant** is what makes a gemie a support gemie. Only a migration can write it
(`domain/capability-grants.ts`), and nothing decides by her id. It gives her two tools and no others:

- `support_search_knowledge`, over the tenant's published knowledge;
- `support_handoff_to_human`, which opens a ticket for a person.

She has no account reads, billing, writes (`SupportTenant.accountTools` is off for Oxy), memory, web or
computer. Her instructions are the engine's identity guard and remit rule plus `lib/support/prompt.ts`.
Her name, character and colour are her account's and her row's, as for every gemie;
`SUPPORT_GEMIE_NAME` is only for where there is no account to ask (limit messages, ticket senders).

**Her account.** The row starts with the placeholder `pending-oxy-account:oxana`. After every rollout
`lib/support/seed.ts` asks Oxy for the handle `oxana`; once it is a `bot` account, the step writes its id
and lists her. It changes nothing when that is already done, or while the account does not exist, and
never fails the deploy. Oxy tells a bot's parent to the account's members only, so `owner_oxy_account_id`
may stay empty, as Alia's is; the step asks again on each deploy until it knows.

## Who may talk to her

- **A signed-in person**, with their Oxy session, like any gemie.
- **A visitor**, with a support session. `POST /support/session` takes a Cloudflare Turnstile token and
  returns an opaque token, valid for 30 minutes and bound to the tenant, the browser origin and the page's
  session id. There is **no bypass**: without the tenant's `turnstileSiteKey` and the server's
  `TURNSTILE_SECRET_KEY` it answers 503, and the page offers the human inbox and `support@oxy.so`.
  The site key is public and lives in `tenants.ts`; the tenant's page renders the challenge with the same
  key. The secret is SSM `/oxy/alia/TURNSTILE_SECRET_KEY`, bound in the API task definition.

The visitor sends `Authorization: Bearer <token>` and `X-Support-Tenant: oxy`, from a page of the tenant
(the `Origin` header is required). `middleware/support-principal.ts` is the only code that reads the
token. It allows these routes and answers 403 `support_route_unsupported` on every other:

| Route | Why |
| --- | --- |
| `GET /v1/agents/:id/profile` | who she is; any other gemie is a 404 |
| `GET /v1/agents/:id/features` | the SDK reads it when a chat opens; every feature is `locked` |
| `POST /v1/conversations/new` | start a conversation with her |
| `GET /v1/conversations` | list the visitor's own conversations |
| `GET /v1/conversations/:id` | read one of them |
| `POST /v1/conversations/:id/read` | mark it read |
| `POST /v1/chat/completions` | talk to her |
| `POST /v1/chat/turns/:id/cancel` | stop an answer |
| `GET /v1/chat/turns/:id/stream` | pick a dropped answer up again |

What the gate leaves on the request is `req.supportPrincipal`, never `req.user`. Its id,
`support-visitor:<random>`, owns the visitor's conversations, so nobody else can read them and a visitor
reads nobody else's. Verifying again makes a new principal. No socket takes the token: a visitor's page has
no realtime.

**How long it is kept.** A visitor's conversation is deleted 24 hours after its last message. By then
nobody can read it: the session lasted 30 minutes. `purge_at` on `conversations` and `messages`
(migrations 0217 and 0218) is the date, a CHECK allows it on a visitor's rows and no other, and the expiry
sweep (`db/expiryTargets.ts`, every 5 minutes) deletes by it. A signed-in person's conversation with Oxana
is an ordinary one, kept until they delete it. A ticket is a separate record for the team, with its own
copy of the conversation, and has no retention rule.

## The guarded entry

Every turn of a support gemie passes `lib/support/guarded-entry.ts`, whoever is asking:

1. **What may be said.** One text message, in a conversation started before with
   `POST /v1/conversations/new`. A model, power level, tools, features, attachments or host context in the
   body are not read. Earlier messages in the body are ignored: the history comes from the database.
2. **How often.** Burst and daily caps per address and per session or account, Redis with an in-process
   fallback, never fail-open (`lib/support/rate-limit.ts`).
3. **How much.** Characters, answer tokens, tool steps and turns per conversation, all per audience, on
   the cheapest Kaana level. The last step may only answer, and the text is cut at a fixed size.
4. **How much in total.** A daily token budget for the tenant, counted on every model request
   (`metered-model.ts`), including answers somebody stopped reading.
5. **Scope.** A separate guard call (`topic-guard.ts`) reads the person's words as quoted data and refuses
   off-topic requests in their language (`messages.ts`, 15 languages). It is told the tenant's own product
   names, read from the knowledge feed (below), so a message that names only a product ("¿Qué es Mention?")
   is the company's and not "another brand"; no list of names lives in this code. Refusals are counted per address and
   session or account: from the third the log and `support_audit_logs` get a flag, and from the eighth no
   model is asked at all.

The values are constants in `tenants.ts`. A turn costs the person nothing, and no memory is read or written.

### The stream

Her answers are the same SSE as every gemie's. Two events are hers:

- `alia.support` `{ kind, conversationId }`: a limit answered instead of a model. `busy` (the day's budget),
  `turnLimit` or `offTopic`. The words, with `support@oxy.so`, are the answer's text.
- `alia.handoff` `{ ticketId, ticketToken, conversationId }`: a ticket was opened.

Refusals before the stream opens are JSON errors: 404 `agent_unavailable` or `conversation_not_found`, 400
`support_text_only`, `no_messages` or `conversation_required`, 413 `message_too_long`, and 429
`support_rate_limited` with `Retry-After`.

Optional body fields: `locale` (else `Accept-Language`), `aiNoticeVersion`, and `clientContext`, the page
the person is on.

## Routes beside the chat

| Route | Who | What |
| --- | --- | --- |
| `POST /support/session` | a visitor, from a tenant's page | Turnstile token in, support session out. |
| `POST /support/handoff` | a person or a visitor | A ticket for a person: `{ ok, ticketId, status: 'open' }`. A visitor leaves a valid `email`; a signed-in person's is their account's. It needs no session, and must be called **without** the visitor's token. |
| `/support/tickets`, `/support/staff`, `/support/inbound-email` | below | The ticket's two sides, and its mail. |

## What she knows

`lib/support/knowledge.ts` reads the tenant's **knowledge feed** (`SupportTenant.knowledgeApiUrl`,
OxyHQ/website `GET /api/support/knowledge`): every published help article, newsroom article, product,
about and legal page, and a curated `core` about the company, in the visitor's language with an English
fallback per document. Published content only; nothing private is, or could be, in it. The `core`
documents are put in the system prompt, so "what is Oxy?" is answered with no search; the
`support_search_knowledge` tool searches everything else (rarity-weighted, accent-insensitive, core first).
The prompt holds whole core documents, the company, the product list and the account first and one per
product after them, up to 14,000 characters and never cut in the middle of one, plus the names of the
tenant's products (`productCatalogue`: the feed's `product` documents and the `core` document of each
product), which are also what the scope guard is told. A product the site adds is known within a version
check, and a retired one is gone as fast.

**Sync.** The feed's `GET …/version` changes when any document is published, edited, unpublished or
deleted. A copy is trusted for 30 s, then the version is asked again and the feed re-read only when it
moved, so a publication reaches her in about a minute and an unpublished page leaves just as fast, with
no push channel and no secret. A failed refresh keeps the last good copy for an hour; with none, she
says the knowledge is unavailable and offers a person.

**Checking a deployed answer.** A visitor's turn needs a human's Turnstile token and there is no bypass, so
the way to see what she says in production is `packages/api/src/scripts/support-eval.ts`
(`dist/scripts/support-eval.js`): an ECS one-shot on the live image, like the production canaries, that runs her
real scope guard, instructions, knowledge tool and the real model over a list of questions, in several
languages, and exits 1 when a question was wrongly refused or answered, or an answer says "open source",
"ad-free" or names another company called Mention. It needs no database and writes nothing.

## People, and when

She offers a teammate only when the person asks, when she searched and cannot answer, or for refunds,
account deletion, security, legal and abuse reports; never for a question she can answer and never to ask
a signed-in person who they are. The tool `support_handoff_to_human` opens a ticket with the
conversation attached (a visitor must give an email at that moment).

## Transparency and audit

The dialog says it is an AI (EU AI Act, Art. 50) and names her. Every turn is audited
(`support_audit_logs.action = 'chat_turn'`) with how that was disclosed: `client_notice` with its
`aiNoticeVersion` when the page sends one, `identity_guard` when it does not, because the engine's guard is
in every prompt. Tickets keep the notice version too. The identity guard and the prompt make her say what
she is, answer from the published content with the page's link, invent no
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
| `POST …/reply` | A staff reply: the customer sees it in the chat and by email. Sets the ticket `pending`, takes it if nobody had. |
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
the person is `identity: "account"` (opened in a signed-in chat) or `"unverified"` (a
visitor's typed address, or any email), and the inbox must make that visible next to the form.
Gemies executes nothing: the refund is made in Peable/Stripe and the deletion in Oxy, by a person.

## The customer's way back

`lib/support/ticket-access.ts` decides who is a ticket's customer, and every refusal is the same 404:

- a **signed-in** person reaches the tickets whose `user_id` is their verified account (and
  `GET /support/tickets` lists their open ones, so another device finds them);
- a **visitor** reaches the one ticket whose secret they were handed when they asked for a person
  (`ticketToken` in the handoff answer and in the chat stream's `alia.handoff` event, 32 random bytes,
  stored only as a SHA-256). The page's session id opens nothing: it travels in every body and audit
  row;
- a ticket opened **by email** has neither and is unreachable from the chat.

`listCustomerMessages` never selects an internal note or a system line and the customer's view
(`customerMessage`) carries no staff ids. A follow-up reopens a `pending`/`resolved` ticket and is
refused (409) on a `closed` one, so the chat asks for a new conversation.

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
  `user_id`, never attaches by address alone to a conversation, and email tickets are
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
