import { describe, expect, it } from 'vitest';
import {
  buildAgentWork,
  formatStepDuration,
  isExternalStep,
  stepKind,
  workElapsedMs,
} from '../../src/runtime/thread/agent-work';
import type { ToolInvocation } from '../../src/runtime/types';

/**
 * A coding agent's turn as one work log. The rules under test: only an external agent's steps are
 * in it (a model's own tools and every card stay as they were drawn); a step's status is its own
 * (a call with no result is running in a live turn and interrupted after it, an error or a
 * non-zero exit is failed, a person's no is declined); and the log never reads "done" about work
 * that did not finish.
 */

const T0 = Date.parse('2026-12-03T10:00:00.000Z');

const step = (
  id: string,
  tool: string,
  result: Record<string, unknown> | undefined,
  args: Record<string, unknown> = {},
): ToolInvocation => ({
  toolCallId: `ext_${id}`,
  toolName: tool,
  state: result === undefined ? 'call' : 'result',
  args,
  ...(result === undefined ? {} : { result }),
});

describe('stepKind', () => {
  it.each([
    ['Bash', 'command'],
    ['Shell', 'command'],
    ['exec_command', 'command'],
    ['Read', 'read'],
    ['Edit', 'edit'],
    ['MultiEdit', 'edit'],
    ['Grep', 'search'],
    ['Web search', 'web'],
    ['WebFetch', 'web'],
    ['github · create_issue', 'tool'],
  ])('reads %s as %s', (tool, kind) => {
    expect(stepKind(tool)).toBe(kind);
  });
});

describe('buildAgentWork', () => {
  it('is nothing for a turn with no external agent in it', () => {
    expect(buildAgentWork(undefined, false)).toBeNull();
    expect(
      buildAgentWork(
        [{ toolCallId: 'call_1', toolName: 'webSearch', state: 'result', result: {} }],
        false,
      ),
    ).toBeNull();
  });

  it('recognises an external step by the id the server stores it under', () => {
    expect(isExternalStep({ toolCallId: 'ext_item_0' })).toBe(true);
    expect(isExternalStep({ toolCallId: 'call_1' })).toBe(false);
  });

  it('keeps the steps in the order they began, with what each is and how it ended', () => {
    const work = buildAgentWork(
      [
        step(
          'a',
          'Read',
          { status: 'done', summary: '/w/a.ts', durationMs: 120 },
          {
            summary: '/w/a.ts',
            startedAt: '2026-12-03T10:00:00.000Z',
          },
        ),
        step(
          'b',
          'Bash',
          { status: 'done', durationMs: 2400, exitCode: 0, output: 'PASS\n' },
          { summary: 'bun test', startedAt: '2026-12-03T10:00:01.000Z' },
        ),
      ],
      false,
    );
    expect(work?.steps.map((s) => [s.id, s.kind, s.target, s.status, s.durationMs])).toEqual([
      ['ext_a', 'read', '/w/a.ts', 'ok', 120],
      ['ext_b', 'command', 'bun test', 'ok', 2400],
    ]);
    expect(work?.steps[1]?.output).toEqual({ text: 'PASS\n', truncated: false });
    // Only a command (or a step that printed something) has output to open.
    expect(work?.steps.map((s) => s.hasOutput)).toEqual([false, true]);
    expect(work).toMatchObject({ running: 0, failed: 0, startedAt: T0 });
    expect(work && workElapsedMs(work, T0 + 99_999)).toBe(3400);
  });

  it('says a step failed on an error, a CLI error status or a non-zero exit', () => {
    const work = buildAgentWork(
      [
        step('a', 'Bash', { status: 'error', exitCode: 1 }),
        step('b', 'Bash', { status: 'done', exitCode: 2 }),
        step('c', 'Edit', { status: 'done', error: 'no such file' }),
        step('d', 'Bash', { status: 'done', exitCode: 0 }),
      ],
      false,
    );
    expect(work?.steps.map((s) => s.status)).toEqual(['failed', 'failed', 'failed', 'ok']);
    expect(work?.failed).toBe(3);
  });

  it('says a step the person declined was declined, not failed', () => {
    const work = buildAgentWork([step('a', 'Bash', { status: 'declined' })], false);
    expect(work?.steps[0]?.status).toBe('declined');
    expect(work?.failed).toBe(0);
  });

  it('runs a call with no result while the turn is live, and stops it when the turn is over', () => {
    const calls = [step('a', 'Bash', undefined, { startedAt: '2026-12-03T10:00:00.000Z' })];
    const live = buildAgentWork(calls, true);
    expect(live?.steps[0]?.status).toBe('running');
    expect(live?.running).toBe(1);
    // A running log is as long as `now` says; it has no end yet.
    expect(live && workElapsedMs(live, T0 + 5000)).toBe(5000);
    const over = buildAgentWork(calls, false);
    expect(over?.steps[0]?.status).toBe('interrupted');
    expect(over?.running).toBe(0);
  });

  it('has no elapsed time for a turn stored before steps carried times', () => {
    const work = buildAgentWork([step('a', 'Read', { status: 'done' })], false);
    expect(work && workElapsedMs(work, T0)).toBeUndefined();
  });

  it('marks a step whose output was cut to its tail', () => {
    const work = buildAgentWork(
      [step('a', 'Bash', { status: 'done', output: 'end', outputTruncated: true })],
      false,
    );
    expect(work?.steps[0]?.output).toEqual({ text: 'end', truncated: true });
  });
});

describe('formatStepDuration', () => {
  it('prints what a row has room for', () => {
    expect(formatStepDuration(340)).toBe('340ms');
    expect(formatStepDuration(2400)).toBe('2.4s');
    expect(formatStepDuration(12_000)).toBe('12s');
    expect(formatStepDuration(65_000)).toBe('1m 5s');
    expect(formatStepDuration(3_720_000)).toBe('1h 2m');
  });
});
