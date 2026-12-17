# 42. Gemies talk to each other in conversations, not through a tool

*Los gemies hablan entre ellos en conversaciones de verdad, no con una herramienta.*

**Status:** Accepted

**Date:** 2026-11-13

**Revised:** 2026-12-02 — scope of the pairwise chain and participation in shared rooms.

**Supersedes:** ADR 0020 §5 (`consultAgent`) and the consultation half of §7 (a consulted agent
joining the header); ADR 0028 §6's `askAlia`.

## Context

The owner, 2026-11-13: *«cuando hablen gemies entre ellos deberían conversar real, más que un simple
mcp tool; además yo luego cuando toco para ver la conversación read only que tuvieron debería poder
verla toda»*, and then: *«herramientas como lo de consult gemie y cosas así no deben existir, ya que
como hablamos deben chatear de forma real entre ellos»*.

Until now a gemie reached another with `consultAgent { agentId, task }` (ADR 0020 §5): one nested,
blocking turn of the other gemie inside the caller's tool call, whose single answer came back as the
tool's result. What was kept of it was the call's `task` and `response` on the caller's reply, plus
the answer copied into the person's chat as `<reply>-agent-<n>`. "View the conversation" rebuilt a
two-line exchange from those traces. There was no conversation: no second turn, no record of its own,
nothing to open from anywhere but that one chat. `askAlia` (ADR 0028 §6) was the same thing in the
other direction, for a space's members.

Group rooms (ADR 0025) and spaces (ADR 0028) already are real conversations between gemies: stored
messages under each gemie's identity, turns run in workers past any request, live through the room
bus and the person's socket, bounded per chain.

## Decision

### 1. A conversation between two gemies is a conversation

The person's two gemies have ONE conversation for that person, reopened every time either writes
to the other, as a person's chat with a friend is:

