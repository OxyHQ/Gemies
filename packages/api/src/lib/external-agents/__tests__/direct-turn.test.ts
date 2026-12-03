/**
 * A 1:1 turn with an external agent (ADR 0030, 0043): the stream the app renders, with the CLI's work
 * shown as tool steps, and what the conversation keeps. The rules under test: a session's folder and
 * terminal session ride on the turn; each tool the CLI uses is one call and one result in the same
 * frames any tool's work uses; only what the daemon reported is sent; the conversation keeps the
 * tools beside the answer; a turn that fails writes no result for a call it never finished.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalActivity } from '../../../domain/external-agent.js';
import type { ApprovalStreamEvent, TurnApprovalsInput } from '../turn-approvals.js';

const state = vi.hoisted(() => ({
  session: undefined as { cwd: string; cliSessionId: string | null } | undefined,
  run: vi.fn(),
  save: vi.fn(),
  /** What `createTurnApprovals` was given, and what the tracker it made was asked to do. */
  approvals: {
    created: [] as TurnApprovalsInput[],
    onApproval: vi.fn(),
    close: vi.fn(async () => {}),
  },
  signal: vi.fn(),
}));

vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  findExternalSession: async () => state.session,
}));
vi.mock('../turn.js', () => ({ runExternalAgentTurn: state.run }));
vi.mock('../../realtime/publish.js', () => ({ signalStepOutput: state.signal }));
vi.mock('../../chat-lifecycle.js', () => ({ saveConversationResult: state.save }));
vi.mock('../turn-approvals.js', () => ({
  createTurnApprovals: (input: TurnApprovalsInput) => {
    state.approvals.created.push(input);
    return { onApproval: state.approvals.onApproval, close: state.approvals.close };
  },
}));

import fs from 'node:fs';
import path from 'node:path';
import { EXTERNAL_STEP_PREFIX, serveExternalDirectTurn } from '../direct-turn.js';

function fakeResponse() {
  const writes: string[] = [];
  return {
    writes,
    writableEnded: false,
    write: (chunk: string) => {
      writes.push(chunk);
      return true;
    },
    status: () => ({ json: vi.fn() }),
    json: vi.fn(),
  };
}

const sse = {
  ensureHeaders: vi.fn(),
  startKeepAlive: vi.fn(),
  stopKeepAlive: vi.fn(),
  done: vi.fn(),
  sent: true,
  writeError: vi.fn(),
};

const call = (activity: ExternalActivity[], response = 'all done') => {
  state.run.mockImplementation(async (input: { onActivity?: (a: ExternalActivity) => void }) => {
    for (const a of activity) input.onActivity?.(a);
    return { response, tokensUsed: 0, creditsCharged: 0 };
  });
};

async function serve(res: ReturnType<typeof fakeResponse>, extra: object = {}) {
  const activity = { set: vi.fn(), end: vi.fn() };
  const answered = await serveExternalDirectTurn({
    req: {} as never,
    res: res as never,
    sse: sse as never,
    requestId: 'req-1',
    modelId: 'model-x',
    stream: true,
    agentId: 'agent-1',
    messages: [{ role: 'user', content: 'fix the bug' }],
    lifecycle: { conversationId: 'conv-1', userId: 'u1' } as never,
    signal: new AbortController().signal,
    activity: activity as never,
    ...extra,
  });
  return { answered, activity };
}

const frames = (res: ReturnType<typeof fakeResponse>) =>
  res.writes.map((w) => {
    const event = /^event: (\S+)\n/.exec(w)?.[1];
    return {
      event,
      data: JSON.parse(
        w
          .replace(/^event: \S+\n/, '')
          .replace(/^data: /, '')
          .trim() || 'null',
      ),
    };
  });

const STARTED = '2026-12-03T10:00:00.000Z';

