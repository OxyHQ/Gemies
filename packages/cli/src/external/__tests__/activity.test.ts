import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claudeActivity, codexActivity } from '../activity.js';
import type { ActivityEvent } from '../types.js';

/**
 * Shapes of `claude -p --output-format stream-json --verbose`, captured from the installed binary,
 * and of `codex exec --json` (its `exec_events.rs`).
 */

/**
 * Edits as each CLI records them, and the frames they become. The API reads the same file and puts
 * those frames through `sanitizeActivity` (`lib/external-agents/__tests__/cli-frames.test.ts`).
 */
const EDITS = JSON.parse(
  readFileSync(new URL('./fixtures/edit-activities.json', import.meta.url), 'utf8'),
) as { name: string; cli: 'claude' | 'codex'; events: unknown[]; frames: unknown[] }[];

describe('claudeActivity', () => {
  const use = (id: string, name: string, input: object) => ({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name, input }] },
  });
  const result = (id: string, isError = false) => ({
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', tool_use_id: id, content: 'SECRET OUTPUT', is_error: isError },
      ],
    },
  });

  it('reports a tool starting, then the same call finishing, with its target and no output', () => {
    const open = new Map<string, ActivityEvent>();
    expect(claudeActivity(use('t1', 'Read', { file_path: '/w/a.txt' }), open)).toEqual([
      { id: 't1', tool: 'Read', summary: '/w/a.txt', status: 'running' },
    ]);
    const done = claudeActivity(result('t1'), open);
    expect(done).toEqual([{ id: 't1', tool: 'Read', summary: '/w/a.txt', status: 'done' }]);
    expect(JSON.stringify(done)).not.toContain('SECRET');
    expect(open.size).toBe(0);
  });

  it('marks a failed call, and picks the command of Bash over everything else', () => {
    const open = new Map<string, ActivityEvent>();
    claudeActivity(
      use('t2', 'Bash', { command: 'bun   test\n--watch', description: 'Run tests' }),
      open,
    );
    expect(claudeActivity(result('t2', true), open)).toEqual([
      { id: 't2', tool: 'Bash', summary: 'bun test --watch', status: 'error' },
    ]);
  });

  it('ignores text blocks, results of calls it never saw, and anything that is not an event', () => {
    const open = new Map<string, ActivityEvent>();
    expect(
      claudeActivity(
        { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } },
        open,
      ),
    ).toEqual([]);
    expect(claudeActivity(result('unknown'), open)).toEqual([]);
    expect(claudeActivity(null, open)).toEqual([]);
    expect(claudeActivity({ type: 'result' }, open)).toEqual([]);
  });

  it('shortens a long target', () => {
    const [started] = claudeActivity(use('t3', 'Bash', { command: 'x'.repeat(500) }), new Map());
    expect(started.summary?.length).toBe(160);
    expect(started.summary?.endsWith('…')).toBe(true);
  });
});

describe('codexActivity', () => {
  it('reports a command starting and finishing, without the shell wrapper or its output', () => {
    const started = codexActivity({
      type: 'item.started',
      item: {
        id: 'item_1',
        type: 'command_execution',
        command: "/bin/bash -lc 'cat a.txt'",
        aggregated_output: '',
        exit_code: null,
        status: 'in_progress',
      },
    });
    expect(started).toEqual([
      { id: 'item_1', tool: 'Shell', summary: 'cat a.txt', status: 'running' },
    ]);
    const done = codexActivity({
      type: 'item.completed',
      item: {
        id: 'item_1',
        type: 'command_execution',
        command: "/bin/bash -lc 'cat a.txt'",
        aggregated_output: 'SECRET\n',
        exit_code: 0,
        status: 'completed',
      },
    });
    expect(done).toEqual([{ id: 'item_1', tool: 'Shell', summary: 'cat a.txt', status: 'done' }]);
    expect(JSON.stringify(done)).not.toContain('SECRET');
  });

  it('marks a command that exited non-zero as failed', () => {
    const [failed] = codexActivity({
      type: 'item.completed',
      item: {
        id: 'i',
        type: 'command_execution',
        command: 'false',
        exit_code: 1,
        status: 'completed',
      },
    });
    expect(failed.status).toBe('error');
  });

  it('names the files of a change, a web search and a tool call', () => {
    expect(
      codexActivity({
        type: 'item.completed',
        item: {
          id: 'f',
          type: 'file_change',
          status: 'completed',
          changes: [
            { path: 'a.ts', kind: 'update' },
            { path: 'b.ts', kind: 'add' },
          ],
        },
      }),
    ).toEqual([
      {
        id: 'f',
        tool: 'Edit',
        summary: 'a.ts, b.ts',
        status: 'done',
        changes: [
          { path: 'a.ts', operation: 'update' },
          { path: 'b.ts', operation: 'add' },
        ],
      },
    ]);
    expect(
      codexActivity({
        type: 'item.started',
        item: { id: 'w', type: 'web_search', query: 'bun docs' },
      }),
    ).toEqual([{ id: 'w', tool: 'Web search', summary: 'bun docs', status: 'running' }]);
    expect(
      codexActivity({
        type: 'item.completed',
        item: {
          id: 'm',
          type: 'mcp_tool_call',
          server: 'gemies',
          tool: 'sendMessage',
          status: 'completed',
        },
      }),
    ).toEqual([{ id: 'm', tool: 'gemies · sendMessage', status: 'done' }]);
  });

  it('says nothing about the agent’s own messages, reasoning, or events it does not know', () => {
    expect(
      codexActivity({
        type: 'item.completed',
        item: { id: 'a', type: 'agent_message', text: 'hello' },
      }),
    ).toEqual([]);
    expect(codexActivity({ type: 'thread.started', thread_id: 'x' })).toEqual([]);
    expect(codexActivity({ type: 'item.started', item: { type: 'command_execution' } })).toEqual(
      [],
    );
    expect(codexActivity('junk')).toEqual([]);
  });
});