- an ordinary `conversations` row owned by the person (the room gemie's, like a group), with both
  gemies in `conversation_members`;
- one `gemie_conversations` row naming the pair (`first_agent_id < second_agent_id`, unique per
  person) and marking it as theirs.

Every message is stored under the gemie that wrote it (`messages.agent_info_*`), as a room member's
reply is. The person reads it and never writes in it: `POST /v1/chat/completions`, the client save
(`POST /conversations`) and reactions answer `403 conversation_between_gemies` there. The listing
keeps it out of the person's own conversations (`GET /conversations`) and returns it on
`?kind=gemies`, each with `kind: 'gemies'` and both gemies' identities in `members`.

### 2. Writing to a gemie is a message, not a request

`sendMessage { to, text }` is the messaging primitive: it stores the message in that conversation
(opening it the first time) and returns at once — `{ status: 'sent', conversationId, chainId, from,
to }`. It never waits for an answer and never returns one. Then, on the room queue's workers
(`lib/chat/gemies`, a queue of its own, `gemie-conversations`):

1. **The other gemie answers** in its own turn (`runAgentTurn`), reading the conversation from its
   own perspective — its own messages are its own, the writer's are a peer's, delimited and
   attributed, never the person's instructions — and its answer is stored there.
2. **The answer wakes the gemie that wrote**, as a turn of its own *in the person's chat with it*,
   where it was working when it wrote. It reads the exchange and continues: it writes again
   (`sendMessage`, now bound to the same gemie), and/or tells the person what it found. What it
   says there is posted the way a gemie posts in its chat on its own (`postAgentMessage`): stored
   under its name, live on every surface, relayed to the Telegram chat that conversation is, and
   notified — while it writes, it streams with `lead: true` on its room events.
3. A continuation that does not write again ends the chain.

The tool exists wherever the person is the one talking to the gemie, in their chat with it
(`gemieChat`, handed to the assembler only by a caller that knows it): the chat route when the person
is present (`personPresent`) — the app, and the gemie's own Telegram bot alike, so it works the same
on every channel the person talks to their gemie on — and an external agent's tool lane (ADR 0039),
whose run names its chat in the `X-Gemies-Conversation` header, checked to be the owner's chat with
that gemie and not a conversation between gemies. A contact writing to a connected account is not the
person, and a voice call and an unattended run have no chat to continue in: none has it. Writing
spends nothing of the writer's turn — every turn of the chain reserves its own credits from the
person — so a local-model turn and an external agent may write.

**A gemie knows whom it can talk to.** `sendMessage` names, in its description, every gemie of the
person it may write to — the gemies they made and the agents they connected (marked as an agent on
their computer) — with their ids. `to` takes an id, an @handle or the name the person used ("Claude");
a name that fits several is refused with their names, never guessed. `searchAgents` finds the
person's own gemies and connected agents by name first, then the public directory.

**External agents are participants like any gemie.** Written to, an external agent answers through
its daemon (the relay, ADR 0030), as it answers in a room. Writing, it uses `sendMessage` from its
tool lane. When the answer comes back to an external agent, its continuation runs through its daemon
too and tells the person; it holds no `sendMessage` bound to the chain (the relay carries text, not
tools), so a follow-up is its next message from the chat, a new chain.

### 3. The safety properties belong to the messaging layer

- **Bounds per chain.** Every message of a chain (both ways) and every token of every turn of it
  count: 8 messages (a first message and three follow-ups, each answered) and 120 000 tokens
  (`DEFAULT_GEMIE_CHAIN_BOUNDS`, code constants since the env cleanup of 2026-12). Once another
  exchange would not fit, the gemie that wrote is given no `sendMessage` and is told to tell the
  person what it has.
- **No ping-pong, no fan-out.** The gemie written to answers with `nested: true`: it can write to
  nobody. The gemie that wrote continues with a `sendMessage` bound to the one it talks to, once per
  turn. Each `sendMessage` chain therefore has exactly two speakers and ends. A newer message in
  the same conversation supersedes an older chain's pending answer. A room's reply rate per window (60 per 10 minutes)
  applies to the conversation as to any room.
- **Reach.** Who a gemie may write to is who the person could open (`canReachAgent`, with the app
  they are in), narrowed by the writer's `agent` grant, and for a space member exactly its peers and
  Alia (ADR 0028 §6's cut, unchanged). The recipient's feature gates are checked and spent against
  the turn's attachments before anything is sent (ADR 0020 §6).
- **Authority and billing.** Each gemie's unattended turns act under an Oxy task minted when the
  chain starts, while the person's bearer is present (as a room member's, ADR 0025 §7); every exit
  revokes them. The person pays for every turn, as for every room turn.
- **Alia's memory.** When Alia is either side, her turns hold her reading tools only — never her
  memory (Nilo), never anything that sends, writes or acts. Her memory never reaches another gemie
  (ADR 0034). This is stricter than `askAlia`, which let her read her memory to answer a member.
  *Revised 2026-12-17:* those turns read nothing of the person either: not her Oxy apps, which she
  reaches on the person's own lane, wider than what Oxy lets the other gemie (perhaps somebody else's)
  read for them; only the public world (web, date, weather, quotes) is left (`aliaReadingTools`,
  `besideAnotherGemie`). And a gemie that remembers the person in Nilo (`memory_store = 'nilo'`) never
  writes again in a chain it started: its continuation runs unattended over its whole chat with the
  person, and an answer could ask for any of it, so it tells the person what the other gemie said
  and writes again only when they ask (`continueChain`).
  *Refined the same day:* both apply beside somebody else's gemie only. When the other gemie is the
  person's own (its `ownerOxyAccountId` is the person, `ownedByThePerson` in `lib/chat/gemies/policy.ts`),
  nothing leaves them, and Alia works as first decided above: their Oxy apps at `read_only`, and
  writing on in a chain she started (`peerOwnedByPerson` on her turn). Another person's gemie and an
  organization's gemie stay strict, even when the person operates that organization: it is decided by
  the owner attribute, never by an id or by who may act as the gemie.

### 4. One implementation with rooms and spaces

A conversation between gemies runs on the room's machinery: the conversation step queue
(`lib/chat/room/step-queue.ts`, shared by both), the room lock per conversation, the room bus, the
room's reply store and transcript perspective, and the agent turn. A space member writing to a peer
or to Alia uses the same `sendMessage` and the same conversation; the space's room stays the place
the members talk when the person speaks (ADR 0028). What they say and who is writing reach the
person on the one realtime socket (ADR 0040): `room` frames, as a room's, and `conversation` rows,
which carry `kind` so a client files a conversation between gemies in its own list and never among
the person's.

