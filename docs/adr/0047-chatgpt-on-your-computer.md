# 47. ChatGPT on your computer: a person's own ChatGPT plan answers their own turns

Status: Proposed (behind `GEMIES_CHATGPT_RELAY_ENABLED`, default off)

Date: 2026-12-03

## Context

[ADR 0007](./0007-a-users-own-machine-as-an-inference-runtime.md) lets a person's own machine answer a
turn (`local/…`, a socket their browser holds open). [ADR 0030](./0030-external-agents.md) and
[ADR 0038](./0038-external-agents-connect-with-their-own-credential.md) let a daemon on their computer
connect to Gemies with its own credential and serve turns. OpenAI's "Sign in with ChatGPT" (SIWC) token
sharing for open-source software lets a program the person runs on their own computer call the
Responses API with the person's own ChatGPT plan (scope `chatgpt.tokens.use.direct`), including the
free plan. Gemies cannot do that from its servers: the tokens would live in a hosted service, which
OpenAI treats as a different, partner-only case.

`AGENTS.md` forbids provider adapters, key pools and routing tables in `packages/api`: inference
belongs to Kaana. This is the same exception as ADR 0007: Kaana cannot reach the person's computer, and
this holds no credential of ours.

## Decision

1. **`chatgpt` is a new CLI kind of the existing external connection**, not a gemie. It reuses the
   pairing code, the `gxa_` credential, `/ws/external-agent`, presence and the daemon (`@gemies/cli`,
   `gemies connect <code> --cli chatgpt`). Its link row has no `agents` row: it cannot be chosen as a
   gemie, joined to a room, or reached by `agent-turn`. Settings shows it as "ChatGPT (your computer)".
2. **The daemon signs in with ChatGPT locally** (loopback OAuth with PKCE; client id issued by SIWC,
   saved locally). Tokens live in a 0600 file on that computer and go only to `auth.openai.com` and
   `api.openai.com`: never to Gemies, never to a log.
3. **Consent is explicit and revocable, on both sides.** `connect` asks (plain text: what runs, only your
   own turns, revocable); the daemon stores `version` + time locally; the server records it on the link
   (`chatgpt_consent_*`). The Settings card toggles it. The daemon serves a turn only when its local
   consent is active AND the server last said consent is active; the server routes only when consent is
   active.
4. **A turn is routed to the daemon iff** the flag is on, the person selected `computer/chatgpt`, the
   turn is that person's own interactive turn in their own one-to-one chat (their own session; never a
   channel, shared bot reply, another participant's message, a group room, an automation or schedule, an
   inbox wake, a nested `agent-turn`, a voice call or a service/machine caller), the daemon is connected
   and consent is active. Anything else never reaches it. The daemon re-checks `origin === 'owner-dm'`
   and `userId === the paired owner`, locally.
5. **It is text-only** in this first version (no tools, no attachments: a turn that carries one is
   answered by the Gemies model, which is also why a routed turn has its tools off): the daemon gets Gemies' system prompt and the conversation
   as `instructions` + `input`, and returns text. The model is the person's: the daemon picks from
   `GET /v1/models` (`visibility: list`). No tools run through it.
6. **Fallback, unlike local runtimes.** Offline, revoked, refused or failed before the first token: the
   turn is answered by the normal Kaana path with a one-line notice in the reply. Failed after the first
   token: the turn fails visibly (typed error), nothing is retried elsewhere. A turn the daemon answered
   is not charged (its reservation is refunded); a fallback turn is charged as any Kaana turn.
7. **Off means off.** With `GEMIES_CHATGPT_RELAY_ENABLED` false the kind cannot be paired, redeemed or
   connected, the card and model are not offered, and nothing is routed.

## Wire protocol (additions to ADR 0038 / 0043)

Server → daemon:

- `auth-ok` gains `consent?: { active: boolean; version: string }` for a `chatgpt` link.
- `{ type: 'consent', active: boolean, version: string }` when consent changes.
- `{ type: 'chatgpt-turn', turnId, origin: 'owner-dm', userId, instructions?: string, input: { role: 'user' | 'assistant'; content: string }[] }`
  (`userId` is the Oxy user id of the link's owner; `cancel` and `revoked` are as before).

Daemon → server: `delta` / `end` / `error` as before; `error` gains `code`
(`consent_inactive`, `origin_refused`, `user_mismatch`, `signin_required`, `usage_limit`, `busy`,
`upstream`); `{ type: 'consent', active: false }` when consent is revoked locally.

`POST /agents/external/redeem` with `cli: 'chatgpt'` additionally takes `consent: { version }` and
answers `{ agentId, name, cli: 'chatgpt', credential, ownerUserId, consent: { active, version } }`.
`PUT /agents/external/:agentId/consent` `{ active }` is the Settings toggle. `GET /agents/external`
lists the link with `consent: { active, version, at } | null`.

## Consequences

- OpenAI's terms for SIWC token sharing in open-source software allow the person's own program to use
  their own plan. Gemies' hosted service routing a turn through that program is the "remotely hosted"
  case OpenAI asks partners to apply for. **The flag stays off in production until OpenAI answers the
  partner form.** Every safeguard here (own turns only, explicit consent, revocable, no tokens to us) is
  there to keep that case as close to "your own program" as possible.
- The first version has no tools and no images through ChatGPT.
- A new CHECK value on `external_agent_links.cli` and three consent columns (migration 0191, renumbered after
  #194, #204 and #202 landed;
  use `oxy-db-rebase-migrations` if another migration lands first).
- The model id `computer/chatgpt` is a device model for the SDK (`isDeviceModelId`, `@gemies/sdk` 10.6.0):
  the composer keeps it while the daemon is connected and replaces it with `auto` when it is not.
- `GET /local-runtimes` lists it only when it could answer, so the picker offers it only then.

## Alternatives considered

- A separate package and websocket: more surface for the same pairing, credential and presence.
- Hosting the tokens in Gemies: ruled out by the terms.
- Raw Responses passthrough with tools: the daemon would forward tool calls it cannot judge.

## Enforcement

`lib/chat/__tests__/chatgpt-routing.test.ts` (the routing matrix), the daemon's refusal tests
(`packages/cli`), and the route tests for the flag. Nothing else in `packages/api` may import the
daemon's turn function: `lib/external-agents/chatgpt.ts` is its only caller.
