import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  link: undefined as unknown,
  run: vi.fn(),
}));

vi.mock('../../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../../db/agents/externalAgentRepository.js', () => ({
  hasExternalLink: async () => state.link !== undefined,
}));
vi.mock('../../logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { log: { general: child } };
});
vi.mock('../relay.js', () => {
  class ExternalAgentOfflineError extends Error {}
  return { ExternalAgentOfflineError, runExternalTurn: state.run };
});

import { isExternalAgent, runExternalAgentTurn } from '../turn.js';
import { ExternalAgentOfflineError } from '../relay.js';

beforeEach(() => {
  vi.clearAllMocks();
  state.link = undefined;
});

describe('isExternalAgent', () => {
  it('is true only for an agent with a live link', async () => {
    expect(await isExternalAgent('a1')).toBe(false);
    state.link = { agentId: 'a1' };
    expect(await isExternalAgent('a1')).toBe(true);
  });
});

describe('runExternalAgentTurn', () => {
  it('returns the answer, free of charge, and forwards the deltas', async () => {
    state.run.mockImplementation(async (input: { onDelta?: (t: string) => void }) => {
      input.onDelta?.('hi');
      return { response: 'hi there' };
    });
    const seen: string[] = [];
    const result = await runExternalAgentTurn({
      agentId: 'a1',
      task: 'hello',
      onTextDelta: (t) => seen.push(t),
    });
    expect(result).toEqual({ response: 'hi there', tokensUsed: 0, creditsCharged: 0 });
    expect(seen).toEqual(['hi']);
    expect(state.run.mock.calls[0][0]).toMatchObject({ agentId: 'a1', task: 'hello', history: [] });
  });

  it('normalizes split markers once through the live stream and keeps the same bubbles in the final answer', async () => {
    const raw = [
      'First thought.\n[',
      '[ne',
      'xt]]\r',
      '\nSecond thought.\n',
      '[[next]]\n',
      'Third.\n[[next]]\nFourth.',
    ];
    state.run.mockImplementation(async ({ onDelta }: { onDelta?: (text: string) => void }) => {
      for (const fragment of raw) onDelta?.(fragment);
      return { response: raw.join('') };
    });
    const seen: string[] = [];
    const result = await runExternalAgentTurn({
      agentId: 'a1',
      task: 'hello',
      replyLayout: 'bubbles',
      onTextDelta: (t) => seen.push(t),
    });
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run.mock.calls[0][0].task).toContain('[[next]]');
    expect(result.response).toBe('First thought.\u2029Second thought.\u2029Third.\n\nFourth.');
    expect(seen.join('')).toBe(result.response);
    expect(seen[0]).toBe('First thought.');
  });

  it('keeps a final-only answer from a daemon with no streamed text observer', async () => {
    state.run.mockResolvedValue({ response: 'First\n[[next]]\nSecond' });
    expect(
      (await runExternalAgentTurn({ agentId: 'a1', task: 'hello', replyLayout: 'bubbles' }))
        .response,
    ).toBe('First\u2029Second');
    expect((await runExternalAgentTurn({ agentId: 'a1', task: 'hello' })).response).toBe(
      'First\n[[next]]\nSecond',
    );
  });

  it('answers an offline agent with words the room can relay, never a throw', async () => {
    state.run.mockRejectedValue(new ExternalAgentOfflineError());
    const result = await runExternalAgentTurn({ agentId: 'a1', task: 'hello' });
    expect(result.response).toBe('');
    expect(result.error).toMatch(/offline/);
  });

  it('turns any other failure into an error value', async () => {
    state.run.mockRejectedValue(new Error('codex exited with 2'));
    const result = await runExternalAgentTurn({ agentId: 'a1', task: 'hello' });
    expect(result.error).toBe('codex exited with 2');
  });
});