beforeEach(() => {
  vi.clearAllMocks();
  state.session = undefined;
  state.approvals.created.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date(STARTED));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('serveExternalDirectTurn', () => {
  it('ends a stopped turn as stopped, not as the agent failing, and stores nothing', async () => {
    const stop = new AbortController();
    const reason = new Error('turn_cancelled');
    state.run.mockImplementation(async () => {
      stop.abort(reason);
      return { response: '', tokensUsed: 0, creditsCharged: 0, error: 'Aborted' };
    });
    const onFailure = vi.fn();
    await expect(serve(fakeResponse(), { signal: stop.signal, onFailure })).rejects.toBe(reason);
    expect(onFailure).not.toHaveBeenCalled();
    expect(sse.writeError).not.toHaveBeenCalled();
    expect(state.save).not.toHaveBeenCalled();
    expect(sse.stopKeepAlive).toHaveBeenCalled();
    expect(state.approvals.close).toHaveBeenCalled();
  });

  it('keeps what a turn changed as one more step, naming its checkpoint', async () => {
    const changes = [
      { path: 'a.txt', operation: 'update', binary: false, additions: 1, deletions: 1 },
    ];
    state.run.mockImplementation(async (input: { onCheckpoint?: (c: unknown) => void }) => {
      input.onCheckpoint?.({ id: 'ckpt-1', files: 3, changes, shared: false, rewindable: true });
      return { response: 'done', tokensUsed: 0, creditsCharged: 0 };
    });
    const res = fakeResponse();
    const { activity } = await serve(res);

    const output = {
      status: 'done',
      checkpointId: 'ckpt-1',
      agentId: 'agent-1',
      files: 3,
      changes,
    };
    expect(state.save).toHaveBeenCalledWith(expect.anything(), 'done', [
      {
        toolCallId: `${EXTERNAL_STEP_PREFIX}checkpoint_ckpt-1`,
        toolName: 'Checkpoint',
        state: 'result',
        args: {},
        result: output,
      },
    ]);
    expect(frames(res).find((f) => f.event === 'alia.tool_result')?.data.output).toEqual(output);
    // Not a tool the CLI is using: nobody is shown one.
    expect(activity.set).not.toHaveBeenCalled();
  });

  it('hands the session’s folder and terminal session to the turn', async () => {
    state.session = { cwd: '/home/ana/app', cliSessionId: 'terminal-session-1' };
    call([]);
    await serve(fakeResponse());
    expect(state.run).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-1',
        threadKey: 'conv-1',
        cwd: '/home/ana/app',
        resumeId: 'terminal-session-1',
      }),
    );
  });

  it('requests bubble formatting only when the conversation opted in', async () => {
    call([]);
    await serve(fakeResponse(), { replyLayout: 'bubbles' });
    expect(state.run.mock.lastCall?.[0].replyLayout).toBe('bubbles');
    await serve(fakeResponse());
    expect(state.run.mock.lastCall?.[0]).not.toHaveProperty('replyLayout');
  });

  it('sends neither for a conversation that is not a session', async () => {
    call([]);
    await serve(fakeResponse());
    expect(state.run.mock.calls[0][0]).not.toHaveProperty('cwd');
    expect(state.run.mock.calls[0][0]).not.toHaveProperty('resumeId');
  });

  it('shows each tool as a call and then its result, in the frames any tool uses', async () => {
    call([
      { id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'running' },
      { id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'done' },
      { id: 'b', tool: 'Bash', summary: 'bun test', status: 'running' },
      { id: 'b', tool: 'Bash', summary: 'bun test', status: 'error' },
    ]);
    const res = fakeResponse();
    await serve(res);
    const toolFrames = frames(res).filter(
      (f) => f.event === 'alia.tool_result' || f.data?.choices?.[0]?.delta?.tool_calls,
    );
    expect(toolFrames).toHaveLength(4);
    const first = toolFrames[0].data.choices[0].delta.tool_calls[0];
    expect(first).toMatchObject({
      index: 0,
      id: 'ext_a',
      type: 'function',
      function: {
        name: 'Read',
        arguments: JSON.stringify({ summary: '/w/a.txt', startedAt: STARTED }),
      },
    });
    expect(toolFrames[1]).toEqual({
      event: 'alia.tool_result',
      data: {
        eventVersion: 1,
        tool_call_id: 'ext_a',
        name: 'Read',
        output: { status: 'done', summary: '/w/a.txt', durationMs: 0 },
      },
    });
    expect(toolFrames[2].data.choices[0].delta.tool_calls[0].index).toBe(1);
    expect(toolFrames[3].data.output.status).toBe('error');
  });

  it('keeps the tools beside the answer, and tells the person’s other screens a tool is in use', async () => {
    call([
      { id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'running' },
      { id: 'a', tool: 'Read', summary: '/w/a.txt', status: 'done' },
    ]);
    const { activity } = await serve(fakeResponse());
    expect(state.save).toHaveBeenCalledWith(expect.anything(), 'all done', [
      {
        toolCallId: 'ext_a',
        toolName: 'Read',
        state: 'result',
        args: { summary: '/w/a.txt', startedAt: STARTED },
        result: { status: 'done', summary: '/w/a.txt', durationMs: 0 },
      },
    ]);
    expect(activity.set).toHaveBeenCalledWith('tool', 'Read');
  });

  it('carries the patch of each file an edit changed in the result, streamed and kept', async () => {
    const changes = [
      {
        path: 'src/a.ts',
        operation: 'update' as const,
        binary: false,
        additions: 1,
        deletions: 1,
        patch:
          'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-b\n+c\n',
      },
    ];
    call([
      { id: 'e', tool: 'Edit', summary: 'src/a.ts', status: 'running' },
      { id: 'e', tool: 'Edit', summary: 'src/a.ts', status: 'done', changes },
    ]);
    const res = fakeResponse();
    await serve(res);
    const results = frames(res).filter((f) => f.event === 'alia.tool_result');
    expect(results).toHaveLength(1);
    const result = { status: 'done', summary: 'src/a.ts', durationMs: 0, changes };
    expect(results[0]?.data.output).toEqual(result);
    expect(state.save).toHaveBeenCalledWith(expect.anything(), 'all done', [
      expect.objectContaining({
        toolCallId: 'ext_e',
        state: 'result',
        args: { summary: 'src/a.ts', startedAt: STARTED },
        result,
      }),
    ]);
  });

  it('saves a turn with no tools as it always did', async () => {
    call([]);
    await serve(fakeResponse());
    expect(state.save).toHaveBeenCalledWith(expect.anything(), 'all done', undefined);
  });

  it('leaves a call that never finished without a result, and does not save a failed turn', async () => {
    state.run.mockImplementation(async (input: { onActivity?: (a: ExternalActivity) => void }) => {
      input.onActivity?.({ id: 'a', tool: 'Bash', summary: 'sleep 100', status: 'running' });
      return { response: '', tokensUsed: 0, creditsCharged: 0, error: 'offline' };
    });
    const res = fakeResponse();
    const { answered } = await serve(res);
    expect(answered).toBe(false);
    expect(frames(res).some((f) => f.event === 'alia.tool_result')).toBe(false);
    expect(state.save).not.toHaveBeenCalled();
  });
});

