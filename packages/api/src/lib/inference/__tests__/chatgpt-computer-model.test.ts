/**
 * The person's own ChatGPT as a model (ADR 0047). The rules under test: it answers first; before
 * the first token ANY failure is answered by the Gemies model with one notice line; after the first
 * token the turn fails and nothing else answers; text only; what the computer answered is not
 * charged and a fallback is.
 */
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
} from '@ai-sdk/provider';
import { describe, expect, it, vi } from 'vitest';
import {
  COMPUTER_FALLBACK_NOTICE,
  chatgptComputerModel,
  newComputerTurnState,
  textPromptOf,
  type ComputerTurnRunner,
} from '../chatgpt-computer-model.js';

vi.mock('../../logger.js', () => {
  const channel = () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() });
  return { log: new Proxy({}, { get: channel }) };
});

const prompt = (...extra: LanguageModelV3Prompt): LanguageModelV3Prompt => [
  { role: 'system', content: 'You are Gemies.' },
  { role: 'user', content: [{ type: 'text', text: 'Hi' }] },
  ...extra,
];
const call = (p: LanguageModelV3Prompt = prompt()): LanguageModelV3CallOptions => ({ prompt: p });

function fakeKaana() {
  const doStream = vi.fn(async () => ({
    stream: new ReadableStream<LanguageModelV3StreamPart>({
      start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] });
        controller.enqueue({ type: 'text-start', id: 'kaana-text' });
        controller.enqueue({ type: 'text-delta', id: 'kaana-text', delta: 'From Gemies' });
        controller.enqueue({ type: 'text-end', id: 'kaana-text' });
        controller.enqueue({
          type: 'finish',
          finishReason: { unified: 'stop', raw: undefined },
          usage: {
            inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 3, text: 3, reasoning: 0 },
          },
        });
        controller.close();
      },
    }),
  }));
  const doGenerate = vi.fn(async () => ({
    content: [{ type: 'text' as const, text: 'From Gemies' }],
    finishReason: { unified: 'stop' as const, raw: undefined },
    usage: {
      inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 3, text: 3, reasoning: 0 },
    },
    warnings: [],
  }));
  const model = {
    specificationVersion: 'v3',
    provider: 'kaana',
    modelId: 'auto',
    supportedUrls: {},
    doStream,
    doGenerate,
  } as unknown as LanguageModelV3;
  return { model, doStream, doGenerate };
}

async function read(stream: ReadableStream<LanguageModelV3StreamPart>) {
  const parts: LanguageModelV3StreamPart[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
  }
}
const textOf = (parts: LanguageModelV3StreamPart[]) =>
  parts.map((part) => (part.type === 'text-delta' ? part.delta : '')).join('');

describe('what is sent to the computer', () => {
  it('is the system prompt as instructions and the conversation as text', () => {
    expect(
      textPromptOf([
        { role: 'system', content: 'S1' },
        { role: 'system', content: 'S2' },
        { role: 'user', content: [{ type: 'text', text: 'a' }] },
        { role: 'assistant', content: [{ type: 'text', text: 'b' }] },
        { role: 'user', content: [{ type: 'text', text: 'c' }] },
      ]),
    ).toEqual({
      instructions: 'S1\n\nS2',
      input: [
        { role: 'user', content: 'a' },
        { role: 'assistant', content: 'b' },
        { role: 'user', content: 'c' },
      ],
    });
  });

  it.each([
    [
      'an attachment',
      [
        {
          role: 'user' as const,
          content: [
            { type: 'text' as const, text: 'see' },
            { type: 'file' as const, mediaType: 'image/png', data: new Uint8Array([1]) },
          ],
        },
      ],
    ],
    [
      'a tool call',
      [
        { role: 'user' as const, content: [{ type: 'text' as const, text: 'x' }] },
        {
          role: 'assistant' as const,
          content: [{ type: 'tool-call' as const, toolCallId: 't', toolName: 'search', input: {} }],
        },
      ],
    ],
    [
      'a tool result',
      [
        { role: 'user' as const, content: [{ type: 'text' as const, text: 'x' }] },
        {
          role: 'tool' as const,
          content: [
            {
              type: 'tool-result' as const,
              toolCallId: 't',
              toolName: 'search',
              output: { type: 'text' as const, value: 'r' },
            },
          ],
        },
      ],
    ],
    ['nothing from the person', [{ role: 'system' as const, content: 'only' }]],
  ])('is nothing when the prompt carries %s: it goes to Gemies instead', (_name, p) => {
    expect(textPromptOf(p)).toBeNull();
  });
});

