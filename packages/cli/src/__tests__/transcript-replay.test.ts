/**
 * Each adapter against what its CLI really prints (`fixtures/transcripts/README.md`): the events a
 * conversation is drawn from must stay the same. Hand-written frames cannot catch an adapter that
 * stops understanding a line the CLI sends between them.
 */
import { describe, expect, it } from 'vitest';
import { claudeRuntime } from '../external/claude.js';
import { codexRuntime } from '../external/codex.js';
import { opencodeRuntime } from '../external/opencode.js';
import { type PublicEvent, replayBinary, runAdapter, transcript } from './fixtures/replay.js';

const deltas = (events: PublicEvent[]): string[] =>
  events.flatMap((event) => ('delta' in event ? [event.delta] : []));
const withoutDeltas = (events: PublicEvent[]) => events.filter((event) => !('delta' in event));
const activity = (id: string, tool: string, status: string, summary?: string) => ({
  activity: { id, tool, ...(summary === undefined ? {} : { summary }), status },
});

describe('Claude Code', () => {
  it('emits the recorded run’s events, in order', async () => {
    const run = await runAdapter(claudeRuntime(replayBinary({ name: 'claude-tools' })));

    expect(run.error).toBeUndefined();
    expect(run.text).toBe(
      '`notes.txt` says "hello from the note." Reading `missing.txt` failed because the file does not exist, as expected.',
    );
    // Text deltas, each tool call starting and finishing, then the session; thinking and partial
    // tool input are not text.
    expect(run.events).toEqual(JSON.parse(transcript('claude-tools.events.json')));
  });
});

describe('Codex', () => {
  it('reports the session and each item of work, and answers from the last message', async () => {
    const run = await runAdapter(codexRuntime(replayBinary({ name: 'codex-tools.handwritten' })));

    expect(run).toEqual({
      text: 'notes.txt says hello.',
      events: [
        { session: '00000000-0000-4000-8000-000000000003' },
        activity('item_1', 'Shell', 'running', 'cat notes.txt'),
        activity('item_1', 'Shell', 'done', 'cat notes.txt'),
        activity('item_2', 'Shell', 'running', 'cat missing.txt'),
        activity('item_2', 'Shell', 'error', 'cat missing.txt'),
        // A finished edit names the files it changed; `codex exec --json` records nothing else of it.
        {
          activity: {
            ...activity('item_3', 'Edit', 'done', '/workspace/summary.md').activity,
            changes: [{ path: '/workspace/summary.md', operation: 'add' }],
          },
        },
        activity('item_4', 'notes · search', 'running'),
        activity('item_4', 'notes · search', 'done'),
        activity('item_5', 'Web search', 'done', 'plain text files'),
        { delta: 'notes.txt says hello.' },
      ],
    });
  });

  it('fails a recorded turn the service never answered, keeping its session', async () => {
    const run = await runAdapter(
      codexRuntime(replayBinary({ name: 'codex-turn-failed', exitCode: 1 })),
    );

    expect(run.events).toEqual([{ session: '00000000-0000-4000-8000-000000000002' }]);
    expect(run.text).toBeUndefined();
    expect(run.error).toMatch(/^codex exited with 1: /);
    expect(run.error).toContain(transcript('codex-turn-failed.stderr.txt').trim().slice(-200));
  });
});

describe('OpenCode', () => {
  it('answers with what it printed, and nothing it narrated on stderr', async () => {
    const run = await runAdapter(opencodeRuntime(replayBinary({ name: 'opencode-tools' })));
    const printed = transcript('opencode-tools.stdout.txt');

    expect(run.error).toBeUndefined();
    expect(run.text).toBe(
      '`notes.txt` contains the single line "hello from the note," and `missing.txt` does not exist.',
    );
    expect(withoutDeltas(run.events)).toEqual([]);
    expect(deltas(run.events).join('')).toBe(printed);
  });
});
