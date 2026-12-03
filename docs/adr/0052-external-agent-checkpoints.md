# 52. A coding agent's write turns are checkpointed on hidden git refs, and can be reverted

Status: Accepted (checkpoints and their diffs on; reverting behind a code default, off)

Date: 2026-12-03

## Context

A gemie served by Claude Code, Codex or OpenCode ([ADR 0030](./0030-external-agents.md),
[0043](./0043-external-agents-are-machines-with-sessions.md)) can edit files in a folder on the
person's own computer. Nothing recorded what one turn changed, and nothing could take it back.

That folder is the person's working folder. It is not a worktree Gemies made: they edit it too, other
conversations and other gemies of the same computer can work in it, and its branch, index and commits
are theirs. Gemies' servers cannot see it; only the daemon (`@gemies/cli`) can.

## Decision

### 1. The daemon takes two snapshots around every write turn

For a turn of a conversation, by an agent that may write, the daemon snapshots the agent's folder
before the CLI runs and again after it, whether the turn succeeded, failed or was stopped. A snapshot
copies the person's index to a scratch one, adds the folder to it, and commits that tree
(`commit-tree`) to `refs/gemies/checkpoints/<agent>/<id>/{before,after}`: no branch, no tag, and the
person's index, branch and work tree untouched. Ignored files are not in it. The repository's hooks
and file-system monitor are off for every command, so a checkpoint never runs something the agent
just wrote into `.git`. A folder that is not in git, or holds more than 256 MiB of new files, gets no
checkpoint and the turn runs as before. Refs are deleted after 30 days.

Both snapshots are needed: the difference between them is the turn's work, and the difference between
one turn's `after` and the next one's `before` is somebody else's.

[Capture](../../packages/cli/src/checkpoints/capture.ts) ·
[git](../../packages/cli/src/checkpoints/git.ts)

### 2. Gemies keeps what changed, and the conversation shows it

Before the turn's `end` or `error` the daemon sends a `checkpoint` frame: an id, the files with their
patches (bounded as an edit's are), whether another write turn shared the folder, and whether the
CLI's conversation can be started again without the turn. It does so only for a server that declares
`checkpoints` in `auth-ok.features`. The relay keeps it only for a conversation turn that socket was
sent, so a daemon says what changed and never which conversation it changed it in. It is stored in
`external_turn_checkpoints` (migration 0195, `deploy-phase=pre`, swept after 30 days) and as one more
step of the stored answer, `ext_checkpoint_<id>`, which carries the same patches.

The capture is not an outbox effect ([ADR 0049](./0049-idempotent-commands-and-effect-outbox.md)): it
has to happen on the person's computer, at the moment the turn ends, before anything else touches the
folder. A server-side effect could only record it later, and the outbox is off by default.

The conversation reads it two ways:

- **A turn's diffs** come from its stored step, through the diff viewer that was already there, with
  a tree of the changed files that opens each one's diff. No request is made.
- **The whole conversation's** are `GET /agents/external/:agentId/checkpoints?conversationId=`, asked
  when the viewer opens: every turn still standing, turn by turn, with its patches, whether it was
  reverted and what would block a revert. The SDK is handed this by its host
  (`listTurnCheckpoints`), as it is handed approvals, because it calls only `/v1` itself.

### 3. Isolation: a turn is always admitted; a shared folder is never reverted

The daemon keeps one registry of who is writing where, across every agent it serves.

- A write turn that starts while another writes in an overlapping folder (the same, or one inside the
  other) is **admitted**, as it was before, and both checkpoints are marked **shared**. Refusing the
  turn would break two agents working in one project, which works today. What is refused is what
  cannot be done safely: a shared checkpoint is never reverted, by the server before it asks and by
  the daemon again.
- A **revert** is admitted only when nothing is writing in an overlapping folder (`busy`), and a turn
  that arrives during one waits for it.
- Writers the registry cannot see (the person, their editor, a CLI they run themselves) are caught by
  the content check below.

A worktree per conversation, as T3 Code requires for a file restore, is not an option here: the
person asked the agent to work in their folder.

### 4. Revert puts back only what the turns changed

Reverting turn N also reverts every later turn of that conversation that still stands. It is refused,
before anything is written, in this order:

1. the CLI's conversation cannot be rolled back: the turn continued a session begun in a terminal,
   whose own file would still hold the reverted turns (`session_not_rewindable`);
2. a covered turn was shared (`shared_checkout`);
3. the branch is not the one the turn started on, or its tip moved (`head_moved`);
4. a covered turn changed a nested repository (`unsupported`) or a `.gitignore`
   (`ignore_rules_changed`: what a snapshot holds depends on it);
5. any file the turns changed was changed by someone else between them or since, or writing it would
   replace an ignored file or follow a symlink (`conflict`).

Then the current state is kept under `refs/gemies/checkpoints/<agent>/<request>/replaced`, and only
the files the covered turns changed are written (`git restore --worktree`) or deleted. The index,
branch and commits are never touched, nothing is pushed, and no other file is written.

**The conversation is rolled back by forgetting the CLI's session.** The daemon drops the session it
kept for the conversation, so the next turn starts a fresh one with the history as Gemies sends it,
and Gemies appends a note to the thread saying which files went back. OpenCode keeps no session.

A request whose answer was lost can be asked again: a folder already in the target state answers done.

[Revert](../../packages/cli/src/checkpoints/revert.ts) ·
[registry](../../packages/cli/src/checkpoints/checkouts.ts) ·
[server](../../packages/api/src/lib/external-agents/checkpoints.ts)

### 5. The flag

`CHECKPOINT_REVERT_ENABLED` in `lib/external-agents/checkpoint-config.ts`, a code default and not an
environment variable, **off**: a revert writes and deletes files on a person's computer. Off, the
revert route answers 404, the list says `revertAvailable: false` and no control is drawn.
Checkpoints are captured and their diffs shown either way.

## Consequences

- Needs `@gemies/cli` 1.9.0. An older daemon sends no checkpoint and nothing changes for it.
- Each write turn costs two snapshots on the person's computer and adds unreferenced-by-branch
  objects to their repository until git collects them after the refs expire. `git push --mirror`
  would send these refs; an ordinary push does not.
- Gemies now stores the patches of what an agent changed, which are the person's code, for 30 days in
  `external_turn_checkpoints` and for as long as the conversation in its message, as it already does
  for an edit's patch (ADR 0043).
- What the agent changed outside its folder, in ignored files or inside submodules is neither shown
  nor reverted.
- Turns of group rooms and between gemies name no conversation and keep no checkpoint.
- A failed or stopped turn's checkpoint is recorded but has no step in the thread; it is seen in the
  whole conversation's view and reverted with the turns before it.

## Follow-ups

Turn the revert on once checkpoints have run on real computers. Let a person revert from the terminal
(`gemies`). Show a failed turn's changes in the thread.

## Alternatives considered

- **Restore the whole tree**, as T3 Code does for an isolated worktree. In a person's own folder it
  would discard their edits.
- **A commit per turn on a branch.** It rewrites what is theirs and shows up in their history.
- **Build the diff from the CLI's edit events.** Misses what shell commands changed, and gives nothing
  to restore from.

## Enforcement

`packages/cli/src/checkpoints/__tests__` (real git: nothing on the branch or index, shared folders,
every refusal, symlinks, ignored files), `relay-checkpoints.test.ts` (a checkpoint belongs to a turn
that was sent), `externalCheckpoint.pgdb.test.ts` (refused before the computer is asked),
`external-checkpoints.test.ts` (the flag off is a 404) and the SDK's `TurnChangesViewer.test.tsx`.
