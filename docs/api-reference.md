# Alia API reference

Base URL: `https://api.gemies.ai` (`https://api.alia.onl` still answers while it is retired)

This is the HTTP surface of **Alia's product API** — permanent under
[ADR 0010](./adr/0010-alia-keeps-a-product-api-credentials-come-from-oxy-console.md),
which amends the sunset [ADR 0004](./adr/0004-product-endpoints-versus-generic-inference-endpoints.md)
§3 had attached to `/v1/*`. It is not a generic inference API: for raw model access use
Kaana through Oxy (`api.oxy.so/v1`); for the assistant — conversations, memory, agents,
tools, research and the `alia.*` stream events — use this one. Keys for either come from
Oxy Console. The page is organised by mount, because one handler sits behind two:

- **[The Alia product runtime](#the-alia-product-runtime)** — everything the app,
  the CLI call. Alia owns it and keeps owning it. `@gemies/sdk` is written
  against it too, but its transport still enters through `/v1/chat/completions`, for the
  CORS reason under [Chat](#chat).
- **[The `/v1/*` mount](#the-product-api-under-its-openai-compatible-shape-v1)** — `api.alia.onl/v1/*`,
  the OpenAI-shaped entry to the same runtime, with public CORS. The section below still
  carries ADR 0004's window text and is read with ADR 0010's amendment: the routes are
  frozen at their current list, not removed.
- **[Already removed](#already-removed-410-gone)** — two endpoints returning `410 Gone`, and the routes deleted outright by the clean cut.

Routes are mounted in `packages/api/src/index.ts:221` through `:257`.

## Authentication

| Credential | Where it works |
|---|---|
| `Authorization: Bearer <session-token>` | Everywhere. Issued by Oxy, verified by `packages/api/src/middleware/auth.ts` |
| `Authorization: Bearer alia_sk_<key>` | **Nowhere.** Retired: refused `401 credential_retired` — see [developer access](./developers-portal.md) |
| Oxy Console application key (`oxy_sk_*`) | **Not yet.** It is not a JWT, so `oxy.auth()` in `@oxy.so/core` refuses it `401 INVALID_TOKEN_FORMAT`; the lane is built in the Oxy API first (OxyHQ/oxy#972), then `@oxy.so/core/server`, then adopted here — ADR 0010 § 2 |
| Oxy service token | `/internal/trigger` via `oxyServiceAuth`; `/alia/chat` and `/v1/*` through `authenticateTokenOrApiKey` only when `X-Oxy-User-Id` names an exact grant-verified delegation |
| `X-Oxy-App-Assertion` (beside a session token) | Not a credential. The Oxy-signed proof of which Oxy app the request comes from (Oxy ADR 0045), sent by the SDK; Alia reads the surface from it to decide whether an app-confined agent opens — see [agents](./agents.md#where-an-agent-opens-is-oxys-adr-0021) |
| `x-channel-bot-secret` + `x-oxy-user-id` | Registered channel bots. Validated by `authenticateChannelBotSecret` (`packages/api/src/middleware/auth.ts`), which `authenticateTokenOrApiKey` dispatches to — so it works on `/alia/chat` as well as `/v1/*`. `routes/v1.ts:35` holds a second, pre-auth copy that matches against `listChannels()` rather than `getConfiguredChannels()` |

A delegated service request (`X-Oxy-User-Id`) is verified by Alia's ONE Oxy
client (`lib/oxy.ts`), which also verifies inbound user tokens and proves Alia's
own workload: the SDK checks the acting-as grant
through a service-to-service endpoint and must present the verifier's own service
token to reach it. With no credential it threw, cached a negative answer and
refused every delegated user with `403 SERVICE_ACTING_AS_UNAUTHORIZED` — a valid
grant included. A deployment that somehow holds no identity now answers
`503 SERVICE_AUTHORITY_UNAVAILABLE` instead of blaming the caller's grant;
being able to mint an Oxy service token — from a credential pair, or by
attesting the ECS task role under oxy ADR 0026 — is a boot requirement, so a
serving process always can.

`POST /alia/chat` and `/v1/*` are both mounted with `authenticateTokenOrApiKey`
(`packages/api/src/routes/chat.ts`, `routes/v1.ts:59`) plus the same per-key rate limit
(`:62`). `POST /alia/chat` carried `optionalAuth` until #139 workstream 6, which meant an
unauthenticated caller reached the same inference handler with no credit reservation while
`/v1/chat/completions` refused the identical request with 401; the two surfaces now share
one session model. `GET /alia/chat` is a status banner and stays public.

---

## The Alia product runtime

Alia owns conversations, memory and the context graph, agents, tools and
tool execution and the R0–R3 risk policy, deep research, background tasks,
notifications behaviour, and product entitlements. None of it moves to
Kaana.

### Chat

**`POST /alia/chat`** — the product runtime. Same handler as `/v1/chat/completions`
(`packages/api/src/routes/chat.ts` dispatches to `handleChatCompletions`) and, since #139
workstream 6, the same authentication. Every remaining difference between the two surfaces
is enumerated in `packages/api/src/routes/__tests__/v1-compatibility-surface.test.ts`.

Minimal request:

```json
{
  "model": "acme/chat-large",
  "messages": [{ "role": "user", "content": "Prepare my meeting with Sarah" }],
  "stream": true
}
```

`model` is a power level (`auto`, `instant`, `medium`, `high`, `xhigh`, `pro`, `ultra`
— Oxy picks the model of that level), a `<publisher>/<model>` from
[`GET /catalogue`](#get-catalogue), a `local/<runtime>/<model>` served by the caller's
own device, or absent for `auto`. Any other value — including the retired `mode:*` and `route:*`
spellings — is refused `400` with `code: "model_not_found"` and `param: "model"`.

Product extras: `conversationId`, `reasoningEffort` (`low` | `medium` | `high`, accepted
with any power level, and with a model only when the model lists that level in `reasoningEfforts`, else `400`
`invalid_reasoning_effort`; forwarded to Oxy as `reasoning: { effort }`), `surface`
(`chat`, default `chat` — selects the system prompt, never the
model), `responseMode: "voice"`, `deepResearch`, `tools`, `host` (the embedding app's UI
effects, [Embedding an agent](./agent-embedding.md) §2, including tools that `awaitsResult`),
`turnId` ([explicit Stop](./explicit-chat-stop.md)), `personalization: false` (no memory read,
recalled or written for this turn; [Embedding an agent](./agent-embedding.md) §2), `tool_choice: "none"`
(no tool is offered; `"auto"` is the default),
`stream_options.include_usage`.

**`POST /v1/chat/turns/:turnId/cancel`** stops a turn ([explicit Stop](./explicit-chat-stop.md)).
**`GET /v1/chat/turns/:turnId/stream?cursor=N&conversationId=…&assistantMessageId=…`** picks a
dropped chat stream up after frame `N` ([Resuming a stream](./chat-runtime.mdx#resuming-a-stream)).
**`POST /v1/chat/turns/:turnId/host-results`** answers an awaited host action of that turn,
`{ toolCallId, outcome, detail?, result? }` (`result` may be an image,
`{ type: "image", mediaType, data, text? }`), under the same authentication and authority
binding ([Embedding an agent](./agent-embedding.md) §2).

**`GET /alia/chat`** returns a service status object, not a completion.

**Browser origins.** `/alia/chat` takes the internal CORS policy — the exact-origin
allowlist in `packages/api/src/lib/cors-origins.ts` plus `WEB_URL`, mounted in
`packages/api/src/index.ts` for every path that is not `/v1` — so a preflight from
`https://alia.onl` or `https://console.alia.onl` is answered with that origin and
credentials, one from a loopback dev origin the same, and one from any other origin gets
no `access-control-allow-origin` at all. `/v1/*` answers `*` instead. A request with no
`Origin` header — a server, a native app, `curl` — is never subject to either. The policy
is pinned by `packages/api/src/middleware/__tests__/chat-origin-policy.test.ts`. That is why
`@gemies/sdk`, embedded by every Oxy app on its own web origin, speaks only to `/v1`
(`POST /v1/chat/completions`, `/v1/conversations`, `/v1/agents`, `/v1/shared`): the same handler
and the same router, on the surface any origin may read. `/v1/conversations` and `/v1/agents`
admit a person's session alone; `/v1/shared/:token` admits anyone holding the link.

The SSE contract, with each event's emitting line and exact payload fields, is in
[the chat runtime page](./chat-runtime.mdx). Two corrections worth carrying here, because
earlier revisions of this page had both wrong:

- `alia.plan_preview` carries `eventVersion`, `planId` and `steps`. It does **not** carry
  `intent` or `confidence`.
- An outgoing draft reports `awaiting_approval` in `alia.tool_result`. The
  approval API exposes the saved draft and its current status.

### Conversations, memory and context

| Mount | Owner module |
|---|---|
| `/conversations` | `routes/conversations.ts` |
| `/v1/conversations` | `routes/conversations.ts` (the same router, mounted in `routes/v1.ts` behind a person's session only; the SDK's door) |
| `/v1/shared` | `routes/shared.ts` — `GET /v1/shared/:token`, a shared conversation, no auth |
| `/memory` | `routes/memory.ts` |
| `/library` | `routes/library.ts` |
| `/writing-style` | `routes/writing-style.ts` |
| `/suggestions` | `routes/suggestions.ts` |

The conversation routes an embedding app uses ([agent-embedding.md](./agent-embedding.md) §6):

| Route | Purpose |
|---|---|
| `GET /conversations?agentId=<id>&app=<slug>` | The person's conversations, narrowed to one agent, one app or both (`docs/agent-embedding.md` §6), newest first, with the usual `limit`/`cursor` |
| `GET /conversations?kind=gemies` | The conversations the person's gemies have with each other (ADR 0042), one per pair, each with `kind: "gemies"` and both gemies in `members`. The default listing (`kind=person`) never includes them. `GET /conversations/:id` carries `kind` (and `members` for one between gemies); a turn, a save or a reaction in one answers `403 { error: { code: "conversation_between_gemies" } }` |
| `POST /conversations/:id/share` | `{ "ttlHours": 1..168 }` → `201 { token, expiresAt }`. One link per conversation: sharing again replaces it. Only the SHA-256 of the token is stored (`conversation_shares`) |
| `DELETE /conversations/:id/share` | Revokes the link; `404` when there is none. Deleting the conversation revokes it too |
| `GET /conversations/collections` | The person's folders and projects with their conversations, and their pinned and favourite conversations: `{ collections, pinned, favorites }` ([Realtime](./realtime.mdx#collections-folders-projects-pins-and-favourites)) |
| `POST /conversations/collections` | `{ kind: "folder" \| "project", name, description?, icon?, color? }` → `201 { id, …snapshot }`; `409 collection_limit` past 200 |
| `PATCH`/`DELETE /conversations/collections/:collectionId` | Edit (`name`, `description`, `icon`, `color`, `isFavorite`, `isExpanded`) or delete one; answers the snapshot; `404` when it is not theirs |
| `PUT`/`DELETE /conversations/collections/:collectionId/conversations/:conversationId` | File a conversation in it or take it out; answers the snapshot |
| `POST /conversations/collections/import` | `{ pinned, favorites, folders, projects }` from a device's old local storage, merged by name; answers the snapshot |
| `PATCH /conversations/:id` | `{ pinned?, favorite? }`: the conversation's own marks, which never move it in the list; answers the snapshot |
| `POST /conversations/:id/read` | The person has seen it: `unreadCount` goes to `0` on every surface (a `conversation` frame, [Realtime](./realtime.mdx)); `updatedAt` does not move. `404` for a conversation that is not theirs |
| `GET /v1/shared/:token` | No auth, `X-Robots-Tag: noindex`, `Cache-Control: no-store`, 60 reads per minute per link. `{ title, agent?, messages: [{ role, content, agent?, artifacts? }], expiresAt }` — text, images, who spoke and the canvas artifacts Alia drew (`artifacts: [{ id, type, title, data }]`, owner 2026-10-27); never another tool's input or output, a document or the system prompt (`lib/shared-conversation.ts`). Unknown, expired and revoked are the same `404` |
| `POST /suggestions/welcome` | `{ count?, agentId?, clientContext? }`. With `agentId`, that agent's starters (`404` for one the caller may not use); without, Alia's pool with the suggestions `clientContext` names first |

### Action approvals

Only a gemie's owner can read or change its setting through an interactive
session. `GET /agents/:id/action-approvals` returns `{ "enabled": false }` by
default. `PATCH /agents/:id/action-approvals` takes the same object with the
desired boolean. The API returns 404 for another owner's gemie.

These routes require the owner's Oxy user session. Decision requests are
idempotent and return the current approval. The decision body is empty.

| Route | Purpose |
|---|---|
| `GET /v1/action-approvals` | List pending drafts. Supply `conversationId` to include resolved cards in that conversation. |
| `GET /v1/action-approvals/:id` | Read one draft and its current state. |
| `POST /v1/action-approvals/:id/approve` | Allow one dispatch of the saved draft. |
| `POST /v1/action-approvals/:id/reject` | Close the draft permanently. |

### Calls

`/calls` is the person's view of their gemies' calls: list, read, transcript, decline, hang up,
approve a phone call, and verify the number to call from. `/webhooks/twilio/*` takes Twilio's signed
callbacks. The routes, the realtime `call` frames, the voice session that answers a call, states and
errors are in [Calls](./calls-api.md).

### Agents and execution

| Mount | Owner module |
|---|---|
| `/agents` | `routes/agents.ts` |
| `/skills` | `routes/skills.ts` |
| `/tools` | `routes/tools-proxy.ts`, proxied to the integrations service |
| `/mcp` | `routes/mcp.ts` |

The actor-model routes under `/agents` ([actors](./actors.mdx)):

Own app settings routes (`oxy-apps`, `requester-apps`) are retired by ADR0022.
Own tools use the requester account and live catalogue, without per-app consent.

| Route | Purpose |
|---|---|
| `GET\|DELETE /agents/:id/memory`, `PATCH\|DELETE /agents/:id/memory/:memoryId` | What the agent remembers about the caller (`routes/agents/memory.ts`, [memory](./memory-system.md#each-gemies-memory-of-the-person)) |
| `/agents/:id/computer/*` | The live view of the agent's computer: status, files, receipts, browser screenshot and take-over (`routes/agents/computer.ts`) |
| `PATCH /agents/:id` with `name`, `color` | Who the gemie is, written where its identity lives: a gemie with no Oxy account keeps both on its row; an Oxy gemie's name is renamed on its account, and its colour is its account's (`400` here). A gemie with no Oxy account is never published or public (`400`) — [ADR 0036](./adr/0036-external-agents-have-no-oxy-account.md) |
| `PATCH /agents/:id` with `starters`, `featureGates` | The empty chat's starters (`[{ title, prompt }]`, at most 6) and the agent's feature gates (`attachments.documents`, `attachments.images`, `deep_research`, `power_level.pro`, `power_level.ultra`), each checked against the app's live catalogue before it is saved (`400` for an undeclared feature, `503` when the catalogues cannot be read) — [agents](./agents.md#feature-gates) |
| `PATCH /agents/:id` with `primaryTools`, `GET /agents/:id/primary-tool-options` | The app tools active from the first step of every turn the agent leads (`<appId>:<tool>`, at most 12), checked against the live catalogues (`400` for a tool no catalogue offers agents, `503` when they cannot be read); the options are the tools of every app the agent reaches — [agents](./agents.md#primary-tools) |
| `GET /v1/agents/:id/profile` | The lead participant an embedding app draws: `{ id, name, handle, character, color, description, greeting, starters, access, features: [{ key, gated }] }` (`routes/v1/agents.ts`); `404` for any agent the person may not use |
| `GET /v1/agents/:id/features` | `{ features: [{ key, state: 'available' \| 'locked', remaining? }] }`, asked of the app behind each gate under the person's own lane; `503 feature_check_unavailable` when an app cannot answer |

### External agents

A coding-agent CLI on the person's own computer (Claude Code, Codex, OpenCode) served to Gemies as
one of their gemies ([ADR 0030](./adr/0030-external-agents.md)). The app's routes take the person's
Oxy session (`authenticateToken`); the daemon's take none: the pairing code, then the agent's own
credential, authorise it ([ADR 0038](./adr/0038-external-agents-connect-with-their-own-credential.md)).

| Route | Purpose |
|---|---|
| `POST /agents/external/pair` | Mint a single-use code (`XXXX-XXXX-XXXX-XXXX`, 10 minutes) and the text to paste into the agent. Body `{ locale?: 'en' \| 'es', agentId? }`; with `agentId`, a live external agent of the caller's (else 404), the code reconnects that agent. Answers `{ code, expiresAt, prompt }`; 429 above five codes a minute. |
| `POST /agents/external/redeem` | **No session.** The daemon trades a code for its agent's credential. Body `{ code, cli: 'claude' \| 'codex' \| 'opencode', hostName }`. A new code creates a private, unlisted gemie with no Oxy account (`identity: 'local'`, [ADR 0036](./adr/0036-external-agents-have-no-oxy-account.md)) and its link, for the account that minted the code; a reconnect code points the agent's link at this machine and cuts off the previous credential. Answers `{ agentId, name, cli, credential }` (`gxa_…`, returned once, stored hashed); 400 `invalid_or_expired_code` for an unknown, used or expired code; 429 above ten attempts a minute per address. |
| `GET /agents/external` | The person's external agents with `online` presence (any instance, through Redis). `GET /agents/me` also marks them: `external: { cli, online }`. |
| `DELETE /agents/external/:agentId` | Revoke: the link dies with its credential, the daemon is disconnected and the agent is deleted. |
| `WS /ws/external-agent` | The daemon's socket. First frame `{ type: 'auth', agentId, credential }`; then `turn` frames down and `delta` / `end` / `error` frames back. Refusals: `unknown_agent` (no live link: the daemon forgets it), `invalid_credential` (another credential replaced it). A link paired before ADR 0038 still takes its owner's Oxy session as `token` until it is reconnected. |
| `POST /mcp/agents/:agentId` | **The agent's credential as `Authorization: Bearer`.** Its gemie's granted tools as a remote MCP server (Streamable HTTP, stateless, JSON responses): `initialize`, `tools/list`, `tools/call`. Built by the one assembler for the owner, with no Oxy session and no credit reservation; every call is governed (R3 never runs) and recorded in `external_agent_tool_calls`. 401 for any other credential or a revoked agent; 405 for GET; 429 above 120 requests a minute per agent ([ADR 0039](./adr/0039-external-agents-reach-their-tools-over-mcp.md)). |

### Structured automations

`/automations` is the only control plane for proactive work. It stores explicit actors,
resources, actions, data flow and autonomy, and is the only source read by the elected
scheduler. The legacy `/triggers` routes were deleted with their tables.

| Route | Purpose |
|---|---|
| `GET /automations` | List structured definitions |
| `POST /automations` | Create an observe/execute definition and receipt |
| `PATCH /automations/:id` | Edit objective, trigger, actor assignment, resources, data flow, autonomy, limits, or enabled state; execution authority is revalidated |
| `DELETE /automations/:id` | Stop it |
| `POST /automations/:id/run` | Run a manual definition with an `Idempotency-Key` |
| `GET /automations/runs` | List decision and execution history |
| `GET /automations/runs/:runId/steps` | List correlated steps for an owned run |

### Webhooks and events

**`POST /webhooks/oxy`** — normalized Oxy application events
(`routes/oxy-service-events.ts`). The publisher authenticates with an Oxy service bearer,
must own the signed capability catalog for the declared app and may publish only event
types in that catalog. The route enforces app/account/resource consistency, claims each
`(appId, eventId)` once and dispatches matching structured automations. The former
per-service HMAC route, `POST /webhooks/oxy/:serviceId`, returns `410 Gone`.

**`/webhooks`** — channel bot inbound (`routes/webhooks.ts`) plus the CrowdSource webhook
routes mounted at `packages/api/src/index.ts:194`.

**`POST /webhooks/telegram/:botId`** — every Telegram bot's webhook (ADR 0037): the shared Gemies
bot and each gemie's own. Relayed untouched to the private integrations process, which checks
Telegram's `secret_token`, stores the update and answers; its status is Telegram's.

**`/agents/:id/telegram-bot`** — a gemie's own Telegram bot, for whoever may act as the gemie:
`GET` (the bot, or `null`, with Telegram's live view of it and `profileSyncError`, the last failure
to give it the gemie's profile, while it is still behind), `PUT { token, ownerPaysAgentTurns }`
(connect or replace), `PATCH { groupReplies?, ownerPaysAgentTurns?, retryProfileSync? }`
(`ownerPaysAgentTurns` only by the person who connected it; `retryProfileSync: true` retries after a
failure) and `DELETE`. The bot's name, description and photo follow the gemie by themselves: every
`PATCH /agents/:id` that changes its name, colour, look, tagline or description updates the bot
after a short debounce (ADR 0037). Its `personLinked` says whether that person linked their own
Telegram to it.

**`/agents/:id/telegram-bot/link`** — only for the person who connected the bot (ADR 0037,
amendment): `POST` answers `{ url, expiresAt }`, a one-time `t.me/<bot>?start=<code>` link
(15 minutes) that binds the Telegram account that opens it; `DELETE` unlinks it. No Oxy task: the
link is how the gemie knows the person (Oxy ADR 0066).

**`/channel-bots/telegram`** and **`POST /channel-accounts/session`** — called by the integrations
workload only: the gemies' bots it speaks as and a bot's turn (`{ reply }`, or `personTurn` when the
bot's person wrote, which it runs through `/alia/chat` as the `gemie_bot` channel identity), and a
connected account's session that moved.

**`POST /internal/trigger`** — autonomous processing for internal Oxy services
(`routes/internal.ts:123`). Oxy service tokens only, user delegation via the
`X-Oxy-User-Id` header, no credits charged.

### Notifications

| Route | Purpose |
|---|---|
| `GET /notifications` | Paginated list. `status` (`pending \| sent \| read \| dismissed`), `type`, `limit` (default 30, max 100), `offset` |
| `GET /notifications/unread-count` | `{ count: number }` |
| `PATCH /notifications/:id/read` | Mark one read |
| `POST /notifications/read-all` | Mark all read |
| `PATCH /notifications/:id/dismiss` | Dismiss one |
| `POST /notifications/push-token` | Register an Expo push token. Body `{ token, platform?, deviceId? }` |
| `DELETE /notifications/push-token` | Deactivate one. Body `{ token }` |
| `GET /notifications/vapid-public-key` | VAPID public key. **No auth required** |
| `POST /notifications/web-push-subscription` | Register a browser subscription. Body `{ endpoint, keys: { p256dh, auth } }` |
| `DELETE /notifications/web-push-subscription` | Deactivate one. Body `{ endpoint }` |
| `GET /notifications/email-alerts` | "Avísame de emails importantes", per actor (Alia and each owned agent) |
| `PUT /notifications/email-alerts` | Body `{ agentId: string \| null, enabled: boolean }`; `null` names no gemie, so it is the default gemie's (Alia's); the answer names the gemie by its id; an agent's switch is its owner's alone |

**Socket.IO.** One connection per signed-in client at the API origin, authenticated with the
person's token: it is joined to the account's room on connect and every change arrives as `rt`
(`notification` among them), with catch-up after a reconnect. [Realtime](./realtime.mdx).

### Catalogue and analytics

| Route | Purpose |
|---|---|
| `GET /catalogue` | The models a chat can use, from Oxy's catalogue, with the caller's default and the featured ids (`routes/catalogue.ts`) |
| `/analytics` | Product analytics |
| `/audit`, `/reports` | Audit trail and user reports |

### Health

| Route | What it answers |
|---|---|
| `GET /health/live` | "Is this process running." Deliberately unconditional — it consults no dependency |
| `GET /health/ready` | "Can this task serve traffic." Issues a real `select 1` against Postgres (`routes/health.ts:59`) |
| `GET /health` | Detailed snapshot, cached for 10 seconds |

Postgres is the only dependency a readiness answer turns on.

### Moving to Oxy

One mount is in the product runtime today and is Oxy's under the ADRs (the other,
`/developer`, was deleted with the `alia_sk_*` keys — see
[developer access](./developers-portal.md)):

- **`/billing`** — Stripe checkout, subscriptions and the financial record. ADR 0005 keeps
  entitlements in Alia as a low-latency read model and moves balances, payments, invoices,
  transactions and the ledger to Oxy. `/credits` stays as an entitlement read.
  Workstream 12 of #139.

---

## The product API under its OpenAI-compatible shape (`/v1/*`)

[ADR 0010](./adr/0010-alia-keeps-a-product-api-credentials-come-from-oxy-console.md)
records the decision: `api.alia.onl/v1/*` is Alia's **permanent** product API under an
OpenAI-compatible request shape — the same handler as `/alia/chat` — authenticating
through Oxy, issuing no Alia credentials of its own and settling no provider billing in
Alia. It does not sunset; what retired is the `alia_sk_*` credential path, which is gone.
ADR 0004 §3, which read this surface as a bounded compatibility window, is amended
by ADR 0010.

Routes mounted in `packages/api/src/routes/v1.ts`:

| Route | Mount | Auth |
|---|---|---|
| `GET /v1/` | `:20` | none |
| `GET /v1/models`, `GET /v1/models/:modelId` | `:28` | none — mounted ahead of the auth middleware |
| `GET /v1/me` | `:68` | Oxy session or service token |
| `POST /v1/chat/completions` | `:127` | Oxy session or service token |
| `POST /v1/chat/turns/:turnId/cancel`, `GET /v1/chat/turns/:turnId/stream`, `POST /v1/chat/turns/:turnId/host-results` | `routes/v1.ts` | a person's session (or app-only credential for cancel), bound to the turn's authority |
| `/v1/responses` | `:130` | Oxy session or service token |
| `/v1/audio` | `:136` | Oxy session or service token |
| `/v1/images` | `:139` | Oxy session or service token |
| `/v1/conversations` | `routes/v1.ts` | a person's session only |
| `/v1/agents` | `routes/v1.ts` | a person's session only |
| `GET /v1/shared/:token` | `routes/v1.ts`, ahead of the auth middleware | none: the link is the authority |

**What still works.** These routes are served with their existing request and response
shapes. Product `alia.*` SSE events may still appear on them, because this surface is the
product runtime under an older name.

**What does not.** The surface gains no new model, and a new route only as a deliberate,
reviewed edit of the list `routes/__tests__/v1-compatibility-surface.test.ts` freezes (ADR
0010): the conversations, and the agent-embedding routes of ADR 0020, came in that way.

**Removal gate, per route.** A measurement over `api_key_usage` filtered to that
`endpoint`, across a window shorter than the 90-day retention and covering at least one
full monthly billing cycle, showing zero external requests — with a positive control on a
route known to be live over the same window. *Or* an enumeration showing every known
consumer has migrated. Plus a documented replacement: either the equivalent
`api.oxy.so/v1` route is live, or the capability is explicitly recorded as not carried
forward. Route-by-route is deliberate, because gating the whole surface on its
least-migrated route keeps the rest alive for no reason.

**Deprecation signal.** `Deprecation` and `Sunset` headers with a `Link` to the migration
documentation, plus `alia.deprecation` on streaming responses — for **this surface**, none
of the three is emitted, and emitting them is a prerequisite for starting this clock.

The alias deprecation of path (a) is a different subject that happens to be visible here:
its middleware is mounted app-wide, so a `/v1/*` request naming one of the thirteen
`alia-*` identifiers already carries `Deprecation` and `Link`, and a streaming one carries
`alia.deprecation`. That says the alias is deprecated, not the surface. Whether the surface
signal is per-route or blanket across `/v1/*` is an open question owned by workstream 6.

The clock owner is the owner of workstream 6, recorded on the epic.

### `GET /v1/models`

The same list as [`GET /catalogue`](#get-catalogue), in the OpenAI shape:

```json
{
  "object": "list",
  "data": [
    { "id": "acme/chat-large", "object": "model", "created": 1754006400, "owned_by": "acme" }
  ]
}
```

`owned_by` is the publisher id. Alia publishes no models of its own; every entry is a real
model from Oxy's catalogue, and the `alia/*` publisher namespace stays reserved and empty
(ADR 0002).

### `GET /catalogue`

The models Alia's chat can use: Oxy's catalogue (`OxyInferenceClient.listModels()`),
cached for five minutes and filtered to text in, text out and tool calls supported.

```json
{
  "object": "list",
  "defaultModelId": "acme/chat-large",
  "featuredIds": ["acme/chat-large", "example/reasoner-2"],
  "data": [
    {
      "id": "acme/chat-large",
      "object": "model",
      "name": "Chat Large",
      "publisher": { "id": "acme", "name": "Acme" },
      "description": null,
      "contextWindow": 131072,
      "maxOutput": 16384,
      "inputModalities": ["text", "image"],
      "outputModalities": ["text"],
      "tools": true,
      "reasoningEfforts": ["low", "medium", "high"],
      "pricing": { "inputPerMTok": "0.15", "outputPerMTok": "0.60" },
      "releasedAt": "2026-08-01",
      "featured": true
    }
  ]
}
```

- `id` is what a chat request sends as `model`.
- `description`, `contextWindow`, `maxOutput`, `pricing` and `releasedAt` are `null` when
  the catalogue does not carry them. `pricing` is USD per million tokens, as decimal strings.
- `reasoningEfforts` lists the levels `reasoningEffort` may take for that model; `[]` means
  the model takes none.
- `defaultModelId` is the caller's default: the model they last used, else the most-used
  featured model, else the cheapest featured model. `featuredIds` is the newest model of
  each publisher, ranked by Alia's usage over the last 30 days, recomputed daily.
- Every plan can use every model; plans differ only in credits.

`publisher` names who released the model. The operator serving a deployment and deployment
ids appear nowhere in this response. `GET /catalogue/modes` no longer exists
([ADR 0012](./adr/0012-alia-uses-real-models.md)).

---

## Already removed (`410 Gone`)

Two endpoints answer `410` with a message naming the replacement. There is no
compatibility shim.

| Endpoint | Handler | Message |
|---|---|---|
| `POST /v1/resolve-model` | `routes/v1.ts:121` | The message names the replacement: `/v1/chat/completions`. |
| `POST /v1/report-usage` | `routes/v1.ts:120` | "Usage is tracked automatically by Alia runtime." |

**Deleted outright (`404`)** by the owner's clean cut, with no `410` stub: every
`/developer/*` route, the
`/auth/token` refusal, every
`/triggers/*` route, `GET /agents/:id/reports`, `GET /agents/:id/routing-logs`,
`GET /agents/:id/routing-stats`, `GET /external-models*` and
`GET`/`DELETE /api/sessions/:conversationId`.

The agent clean cut removed two more. `POST /agents/:id/hire` refused with `503`
for its whole life in production — it required a sandbox or a local browser, and
the runtime image has neither — and no client called it; an explicit goal,
`POST /agents/threads/:threadId/goals`, is the only paid hire. `GET /agents/health`
reported that same `shell: false, browser: false` and went with it.

---

## Error contract

- User-facing errors pass through `sanitizeMessage()`
  (`packages/api/src/lib/errors/sanitize.ts`). It applies two rules. The first is
  absolute and holds on every surface: no credential, no internal endpoint, and no raw
  upstream error body — which includes the upstream error-code vocabulary
  (`overloaded_error` names one operator as surely as the word does). The second conceals upstream operator names and model ids, and is
  scoped to the product surface.
- The concealment half is a product decision and best-effort by construction: it matches
  identifiers — a proper noun, or a `/ . - _ =` joined token — and leaves ordinary prose
  alone. It is not a security control, and nothing should be designed as if it were.
- A value the CALLER sent is echoed back readable. `"acme/unknown" is not an available model`
  discloses nothing about Alia's routing, so it takes `redactUnsafeDetail()` — the
  absolute half alone.
- Product responses carry canonical `<publisher>/<model>` identifiers; model and publisher
  names are shown. See [models in Alia](./model-abstraction.mdx) for what stays concealed
  (the serving operator and deployment ids).

## Open questions

- **Whether `Deprecation` and `Sunset` are emitted per-route or blanket across `/v1/*`.**
  Per-route measurement is decided; per-route headers are not. *Owner: workstream 6 owner.*
- ~~**Whether `/v1/shows` belongs to the compatibility window at all.**~~ ANSWERED, in
  #327: it does not. The workstream 1 inventory had already assigned all five routes
  `"proposedOwner": "alia"` and `"targetPath": "keep-alia-product"`, so they moved to
  `/shows` beside `/conversations`, `/skills` and `/agents`. This surface is fifteen
  routes, and it lost five without gaining any. `/shows` itself went later with podcast
  generation, which belongs to Syra (reached through the Syra connector).
