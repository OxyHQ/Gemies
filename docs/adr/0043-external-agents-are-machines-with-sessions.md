# 43. A computer is paired once; a coding CLI's gemie holds its sessions

Status: Accepted (2026-11-26, the owner's decision: Claude Code and Codex are used from the terminal
because pairing an agent per project is a chore; the app should open a session in any folder without a
new terminal and a new pasted message). Builds on [ADR 0030](./0030-external-agents.md),
[0032](./0032-external-agents-resume-sessions-and-leave-with-their-link.md),
[0036](./0036-external-agents-have-no-oxy-account.md),
[0038](./0038-external-agents-connect-with-their-own-credential.md) and
[0039](./0039-external-agents-reach-their-tools-over-mcp.md). Built in six steps (see "What was built"),
where the first design was simplified in three places, each named there.
Date: 2026-11-26.

## Context

An external agent is one pairing, one CLI, one computer and one folder, the one `connect` ran in
(ADR 0030, 0038). A conversation already continues the CLI's own session (ADR 0032), but the map
`<agentId>:<threadKey> → session id` lives only in the daemon, so the server does not know where a
conversation works, the app cannot choose, and every new project means a terminal, a code, a pasted
prompt and a new gemie in the sidebar.

## Decision

1. **Three things, no longer one.**
   - A **machine**: what one pairing made. `external_agent_links.machine_id` groups the links of one
     code; there is no table of machines and no `hello` frame (see "What was built").
   - A **gemie** per machine and CLI ("Claude Code · laptop"), a `local` gemie as in ADR 0036. One code
     pairs every CLI the computer has: `POST /agents/external/redeem` takes `clis: [...]` and returns a
     gemie and its own credential for each.
   - A **session**: a conversation of that gemie plus the folder it works in and, if it continues one,
     the CLI's session id, stored by the server (`external_agent_sessions`), not only by the daemon.
2. **The app opens sessions.** "New session" on a connected agent picks a folder (recent ones, or a
   path) and starts a new conversation with the agent: a new stretch of its thread (`POST
   /conversations/new`), whose folder is registered before the first message
   (`POST /agents/external/:agentId/sessions`). The turn frame carries `cwd` (and `resumeId`).
   Sessions of different folders run together on one daemon; one folder runs one turn at a time.
3. **The person's machine decides which folders.** The daemon accepts a `cwd` only inside the folder
   the agent was paired in or a root its owner allowed locally (`gemies allow <folder>`), after
   resolving symlinks, and refuses any other, saying how to allow it, so a compromised server cannot
   ask for `~/.ssh`. The app offers recent folders; it cannot widen the roots.
4. **Sessions begun in a terminal can be continued.** The daemon reads the CLIs' own session files
   (Claude Code, Codex; OpenCode keeps none it can read) when the server asks (`list-sessions` /
   `sessions`, `GET /agents/external/:agentId/terminal-sessions`), offers only those in allowed
   folders, and a conversation opened on one carries its `resumeId`, used once when the computer has
   kept no session for the conversation. Two places writing to one session at once is not prevented.