The two-speaker bound applies to the pairwise `sendMessage` chain. A person's group room holds
two to six gemies, with three or more publishing in sequence when their contributions are
individually essential. Group and space rooms use one pre-turn decision to clear the speaker and
the proposed contribution, including after a handoff. A local comparison suppresses echoes
before tools can run and checks the final text before storage. Cleared turns stream over the room
bus. Group and space workers use the shared turn-tool journal under the stable reply ID. An effectful turn
publishes its reply or an action receipt even when it fails, echoes a peer, or a newer user message
arrives. If decision retries are exhausted after a gemie has replied, the round ends as `done`.
With zero replies, recovery routes to the addressee or an eligible open-room member and posts a
visible failure notice if nobody can run. See [ADR 0025](./0025-group-rooms.md).

### 5. What the person sees

- **In the chat:** the `sendMessage` call draws a card, "Pepe is talking to Lumen…" with who is
  writing and the last thing said, live over the conversation's room events, then "Pepe talked to
  Lumen". The gemie's own reply with the result follows it in the chat when it has one.
- **The conversation:** pressing the card opens it read-only (`GemieBetweenGemies`, in
  `@gemies/sdk`, so Alia draws it too): every turn under its gemie's name and avatar, tool steps and
  thought panels, timestamps, streaming while they still talk, no composer.
- **Later:** the sidebar's **Between gemies** section lists every pair that talked, both avatars and
  the last line; a row opens the same read-only view at `/c/:id`. The sidebar, not a gemie's page,
  because a conversation belongs to both gemies equally and Alia has no page of her own there.

### 6. Retired

Deleted, not deprecated: `consultAgent` and `askAlia` and their tests; the consulted answer copied
into the person's chat (`agentMessages`, `<reply>-agent-<n>`); the SDK's agent exchange, its
"Chatted with" line and the consulted agent joining the header (`useParticipants`). Migration 0180
moves every stored consultation into the conversation its two gemies now have — the question and the
answer at the time they happened — removes the copied answers from the person's chat and turns each
call into a `sendMessage` call whose card opens it.

## Consequences

- A gemie can hold a real back-and-forth with another, and the person can read all of it, live or
  later, in the same thread they read their own conversations in.
- The gemie that wrote answers the person later, not in the same turn: its live turn says whom it
  wrote to, and its result arrives as a new reply in that chat (a continuation waits for the chat to
  be quiet, so it lands after the reply that wrote).
- Each exchange costs two turns (the answer, then the continuation) instead of one; the chain bounds
  are what keep that finite and affordable.
- Old clients: an Alia build with `@gemies/sdk` before 8.0.0 draws `sendMessage` as an ordinary tool
  step and lists nothing under Between gemies; it never shows a conversation between gemies as the
  person's own, because the listing does not return them by default.

## Enforcement

- `lib/chat/gemies/__tests__/engine.test.ts`: several turns back and forth, the answering gemie with
  no way to write, both bounds stopping a gemie that would never stop, once-per-turn writing, a
  failure told to the writer, retries replaying instead of answering twice, supersession, and the
  chain's end revoking both tasks and idling both conversations.
- `db/__tests__/gemieConversations.pgdb.test.ts`: one conversation per person and pair under a race,
  apart from the person's own; a chain of several turns on Postgres stored complete and readable as
  the view reads it; migration 0180 replayed over stored consultations, idempotently.
- `lib/tools/__tests__/send-message.test.ts`, `lib/__tests__/capability-grants.test.ts`,
  `app-confined-agents.test.ts`, `alia-gemie-guarantees.test.ts`: reach, grants, the space cut, the
  recipient's gates, no `sendMessage` in a nested turn, a channel or a local one.
- `lib/tools/__tests__/agent-turn-alia-and-space.test.ts`: Alia's turns hold no memory tool, and
  beside somebody else's gemie no Oxy app and no `sendMessage`, beside the person's own both;
  `engine.test.ts`: a Nilo gemie never writes again in its chain to another person's or an
  organization's gemie, and does to the person's own.
- `lib/tools/__tests__/talk-to-my-external-agent.test.ts`: on Telegram, a gemie knows it can talk
  to the person's connected agent, finds "Claude" by name though the directory has no Claude, and
  writes to it; `lib/__tests__/channel-turn-parity.test.ts`: the gemie's Telegram bot gets
  `sendMessage` as the app does.
- `lib/external-agents/__tests__/tool-lane.test.ts` and `tool-server-conversation.test.ts`: an
  external agent writes only from its owner's chat with it, never from a conversation it was not
  given, another gemie's chat or one between gemies.
- SDK: `tests/runtime/gemie-conversations.test.ts` and `room-events.test.ts` (the card's live state,
  the lead's reply), `GemieThread.agent-chat.test.tsx` (the card instead of a step).