describe('what a finishing edit reports', () => {
  it.each(EDITS)('$name', ({ cli, events, frames }) => {
    const open = new Map<string, ActivityEvent>();
    expect(
      events.flatMap((event) =>
        cli === 'claude' ? claudeActivity(event, open) : codexActivity(event),
      ),
    ).toEqual(frames);
  });

  /** The finishing report of one Claude Code call whose result records `recorded`. */
  function finish(tool: string, recorded: unknown, isError = false): ActivityEvent {
    const open = new Map<string, ActivityEvent>([['t', { id: 't', tool, status: 'running' }]]);
    const [done] = claudeActivity(
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 't', is_error: isError }] },
        tool_use_result: recorded,
      },
      open,
    );
    return done;
  }

  const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }];
  const edit = { filePath: '/w/a', originalFile: 'a\n', structuredPatch: patch };

  it('is nothing for a tool that edits no file, whatever its result records', () => {
    for (const tool of ['Read', 'Bash', 'mcp__gemies__sendMessage']) {
      expect(finish(tool, { ...edit, content: 'SECRET' })).toEqual({
        id: 't',
        tool,
        status: 'done',
      });
    }
  });

  it('is nothing for an edit that failed and recorded only its error', () => {
    expect(finish('Edit', 'Error: String to replace not found in file.', true)).toEqual({
      id: 't',
      tool: 'Edit',
      status: 'error',
    });
    expect(finish('NotebookEdit', { notebook_path: '/w/n', error: 'no such cell' })).toEqual({
      id: 't',
      tool: 'NotebookEdit',
      status: 'done',
    });
  });

  it('keeps what was recorded of an edit whose result is an error', () => {
    expect(finish('Edit', edit, true).changes).toEqual([
      { path: '/w/a', operation: 'update', before: 'a\n' },
    ]);
  });

  it('does not guess which of two results a record belongs to', () => {
    const open = new Map<string, ActivityEvent>([
      ['a', { id: 'a', tool: 'Edit', status: 'running' }],
      ['b', { id: 'b', tool: 'Edit', status: 'running' }],
    ]);
    const done = claudeActivity(
      {
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'a' },
            { type: 'tool_result', tool_use_id: 'b' },
          ],
        },
        tool_use_result: edit,
      },
      open,
    );
    expect(done.map((activity) => activity.changes)).toEqual([undefined, undefined]);
  });

  it('drops a patch it cannot read whole', () => {
    const broken = { ...edit, structuredPatch: [...patch, { oldStart: 'x' }] };
    expect(finish('Edit', broken)).not.toHaveProperty('diff');
  });

  it('leaves out a text Gemies would not read, and keeps the patch', () => {
    const done = finish('Edit', { ...edit, originalFile: 'x'.repeat(1_000_001) });
    expect(done.diff).toBe('@@ -1,1 +1,1 @@\n-a\n+b\n');
    expect(done.changes).toEqual([{ path: '/w/a', operation: 'update' }]);
  });

  it('sends one side of an unpatched update with neither, never as if nothing changed', () => {
    const huge = 'x'.repeat(1_000_001);
    const record = { type: 'update', filePath: '/w/a', structuredPatch: [] };
    for (const sides of [
      { originalFile: huge, content: 'new' },
      { originalFile: 'old', content: huge },
      { originalFile: null, content: 'new' },
    ]) {
      expect(finish('Write', { ...record, ...sides }).changes).toEqual([
        { path: '/w/a', operation: 'update' },
      ]);
    }
  });

  const fileChange = (changes: unknown[], status = 'completed', type = 'item.completed') =>
    codexActivity({ type, item: { id: 'f', type: 'file_change', status, changes } })[0];

  it('is nothing for a Codex change that failed, was declined or has not finished', () => {
    const changes = [{ path: 'a', kind: 'update' }];
    expect(fileChange(changes, 'failed')).not.toHaveProperty('changes');
    expect(fileChange(changes, 'in_progress', 'item.started')).not.toHaveProperty('changes');
  });

  it('reports a Codex change as recorded, inventing no rename, contents or unknown kind', () => {
    // `exec --json` names a moved file by where it was and calls it an update.
    const done = fileChange([
      { path: 'old.ts', kind: 'update' },
      { path: 'a', kind: 'chmod' },
      { kind: 'add' },
      null,
    ]);
    expect(done.changes).toEqual([{ path: 'old.ts', operation: 'update' }]);
    expect(done).not.toHaveProperty('diff');
  });

  it('names at most the files a report may carry', () => {
    const changes = Array.from({ length: 120 }, (_, i) => ({ path: `f${i}`, kind: 'add' }));
    expect(fileChange(changes).changes).toHaveLength(100);
  });
});