describe('streaming', () => {
  it('answers from the computer and never asks Gemies, with no usage to charge', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const run: ComputerTurnRunner = async ({ onDelta, instructions, input }) => {
      expect(instructions).toBe('You are Gemies.');
      expect(input).toEqual([{ role: 'user', content: 'Hi' }]);
      onDelta('Hel');
      onDelta('lo');
      return 'Hello';
    };
    const model = chatgptComputerModel({ state, run, fallback: kaana.model });
    const { stream } = await model.doStream(call());
    const parts = await read(stream);
    expect(textOf(parts)).toBe('Hello');
    expect(parts.at(-1)?.type).toBe('finish');
    expect(kaana.doStream).not.toHaveBeenCalled();
    expect(state).toEqual({ answeredByComputer: true, fellBack: false });
  });

  it('takes an answer the daemon returns whole', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const model = chatgptComputerModel({
      state,
      run: async () => 'All at once',
      fallback: kaana.model,
    });
    const { stream } = await model.doStream(call());
    expect(textOf(await read(stream))).toBe('All at once');
    expect(state.answeredByComputer).toBe(true);
  });

  it('falls back to Gemies, with one notice, when the computer fails before any token', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const model = chatgptComputerModel({
      state,
      run: async () => {
        throw new Error('The external agent is not connected');
      },
      fallback: kaana.model,
    });
    const { stream } = await model.doStream(call());
    const parts = await read(stream);
    expect(textOf(parts)).toBe(`${COMPUTER_FALLBACK_NOTICE}From Gemies`);
    // The notice sits right after stream-start, once.
    expect(parts[0]?.type).toBe('stream-start');
    expect(
      parts.filter((p) => p.type === 'text-delta' && p.delta === COMPUTER_FALLBACK_NOTICE),
    ).toHaveLength(1);
    expect(state).toEqual({ answeredByComputer: false, fellBack: true });
  });

  it('falls back when the computer answers with nothing', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const model = chatgptComputerModel({ state, run: async () => '  ', fallback: kaana.model });
    const { stream } = await model.doStream(call());
    expect(textOf(await read(stream))).toContain('From Gemies');
    expect(state.fellBack).toBe(true);
  });

  it('answers from Gemies, saying so, when the computer was not reachable to begin with', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const model = chatgptComputerModel({ state, run: null, fallback: kaana.model });
    const { stream } = await model.doStream(call());
    expect(textOf(await read(stream))).toBe(`${COMPUTER_FALLBACK_NOTICE}From Gemies`);
    expect(state).toEqual({ answeredByComputer: false, fellBack: true });
  });

  it('never sends an attachment to the computer', async () => {
    const kaana = fakeKaana();
    const run = vi.fn(async () => 'x');
    const model = chatgptComputerModel({
      state: newComputerTurnState(),
      run,
      fallback: kaana.model,
    });
    const { stream } = await model.doStream(
      call([
        {
          role: 'user',
          content: [{ type: 'file', mediaType: 'image/png', data: new Uint8Array([1]) }],
        },
      ]),
    );
    await read(stream);
    expect(run).not.toHaveBeenCalled();
    expect(kaana.doStream).toHaveBeenCalledTimes(1);
  });

  it('fails the turn, and asks nobody else, when the computer fails AFTER the first token', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const failure = new Error('connection lost');
    const model = chatgptComputerModel({
      state,
      run: async ({ onDelta }) => {
        onDelta('Partial');
        throw failure;
      },
      fallback: kaana.model,
    });
    const { stream } = await model.doStream(call());
    const parts = await read(stream);
    expect(textOf(parts)).toBe('Partial');
    expect(parts.at(-1)).toEqual({ type: 'error', error: failure });
    expect(kaana.doStream).not.toHaveBeenCalled();
    // Nothing fell back and nothing is billed twice: the handler refunds and fails the turn.
    expect(state.fellBack).toBe(false);
  });

  it('does not fall back when the person stopped the turn', async () => {
    const kaana = fakeKaana();
    const abort = new AbortController();
    const model = chatgptComputerModel({
      state: newComputerTurnState(),
      run: async () => {
        abort.abort(new Error('stopped'));
        throw new Error('Aborted');
      },
      fallback: kaana.model,
    });
    await expect(model.doStream({ ...call(), abortSignal: abort.signal })).rejects.toThrow();
    expect(kaana.doStream).not.toHaveBeenCalled();
  });

  it('once fallen back, the rest of the turn stays on Gemies without a second notice', async () => {
    const kaana = fakeKaana();
    const run = vi.fn(async () => {
      throw new Error('offline');
    });
    const model = chatgptComputerModel({
      state: newComputerTurnState(),
      run,
      fallback: kaana.model,
    });
    await read((await model.doStream(call())).stream);
    const second = await read((await model.doStream(call())).stream);
    expect(run).toHaveBeenCalledTimes(1);
    expect(textOf(second)).toBe('From Gemies');
  });
});

describe('generating', () => {
  it('answers from the computer, uncharged', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const model = chatgptComputerModel({ state, run: async () => 'Hello', fallback: kaana.model });
    const result = await model.doGenerate(call());
    expect(result.content).toEqual([{ type: 'text', text: 'Hello' }]);
    expect(kaana.doGenerate).not.toHaveBeenCalled();
    expect(state.answeredByComputer).toBe(true);
  });

  it('falls back with the notice in front of the answer', async () => {
    const kaana = fakeKaana();
    const state = newComputerTurnState();
    const model = chatgptComputerModel({
      state,
      run: async () => {
        throw new Error('offline');
      },
      fallback: kaana.model,
    });
    const result = await model.doGenerate(call());
    expect(result.content).toEqual([
      { type: 'text', text: COMPUTER_FALLBACK_NOTICE },
      { type: 'text', text: 'From Gemies' },
    ]);
    expect(state.fellBack).toBe(true);
  });
});