5. **The CLI's work is shown, and its permissions asked, in the conversation.**
   - The daemon reports each tool the CLI uses as `activity` frames, started and finished, with a short
     target (path, command, pattern). A file's contents travel only as the record of an edit, on the
     report that finishes it (below). The 1:1 turn writes them as tool calls and results, the frames
     every tool uses, and stores them beside the answer.
   - **The files an edit changed are shown as a diff.** The finishing `activity` of an edit may carry
     `diff` (the patch of the whole edit, in whatever form the CLI recorded it: a full `diff --git`
     patch, bare `@@` hunks, a multi-file patch with `Index:` lines, or an added or deleted file's
     raw contents) and `changes` (`path`, `oldPath`, `operation`, and the file's text `before` and
     `after` when the CLI recorded it). The server turns them into one standard `diff --git` patch
     per file with its `+`/`-` counts (`lib/external-agents/file-changes.ts`) and stores them in the
     tool result's `changes`, which the conversation draws as a "N files changed" chip opening the
     diff viewer. Bounded: 100 files, 120 000 characters a patch and 400 000 an activity, beyond
     which a file keeps its counts and says its patch was left out. The server accepts this from any
     daemon and does nothing until one sends it: a daemon that predates it reports none and the chip
     simply does not show.
   - **What `@gemies/cli` sends (1.8.0)** is what each CLI's event stream records, never read from
     disk or worked out by the daemon, so the CLIs differ:
     - Claude Code (`Edit`, `Write`, `NotebookEdit`) records its patch (sent as bare `@@` hunks,
       with leading tabs written as spaces, as Claude Code records them) and the file's text before
       and, for `Write`, after; a notebook records only before and after. An `Edit` that created a
       file is recorded like an edit of an empty one, so it reads as `update`. A text over the
       1 000 000 characters the server reads is not sent.
     - Codex (`exec --json`) records only each file's path and kind: the chip lists the files, with
       no patch and no counts. A moved file is an `update` at its old path. A failed or declined
       change reports none, since its list is what was proposed.
     - OpenCode is run as `opencode run`, which prints only its answer: no activity at all.
     There is no switch: the daemon sending these fields is what turns the chip on. The texts reach
     Gemies, which keeps only the patch it makes of them.
   - **A change takes comments, which are the next message's own text** (amendment 2026-12-03).
     In the diff viewer a person comments on a line or a run of lines. Until sent, the comments are
     part of the composer's draft, in memory. Sent, each is a `<diff_comment>` block after the
     person's words (file, line numbers, the excerpt of the diff, the comment), so whatever answers,
     an external agent or a gemie, reads them with no new API, store or message part, and the
     conversation reads the blocks back to draw them as cards and to give them back as chips on an
     edit or a failed send (`packages/sdk/src/runtime/thread/diff-comments.ts`).
   - **A command's output is carried too, bounded** (amendment 2026-12-03). An `activity` frame may
     carry `outputDelta` (what the command printed since the last frame), `output` (its whole output,
     once it ends) and `exitCode`. The server keeps the TAIL of each step's output (32 KiB, and 256 KiB
     across a turn), stores it with the step's result (`output`, `outputTruncated`, `exitCode`,
     `durationMs`) and coalesces it into `step.output` signals on the step's realtime topic
     (`step-output:<conversation>:<call>`, `docs/realtime.mdx`). The conversation follows a step's
     topic only while the person has the step open: a collapsed step costs the connection nothing but
     its status, and a finished one reads from what was stored. The thread draws a turn's steps as one
     work log (`AgentWork`, `@gemies/sdk`).
   - **Claude Code's permission questions are answered in the conversation.** The daemon runs an MCP
     server on the loopback, one path and one token per run, and names it `--permission-prompt-tool`.
     A question goes to Gemies as `approval-request` over the daemon's WebSocket (not an HTTP request
     held open behind a load balancer), shows as a card (`alia.cli_permission_request`), and the person's
     answer (`POST /agents/external/:agentId/approvals/:requestId`) goes back as `approval`.
     Unanswered (5 minutes), dropped or malformed is **deny**; the daemon honours only request ids it
     issued; a read-only agent never asks; the capability is negotiated (`auth-ok.features`), so an
     older Gemies or daemon simply never asks. The events carry their own names, `alia.cli_permission_*`,
     not the retired `alia.approval_*` of ADR 0020 §3, which stays in force: no agent of Gemies asks
     the person for approval through this event. Gemies action approvals use [ADR 0044](./0044-action-approvals.md). This is the third-party CLI's own question to its own
     user about their own computer: not an Oxy grant, consent or "reauthorise".
   - **The answers (amended 2026-12-03).** A question offers `allow` (once), `allow_session` (this
     tool on this exact path or URL, for the rest of the conversation's session), `deny` (with
     optional `feedback` words for the agent) and `cancel` (deny and stop the turn). When the agent
     supplies its own options, their ids and labels pass through unchanged and come back as
     `optionId`; built-in labels are translated by the app. Every question can be declined, and
     `allow_session` is only offered where it can be scoped safely: a conversation, a tool whose
     request one path or URL names completely (`Edit`, `MultiEdit`, `Write`, `Read`, `WebFetch`),
     and a summary that arrived exactly. **Never a shell command today:** the daemon cuts its summary
     at 160 characters and collapses whitespace, newlines included, so different commands arrive
     alike and an allowance for one would let another through unasked. Allowing commands needs the
     daemon to send an exact identity of what it asks. The daemon is told only `allow` or `deny` in `decision`; what the
     person chose, their option and their words ride beside it (`outcome`, `optionId`, `feedback`),
     which a daemon that predates them ignores, so an old daemon still gets the right yes or no.
   - **Questions are kept, answers are checked, and nothing stays open.** Each question is a row
     (`external_approval_requests`) from the moment it is asked, so an answer is validated against
     the options it offered, the same answer sent twice is one answer (a different one is `409`), and
     a question that is no longer open answers `404`. A turn that ends, however it ends, closes what
     it left waiting and says so on the stream (`alia.cli_permission_resolved`, `ended`), and the app
     closes any card still waiting when the stream ends. A session allowance
     (`external_approval_grants`) is scoped to the agent, the conversation, the tool and the target,
     ends after 8 hours or when its agent's link is revoked, is listed
     (`GET …/approval-grants?conversationId=`) and revoked (`DELETE …/approval-grants/:id`), and a
     question it covers is answered without asking, shown as such. While a question waits, a reply
     typed in the composer declines it and is sent as the feedback.
   - **Codex has no such hook** in `codex exec`; it keeps `sandbox_mode` (ADR 0031). `codex app-server`
     would be the way in.
