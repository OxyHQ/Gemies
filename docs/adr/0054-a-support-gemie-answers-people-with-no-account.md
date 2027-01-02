# 54. A support gemie answers people with no account, in the ordinary engine

Status: Accepted

Date: 2027-01-02

**Amends:** [ADR 0004](./0004-alia-product-endpoints-versus-generic-inference.md) (every request on
`/v1` is authorized against an Oxy account or application) and
[ADR 0020 §4](./0020-every-agent-is-the-same-agent.md#4-the-person-present-pays) (the person present pays).

## Context

Oxy's customer support is a gemie, Oxana. She first ran in a loop of her own (`POST /support/chat`),
with her own widget, because a visitor of oxy.so has no Oxy account and `/v1` admits nobody without one.
That made a second conversation engine: its own streaming, history, errors and screens, drifting from the
one every other gemie uses. The owner decided she is a regular gemie, talked to from the Gemies SDK's
dialog by everybody, signed in or not.

So the ordinary chat path has to answer somebody with no account. Done carelessly that is open inference.

## Decision

1. **One engine.** Her conversations go through `handleChatCompletions`, `conversations`, `ToolPipeline`
   and the identity guard. The support loop, `POST /support/chat`, `GET /support/identity`,
   `GET /support/embed.js` and the `@oxyhq/support` widget are deleted. (The widget,
   its script and `POST /support/chat` stay until oxy.so runs the SDK's dialog:
   [the old widget lane](../customer-support.md#the-old-widget-lane-temporary).)
2. **An anonymous support principal.** `POST /support/session` mints it after a Cloudflare Turnstile
   check, and refuses while Turnstile is not configured. The token is opaque, lives 30 minutes, is stored
   as a hash and is bound to the tenant, the browser origin and the page's session id. It names
   `support-visitor:<random>`, which owns that visitor's conversations.
3. **Default deny, by route, in one place.** `supportPrincipalGate` runs before the API's rate limit and
   every router. A visitor's token on a route outside its list is a 403, whatever the route would have
   done. An admitted request carries `req.supportPrincipal`; it never carries `req.user`, and the token is
   removed from it. The token has its own prefix and is not a JWT, so it cannot pass for an Oxy token, and
   no socket accepts it.
4. **She is configured, not special-cased.** An *operator grant*, `support:<tenant>`, on the agent's row
   makes a gemie a support gemie. Only a migration writes it: the wire refuses it, the repository drops it
   from every write and keeps what the row holds. It gives the gemie that tenant's support tools and
   nothing else, and puts every one of its turns behind the guarded entry. Nothing decides by her id.
5. **The guarded entry** (`lib/support/guarded-entry.ts`) is that gemie's policy inside the engine, for a
   visitor and a signed-in person alike. It rebuilds the request from a short list (one text message, one
   conversation, this gemie), reads the history from the database, applies the tenant's limits, daily token
   budget and topic check, and bounds the steps and text of the answer. Every other way to run such a
   gemie (groups, threads, tasks, hires, messages between gemies) is closed.
6. **Gemies pays.** No credit is read, held or charged for her turns, for a visitor or a signed-in person.
   It is the one exception to ADR 0020 §4, and the tenant's daily token budget is what bounds it.
7. **No memory.** None is read or written in her turns, and no after-chat hook runs on them. A
   conversation is visible to its owner only.

## Consequences

- `/v1` is no longer reachable by accounts and applications only. What keeps that narrow is tested, not
  promised: `support-principal.test.ts` walks every route the API mounts and proves the gate refuses all
  but nine.
- A visitor who verifies again is a new principal and starts a new conversation. A visitor's
  conversation is deleted 24 hours after its last message: by then nobody can read it.
- A new support gemie for another product is a tenant in `tenants.ts` and a migration that writes the grant.
- Turns of a support gemie have no durable execution thread and no analytics hooks; `support_audit_logs`
  is their record.

## Rejected

- **Keep the separate loop.** Two engines for one product, which is what this removes.
- **Mint a guest Oxy account per visitor.** It would be a real identity, with credits, memory and every
  route open to it, and one leaked check away from being used as one.
- **A synthetic `req.user`.** Every route that trusts `req.user` would trust it. The principal is a
  separate object so that code which was not written for it finds nobody.
- **A branch on her id.** A second support gemie would need a second branch, and a row that lost its
  limits would keep its free turns.
