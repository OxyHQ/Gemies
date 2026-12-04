---
title: "Calls"
description: "How a gemie calls: the calls tool, the in-app ring, the voice session that answers it, events, states, errors and auth."
order: 6
---

# Calls

A gemie can call the person it works for. This page is the contract between the API and a call UI.

Types: `@gemies/sdk/calls` (`CallWire`, `CallEventData`, `CallTranscriptEntry`, the status, end
reason and error code lists). The server's copy is `packages/api/src/domain/call.ts`;
`call-contract.test.ts` holds the two equal.

| Channel | What it is | Today |
|---|---|---|
| `app` | The gemie rings the person inside the Gemies app; the audio is a realtime voice session | Works |
| `phone` | The gemie calls a phone number under the person's own verified caller ID | Refused with `not_configured` |
| `own_number` | The gemie calls from a phone number of its own | Refused with `not_enabled` |

## The `calls` tool

One tool, like `memory`, in `lib/calls/calls-tool.ts`:

| Field | Values |
|---|---|
| `action` | `call`, `hangup`, `status`, `transcript` |
| `channel` | `app` (default), `phone`, `own_number`; read by `call` |
| `purpose` | Required by `call`: why the gemie is calling. At most 500 characters. The person sees it on the ring, and the gemie is told it when they answer |
| `callId` | For `hangup`, `status`, `transcript`. Without it: the live call, the last five calls, the latest answered call |

A gemie has it when it holds the `calls` capability family (migration `0199` gave it to every gemie
that held `memory`, Alia among them) and the turn is the person's own: their chat, their voice call,
or work done for them in the background. A turn for a contact, a shared channel, a group member or
another gemie never has it. A gemie sees and ends only its own calls with that person.

Inside a voice session `hangup` ends that session after the goodbye, and `call` on `app` is refused.

## A call

```text
ringing ──▶ active ──▶ ended | failed
   │
   └─────▶ declined | missed | ended (cancelled) | failed
```

Every other change is refused. `ended`, `failed`, `declined` and `missed` are final.

```ts
interface CallWire {
  id: string;                     // "call_…"
  channel: 'app' | 'phone' | 'own_number';
  direction: 'outbound' | 'inbound';  // from the gemie's side
  status: 'ringing' | 'active' | 'ended' | 'failed' | 'declined' | 'missed';
  endReason: CallEndReason | null;
  agentId: string | null;         // null is Alia
  agentName: string | null;
  conversationId: string | null;  // answer in this conversation
  purpose: string | null;
  to: string | null;              // E.164 on phone channels, null on app
  from: string | null;
  createdAt: string;              // ISO 8601
  ringExpiresAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null; // null when nobody answered
}
```

| `endReason` | Meaning |
|---|---|
| `gemie_hangup` | The gemie hung up with the tool |
| `conversation_ended` | The person wrapped up, so the gemie said goodbye and hung up |
| `user_hangup` | The person hung up |
| `declined` | The person turned it down |
| `missed` | It rang for 45 s and nobody answered |
| `cancelled` | The gemie gave up while it rang |
| `max_duration`, `idle_timeout`, `credits_exhausted`, `moved_elsewhere`, `server_shutdown` | The voice session's own endings ([voice](./voice.mdx)) |
| `error` | The session failed (`status: 'failed'`) |

A person has at most one call that is `ringing` or `active`.

## Events

### The ring and its changes: realtime `call` frames

On the one realtime socket ([realtime](./realtime.mdx)), a **durable** frame with `type: 'call'`,
sent to every device of the person:

```ts
interface CallEventData {
  event: 'call.ringing' | 'call.accepted' | 'call.declined'
       | 'call.missed' | 'call.ended' | 'call.failed';
  call: CallWire;
}
```

The call is a whole snapshot: keep the latest one by `call.id`. Because the frame is durable, a
client that reconnects may replay an old `call.ringing` followed by its end; ring only for a call
whose `status` is `ringing` and whose `ringExpiresAt` is in the future after applying everything. A
client starting cold reads `GET /calls?live=true`.

- `call.ringing`: show the incoming call.
- `call.accepted`: another device (or this one) answered; stop ringing everywhere else.
- `call.declined`, `call.missed`, `call.ended`, `call.failed`: stop ringing; `call.endReason` says why.

A ring is also sent as a push notification when the person has a device that takes one, and a missed
call leaves a notification. Both are `type: 'gemie_call'` with `data: { callId, event }` and the
call's `conversationId`.

### While it is live: the voice session