6. **The daemon is Gemies'.** It is `@gemies/cli`, binary `gemies` (`connect`, `status`, `disconnect`,
   `allow`), in `packages/cli`, published by `release-packages.yml`. It keeps the on-disk names the
   Codea CLI used (`codea` data directory, `codea.service`, the `alia-codea-cli` settings), so a
   machine paired with `codea connect` carries over without pairing again. The pasted text names the
   new command.
7. **Wire changes are additive.** A daemon of `@alia-codea/cli` 4.x still authenticates, answers `turn`
   and gets the one-folder behaviour it has now; the single-`cli` redeem request and its response are
   unchanged.

## Consequences

- Pairing happens once per computer and the sidebar stops growing by project.
- The server now stores a folder path per conversation. It is the person's own path, shown only to
  them, and never reaches another gemie's prompt.
- Claude Code's terms (ADR 0030) stay the grey area; the app keeps telling the person.
- Permission questions are Claude Code's only; a Codex agent still works in its sandbox.
- A turn that asks for permission holds the CLI until the person answers or five minutes pass.

## What was built, and where it differs from the first design

Phases, in order: the daemon moved here (#158), one code pairs a computer (#159, migration 0183),
folders and the roots (migration 0184), sessions begun in a terminal (migration 0185), activity, and
the permission cards (SDK and app). Three simplifications of the first text:

- **No `hello` frame and no machines table.** A `machine_id` on each link groups a pairing's gemies,
  and the CLIs are named by the pairing request itself; a CLI installed later is paired by running
  `gemies connect` with a new code. The daemon's capabilities that did need announcing are
  `auth-ok.features`, from the server.
- **Existing links were not migrated into machines.** They keep working as they are (`machine_id`
  null); only a new pairing groups.
- **A session is a stretch of the agent's thread**, not a separate surface: the app opens the agent's
  own thread, whose newest conversation is the one just made.
