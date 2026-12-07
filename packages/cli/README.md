# @gemies/cli

Gemies on your computer. `gemies connect <code> --cli claude|codex|opencode` pairs this machine and
keeps Claude Code, Codex or OpenCode connected to Gemies as one of your gemies, as a per-user
background service that starts at login. Nothing listens on the machine: the daemon dials Gemies and
drives the CLI you are already signed in to.

```bash
gemies connect AB12-CD34-EF56-GH78 --cli claude   # pair and install the service
gemies status                                     # the service, the agents, the last log lines
gemies disconnect [--forget]                      # stop and remove the service
```

Decisions: [ADR 0030](../../docs/adr/0030-external-agents.md),
[0038](../../docs/adr/0038-external-agents-connect-with-their-own-credential.md),
[0043](../../docs/adr/0043-external-agents-are-machines-with-sessions.md).

## ChatGPT on your computer

`gemies connect <code> --cli chatgpt` lets your own ChatGPT plan answer your own Gemies turns while
the daemon runs. It signs you in with ChatGPT in your browser (a one-time loopback sign-in on
127.0.0.1), asks you to say yes in plain words, and only then redeems the code from Gemies Settings.
Your ChatGPT sign-in stays in a private file on this computer and is only sent to OpenAI, never to
Gemies. Only your own one-to-one chat turns are answered, and nothing else runs. It is behind a switch
on the Gemies side (`GEMIES_CHATGPT_RELAY_ENABLED`) and does not appear in Settings until it is on
([ADR 0047](../../docs/adr/0047-chatgpt-on-your-computer.md)).

- `--model <id>` picks the model (default: the first one your plan lists).
- `gemies consent` shows whether consent is on; `gemies consent --revoke` stops it at once and tells
  Gemies; `gemies consent --grant` asks again. Gemies Settings has the same switch, and both have to
  be on.
- `gemies connect --cli chatgpt` (no code) signs in again after a sign-out.
- `gemies disconnect` signs this computer out of ChatGPT and deletes the stored tokens. To remove the
  app on the ChatGPT side too, disconnect it in ChatGPT Settings.

## Route traffic through this computer

**New in 1.10.0.** Some sites refuse datacenter addresses. Your gemie's browser can reach the web
through your own computer instead. It is off unless you say yes in two places: here, and in Gemies
Settings → Connect external Gemie → Route traffic through this computer.

```bash
gemies connect <code> --cli network     # a computer connected only for this (code from Settings)
gemies connect <code> --cli network --no-service && gemies serve   # in the foreground instead
gemies egress on                        # a computer already paired for a Gemie
gemies egress off                       # stops at once, and switches it off in Gemies too
gemies egress                           # where it stands, and what it carried today
```

While it is on, websites your gemie's browser visits see this computer's IP address and network,
including when your gemie works in the background. Only your own gemies' browser traffic is carried.
Nothing listens on this computer: the connections travel over the socket the daemon already holds
open. It connects only to public addresses on ports 80 and 443: never this computer, its networks,
private or link-local ranges or cloud metadata, and it resolves names itself and connects to the
address it checked. It carries at most 64 connections at once, 256 MB a connection and 2 GB a day.
If this computer goes offline or you switch it off, the open browser session stops reaching
anything; it never continues from another address
([ADR 0053](../../docs/adr/0053-route-browser-traffic-through-your-computer.md)).

## What the conversation shows

Each tool Claude Code or Codex uses appears as a step with its name and target. A command's output
is not sent. An edit also sends what the CLI recorded of the files it changed, which Gemies shows as
a diff: from Claude Code the patch and the file's text, from Codex only the paths and whether each
file was added, updated or deleted. OpenCode reports no steps.

**Changed in 1.8.0:** before it, steps carried no file contents. A paired computer gets the new
version by running `npx @gemies/cli@latest connect`.

## Access, status and logs

**Changed in 1.7.0: new coding-agent pairings are read-only by default.** `gemies connect <code> --cli
codex|claude|opencode` used to let the agent edit files in its working directory unless you passed
`--read-only`. It now starts read-only; pass `--write` to let it edit files. `--read-only` is still
accepted. Agents already paired keep the access they had, and `gemies connect --write` or
`--read-only` (without a code, optionally with `--agent <id>`) changes it deliberately. The connect
output and `gemies status` show the access level of each agent.

`gemies connect` and `gemies status` read a small status file written by the running service instead
of scanning its log. `status` reports connected or offline, the last error, the daemon version,
per-agent connection and access, and whether the service runs after a reboot (on Linux, with the exact
`sudo loginctl enable-linger "$(id -un)"` command when it does not). It also lists agents paired by
Codea 3.x that need reconnecting. `gemies logs [--follow] [-n <lines>]` prints the end of the daemon's
log, with no service installed.

## Checkpoints

**New in 1.9.0.** When an agent that may write (`--write`) answers a turn in a folder under git, the
daemon snapshots the folder before and after, on hidden refs under `refs/gemies/checkpoints/` that are
on no branch. Your index, branch and commits are not touched, ignored files are left out, and the refs
are deleted after 30 days. Gemies shows what the turn changed. Where reverting is switched on, it can
ask this computer to restore only the files those turns changed; the daemon refuses when anything else
changed them, another agent was writing in the folder, the branch moved, or the session was started in
a terminal ([ADR 0052](../../docs/adr/0052-external-agent-checkpoints.md)).

Third-party notices ship in `THIRD_PARTY_NOTICES.md`.

It keeps the on-disk names the Codea CLI used (`codea` data directory, `codea.service`,
`alia-codea-cli` settings) so a machine paired with `codea connect` carries over without pairing again.