Answering **is** opening the voice session ([voice](./voice.mdx),
`GET /v1/voice/session`, protocol 2) with the call's id. There is no separate accept request, so a
call is never accepted without audio.

```text
client: auth { token }
alia:   auth.ok
client: session.start { protocol: 2, callId: call.id,
                        conversationId: call.conversationId,
                        agentId: call.agentId,        // omit when null (Alia)
                        voice, locale }
alia:   session.accepted → session.ready
client: <binary microphone audio>
alia:   the gemie speaks first
```

With the SDK: `useVoiceRoom({ callId, conversationId, agentId })`.

The events a call screen needs are the voice session's:

| What | Event |
|---|---|
| Answered | `session.ready` here; `call.accepted` on the realtime socket |
| Gemie speaking | `assistant.speaking { itemId }`, then audio frames, then `assistant.audio_done` |
| Person speaking | `user.speech_started`, `user.speech_stopped` |
| Transcript, partial | `transcript.delta { role, messageId, itemId, text }` |
| Transcript, final | `transcript.done { role, messageId, itemId, text }` |
| Hang up (person) | send `session.end` |
| Ended | `session.closed { reason, endedBy? }`; `endedBy: 'gemie'` when the gemie hung up (`reason: 'hangup'`) |

A `callId` that cannot be answered ends the session with `error { code: 'call-unavailable' }`: it is
not ringing (answered elsewhere, declined, expired), or the conversation or gemie are not the
call's, or it is not this person's. The first device to answer wins. Once claimed, a session that
cannot open leaves the call `failed`; a refusal before the claim (such as `plan-required`) leaves it
ringing. Any other voice session the person had is taken over (`call-moved-elsewhere`), as always.

## REST

Base `https://api.gemies.ai`. The person's own Oxy session (`Authorization: Bearer …`) only:
`401` without one, `403` for a service token or a channel's request. A call belongs to one person;
anybody else's request about it answers `404 not_found`.

| Route | Body → answer |
|---|---|
| `GET /calls?live=true&limit=20` | `{ calls: CallWire[] }`, newest first; `limit` 1–100 |
| `GET /calls/:id` | `{ call: CallWire }` |
| `GET /calls/:id/transcript` | `{ entries: { id, speaker: 'gemie' \| 'user' \| 'third_party', text, ts }[] }` |
| `POST /calls/:id/decline` | Turns a ringing call down → `{ call }` |
| `POST /calls/:id/hangup` | Declines a ringing call, or ends an active one from outside its session → `{ call }` |

A hang-up of a session held by another API task is delivered to it; the answer may still read
`active`, and `call.ended` follows.

Errors are `{ error: { code, message } }`:

| `code` | HTTP | When |
|---|---|---|
| `invalid_request` | 400 | A bad query or an empty purpose |
| `voice_plan_required` | 402 | The person's plan has no voice calls |
| `not_enabled` | 403 | The channel is switched off |
| `not_found` | 404 | No such call of this person |
| `not_ringing` | 409 | Declining a call that stopped ringing |
| `not_live` | 409 | Hanging up a call that is over |
| `call_in_progress` | 409 | The person already has a live call |
| `rate_limited` | 429 | Too many calls |
| `not_configured` | 503 | The channel's provider credentials are not set |

## Ending a call

The gemie hangs up by itself in two cases, both through the same path
(`lib/voice/call.ts`, "hanging up"):

1. **The person wraps up.** `lib/voice/end-of-call.ts` reads each final transcript of theirs. It
   matches only when the last clauses are goodbyes and small talk and nothing else ("vale, hablamos
   luego", "thanks, bye"); "de eso ya hablamos", "nice to see you" and questions do not.
2. **The gemie uses `calls` with `action: 'hangup'`.**

Then the goodbye is allowed to finish and to play out, and the session closes with
`endedBy: 'gemie'`. Anything else the person says in the meantime calls the ending off, and the
call never closes while they are speaking. If no goodbye comes within 10 s it closes anyway.

This holds for every voice session, the ones the person started included.

## Limits

| Limit | Value |
|---|---|
| Ring | 45 s |
| Live calls per person | 1 |
| Calls from one gemie to one person | 3 an hour, 10 a day |
| Calls to one person from all gemies | 6 an hour, 20 a day |
| Duration, idle time, credits | The voice session's ([voice](./voice.mdx)) |

Answering needs the plan's voice mode and costs credits per minute like any voice call. Ringing and
being missed cost nothing.

## What is stored

`calls` (one row per call) and `call_transcript_entries` (migration `0198`). Clearing or deleting a
conversation removes the transcripts of its calls; deleting a gemie removes its calls.
