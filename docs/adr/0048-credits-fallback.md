# 48. A person out of credits keeps chatting on a lighter model, funded by the platform

Status: Accepted

Date: 2026-12-03

## Context

A 402 `INSUFFICIENT_CREDITS` ends the conversation: people with an empty balance were cut off in
production with nothing to read until their daily refill. The platform would rather spend a few
cents a day per person than lose the conversation.

## Decision

1. **Admission-time decision, never a retry.** When `reserveCredits` returns `null` for a person's
   own interactive turn (their session, or a verified channel of their own gemie bot's private
   message), `buildChatRequestContext` admits a *fallback turn* instead of refusing it. Nothing is
   retried on another model after an error, and callers cannot ask for it.
2. **The cheapest level, no tools.** The turn runs on `instant` whatever was requested (never
   `auto`, which climbs when tools are present), with `toolsEnabled: false` — the tool pipeline then
   offers only `getCurrentDate` — and web search, deep research, connectors, reasoning effort and
   the client's own tools off. Output is capped at 2048 tokens and the model
   reads only the system message and the latest 12 messages; the
   conversation is stored whole.
3. **A separate daily budget, in credits.** `credit_fallback_usage` holds one row per
   (account | device hash, UTC day). A turn holds 5 credits in a single
   guarded upsert on both rows or neither, then settles to its measured cost — system prompt
   included, which the person is never billed for but the platform pays — and refunds the rest. A
   turn that costs more than its hold is charged up to the cap, never past it. The person's own
   balance is never touched. The device is a keyed hash of the caller's address (`TOKEN_ENCRYPTION_KEY`,
   salted by the day); the address is never stored. The device cap is three times the account's, so
   a second account behind the same address does not open a second budget.
4. **Spent means the old refusal.** An exhausted account or device budget, or an unreadable
   budget all return the existing 402 and its dialog. Voice, automations, background and machine turns, group rooms and gemie-to-gemie
   chains never take the fallback: they have their own payer or are not a person reading a reply.
5. **Attribution.** The reservation's `grantKind` is `platform_fallback`
   (`domain/credit-funding.ts`); the settlement log line records it with the credits spent, and the
   budget table is the ledger.
6. **Channels.** A private message the agent runner refuses for credits is answered once on the
   fallback (`creditsFallback` on `runAgentTurn`: no checkpoint, no tools) with a one-line notice
   appended. A spent budget sends the out-of-credits text.
7. **Telling the client.** Streams open with `event: alia.credits_fallback`
   (`{ eventVersion, reason: 'credits', tools: 'paused' }`); the usage frame carries
   `alia_usage.fallback` with the same fields; a non-streaming response carries the
   `X-Gemies-Credits-Fallback` header and the same usage field. The app shows a non-blocking notice
   above the composer with an *Add credits* action, and hides it as soon as the balance is back.

## Limits and the kill switch

The limits live in `CREDITS_FALLBACK_LIMITS` (`lib/credits-fallback.ts`): 50 credits ($0.05) per
account per UTC day, 150 per device hash (3×), a 5-credit hold per turn, 2048 output tokens and 12
history messages. They are code, not environment: changing one is a reviewed change.

There is no runtime switch. The repo has no settings or feature-flag table to hold one, and adding
one for this feature is out of proportion; turning the fallback off means reverting the gate in
`buildChatRequestContext`. The fallback is always on.

## Consequences

- A cancelled turn is refunded in full, as a charged one is: stopping a stream early costs the
  budget nothing.
- A crashed worker leaves its hold taken until the day ends — the safe direction for a cap.
- Rows accumulate one per account per day that used the fallback; they carry no content.
