# Provider transcripts

What each coding CLI prints, replayed through its adapter by `../../transcript-replay.test.ts`.

| File | Origin |
| --- | --- |
| `claude-tools.*` | Recorded from Claude Code 2.1.335 (`-p --output-format stream-json`), 2026-12-03 |
| `codex-turn-failed.*` | Recorded from codex-cli 0.173.0 (`exec --json`), 2026-12-03: the service could not be reached. The stderr file is the tail of the run's stderr |
| `codex-tools.handwritten.*` | Written by hand, not recorded: the envelope of the recording above, with the item shapes `external/activity.ts` reads. Replace it with a recording |
| `opencode-tools.*` | Recorded from OpenCode 2.4.3 (`run`), 2026-12-03 |

`claude-tools.events.json` is what the adapter emits for that transcript: the same sequence it
emitted during the recording.

Each recording is one prompt in an empty folder holding `notes.txt`: read it, read a file that does
not exist, answer in a sentence.

## Recording a new one

1. Run the adapter with its `command` set to a script that runs the real CLI with `"$@"` and copies
   its stdout (and, for Codex, the `--output-last-message` file) aside.
2. Sanitize before committing: keep only the fields the format needs, which for a Claude Code edit
   includes the `tool_use_result` beside its result (`external/activity.ts`). Replace paths with
   `/workspace`, ids with fixed placeholders and the model with `recorded-model`. Remove account
   data (rate limits, usage, costs), tool, skill and server lists, signatures and partial tool
   input.
3. Never record in a folder with anything of yours in it.