describe('serveExternalDirectTurn: a command’s output', () => {
  const stepsOf = (res: ReturnType<typeof fakeResponse>) =>
    frames(res).filter((f) => f.event === 'alia.tool_result');

  it('keeps what a command printed beside its exit code and how long it ran', async () => {
    state.run.mockImplementation(async (input: { onActivity?: (a: ExternalActivity) => void }) => {
      input.onActivity?.({ id: 'c', tool: 'Bash', summary: 'bun test', status: 'running' });
      input.onActivity?.({ id: 'c', tool: 'Bash', status: 'running', outputDelta: 'PASS a\n' });
      vi.advanceTimersByTime(1500);
      input.onActivity?.({ id: 'c', tool: 'Bash', status: 'running', outputDelta: 'FAIL b\n' });
      input.onActivity?.({
        id: 'c',
        tool: 'Bash',
        summary: 'bun test',
        status: 'error',
        exitCode: 1,
      });
      return { response: 'one failed', tokensUsed: 0, creditsCharged: 0 };
    });
    const res = fakeResponse();
    await serve(res);
    const result = {
      status: 'error',
      summary: 'bun test',
      durationMs: 1500,
      exitCode: 1,
      output: 'PASS a\nFAIL b\n',
    };
    expect(stepsOf(res)[0].data.output).toEqual(result);
    expect(state.save.mock.calls[0][2][0].result).toEqual(result);
  });

  it('takes the whole output from a daemon that reports it once the command ends', async () => {
    call([
      { id: 'c', tool: 'Shell', summary: 'ls', status: 'running' },
      { id: 'c', tool: 'Shell', summary: 'ls', status: 'done', output: 'a\nb\n', exitCode: 0 },
    ]);
    await serve(fakeResponse());
    expect(state.save.mock.calls[0][2][0].result).toMatchObject({ output: 'a\nb\n', exitCode: 0 });
  });

  it('says so when a command printed more than a step keeps, and keeps its end', async () => {
    const big = `${'x'.repeat(40_000)}END`;
    call([
      { id: 'c', tool: 'Bash', status: 'running' },
      { id: 'c', tool: 'Bash', status: 'done', output: big },
    ]);
    await serve(fakeResponse());
    const { output, outputTruncated } = state.save.mock.calls[0][2][0].result;
    expect(output.length).toBe(32 * 1024);
    expect(output.endsWith('END')).toBe(true);
    expect(outputTruncated).toBe(true);
  });

  it('follows a running command on its step topic, coalesced, for this person and conversation only', async () => {
    state.run.mockImplementation(async (input: { onActivity?: (a: ExternalActivity) => void }) => {
      input.onActivity?.({ id: 'c', tool: 'Bash', status: 'running' });
      for (const line of ['1\n', '2\n', '3\n']) {
        input.onActivity?.({ id: 'c', tool: 'Bash', status: 'running', outputDelta: line });
      }
      vi.advanceTimersByTime(300);
      input.onActivity?.({ id: 'c', tool: 'Bash', status: 'running', outputDelta: '4\n' });
      vi.advanceTimersByTime(300);
      return { response: 'ok', tokensUsed: 0, creditsCharged: 0 };
    });
    await serve(fakeResponse());
    expect(state.signal.mock.calls).toEqual([
      ['u1', 'conv-1', 'ext_c', { text: '1\n2\n3\n', truncated: false }],
      ['u1', 'conv-1', 'ext_c', { text: '1\n2\n3\n4\n', truncated: false }],
    ]);
  });

  it('streams to no one for a turn that has no conversation to follow it in', async () => {
    state.run.mockImplementation(async (input: { onActivity?: (a: ExternalActivity) => void }) => {
      input.onActivity?.({ id: 'c', tool: 'Bash', status: 'running', outputDelta: 'hi' });
      vi.advanceTimersByTime(1000);
      return { response: 'ok', tokensUsed: 0, creditsCharged: 0 };
    });
    await serve(fakeResponse(), { lifecycle: { userId: 'u1' } as never });
    expect(state.signal).not.toHaveBeenCalled();
  });
});

