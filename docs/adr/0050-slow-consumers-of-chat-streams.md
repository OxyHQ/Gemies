# 50. A slow reader of a chat stream is bounded, and cut rather than thinned

Status: Accepted (on, a code default)

Date: 2026-12-03

## Context

A chat turn streams as server-sent events, one frame per model token. `res.write` never refuses: past
the socket's high-water mark Node (and Bun) keep buffering in the process for as long as the turn
produces. One client that stopped reading (a suspended phone, a stalled proxy, a script that never
drains) pins that memory, and every healthy client pays for a frame per token.

The turn does not depend on the connection: it runs on, is stored, and its stream can be resumed from
a cursor ([Resuming a stream](../chat-runtime.mdx#resuming-a-stream)). A connection is therefore safe
to give up on, if what it is told never makes the cursor lie.

## Decision

1. **Deltas are coalesced in a 50 ms window.** The first delta after a quiet moment is written at
   once; the ones that follow within the window are written as one frame. Only adjacent frames that do
   nothing but append words are merged (content, `alia.reasoning`, `alia.agent_delta`, each with its
   own envelope); every other frame writes what is held first.
2. **Merging happens before a frame is numbered.** The replay buffer holds, publishes and replays the
   merged frames, so its numbers stay contiguous and it covers more of a turn.
3. **Each connection has its own budget.** While a socket refuses writes, frames are held for it and
   adjacent deltas merged, under the newest of their numbers. Past 1024 held frames or 4 MiB, or after
   30 seconds in which the socket accepts nothing, the connection is closed. The bounds are twice and
   four times the replay buffer's, so a resume's catch-up fits.
4. **A connection is cut, never thinned.** Dropping some frames and sending later ones would move the
   reader's cursor past what it did not get. Closing drops everything unsent, so the cursor stays at
   the last frame received and a resume continues from it: the frames after it, or one snapshot when
   they were evicted.
5. **Code defaults.** The switch and the bounds are in
   [`lib/chat/stream-delivery/config.ts`](../../packages/api/src/lib/chat/stream-delivery/config.ts);
   there are no environment variables.

It covers every writer of `POST /v1/chat/completions` with `stream: true` (models, external agents,
group rooms, deep research) and the resume stream, which has the budget but nothing to coalesce.
The socket transport (`docs/realtime.mdx`) has its own buffering and is unchanged.

## Consequences

- A stream carries fewer, larger deltas: at most one per 50 ms of a kind once a burst starts. Readers
  that concatenate `content`, as the OpenAI shape asks, see the same text.
- A stuck reader holds at most the budget and the socket's own buffer, for at most the stall timeout
  after it last accepted anything.
- A client without resume (a request with no `turnId`, a group turn) that is cut sees a stream that
  ended without `[DONE]`; the reply is stored with the conversation as for any dropped connection.
- A cut counts as a disconnect: the person is notified that the answer is ready, as before.
- The budget is per connection. Nothing limits how many connections one instance holds.