describe('the step id both sides know', () => {
  it('is the prefix the SDK recognises a work-log step by', () => {
    const sdk = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../../../../sdk/src/runtime/thread/agent-work.ts'),
      'utf8',
    );
    expect(/export const EXTERNAL_STEP_PREFIX = '([^']+)'/.exec(sdk)?.[1]).toBe(
      EXTERNAL_STEP_PREFIX,
    );
  });
});

describe('serveExternalDirectTurn: permission questions (ADR 0043 §5)', () => {
  const REQUEST = '11111111-2222-4333-8444-555555555555';
  const expiresAt = '2026-11-26T12:00:00.000Z';

  it('keeps the questions of this turn, in this conversation, for this person', async () => {
    call([]);
    await serve(fakeResponse());
    expect(state.approvals.created).toHaveLength(1);
    expect(state.approvals.created[0]).toMatchObject({
      agentId: 'agent-1',
      ownerOxyUserId: 'u1',
      conversationId: 'conv-1',
      turnId: 'req-1',
    });
    expect(state.run).toHaveBeenCalledWith(
      expect.objectContaining({ onApproval: state.approvals.onApproval }),
    );
  });

  it('writes a question with the answers it offers, and its closing, as the two events the conversation turns into a card', async () => {
    call([]);
    const res = fakeResponse();
    await serve(res);
    const { emit } = state.approvals.created[0] as TurnApprovalsInput;
    const options = [
      { id: 'allow', kind: 'allow' },
      { id: 'deny', kind: 'deny' },
    ] as const;
    emit({
      kind: 'request',
      requestId: REQUEST,
      tool: 'Bash',
      summary: 'bun test',
      expiresAt,
      options,
    } satisfies ApprovalStreamEvent);
    emit({ kind: 'resolved', requestId: REQUEST, outcome: 'allow_session', auto: true });
    expect(frames(res).filter((f) => f.event?.startsWith('alia.cli_permission'))).toEqual([
      {
        event: 'alia.cli_permission_request',
        data: {
          eventVersion: 1,
          requestId: REQUEST,
          agentId: 'agent-1',
          tool: 'Bash',
          summary: 'bun test',
          expiresAt,
          options,
        },
      },
      {
        event: 'alia.cli_permission_resolved',
        data: { eventVersion: 1, requestId: REQUEST, decision: 'allow_session', auto: true },
      },
    ]);
  });

  it('closes what is left open however the turn ended, before it says so', async () => {
    const order: string[] = [];
    state.approvals.close.mockImplementation(async () => {
      order.push('closed');
    });
    sse.writeError.mockImplementation(() => order.push('error written'));
    state.run.mockResolvedValue({
      response: '',
      tokensUsed: 0,
      creditsCharged: 0,
      error: 'That agent is offline: its computer is not connected to Alia right now.',
    });
    await serve(fakeResponse());
    expect(order).toEqual(['closed', 'error written']);

    order.length = 0;
    call([]);
    await serve(fakeResponse());
    expect(state.approvals.close).toHaveBeenCalledTimes(2);
  });

  it('keeps nothing when the response is not a stream, or has ended', async () => {
    call([]);
    await serve(fakeResponse(), { stream: false });
    expect(state.approvals.created).toHaveLength(0);

    const res = fakeResponse();
    await serve(res);
    res.writableEnded = true;
    const before = res.writes.length;
    (state.approvals.created[0] as TurnApprovalsInput).emit({
      kind: 'resolved',
      requestId: REQUEST,
      outcome: 'ended',
    });
    expect(res.writes).toHaveLength(before);
  });
});

describe('serveExternalDirectTurn: a turn that fails says why', () => {
  it('hands the reason to the caller, so the turn is not recorded as a generic failure', async () => {
    state.run.mockResolvedValue({
      response: '',
      tokensUsed: 0,
      creditsCharged: 0,
      error:
        '/home is not a folder this computer allows. Run `gemies allow /home` there to allow it.',
    });
    const reasons: string[] = [];
    const { answered } = await serve(fakeResponse(), { onFailure: (m: string) => reasons.push(m) });
    expect(answered).toBe(false);
    expect(reasons).toEqual([
      '/home is not a folder this computer allows. Run `gemies allow /home` there to allow it.',
    ]);
  });
});
