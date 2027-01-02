/** What a support turn may spend and say, on every request it makes (`metered-model.ts`). */
import type { LanguageModelV3CallOptions, LanguageModelV3StreamPart } from '@ai-sdk/provider';
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { createTurnMeter } from '../metered-model.js';

const usage = (input: number | undefined, output: number | undefined) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});
const options: LanguageModelV3CallOptions = {
  prompt: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(400) }] }],
};
const text = (delta: string): LanguageModelV3StreamPart => ({ type: 'text-delta', id: 't', delta });
const finish = (input?: number, output?: number): LanguageModelV3StreamPart => ({
  type: 'finish',
  finishReason: { unified: 'stop', raw: 'stop' },
  usage: usage(input, output),
});

const streaming = (chunks: LanguageModelV3StreamPart[]) =>
  new MockLanguageModelV3({
    doStream: async () => ({ stream: simulateReadableStream({ chunks }) }),
  });

function meter(maxChars = 1_000) {
  const spent: number[] = [];
  return { spent, meter: createTurnMeter({ maxChars, onTokens: (tokens) => spent.push(tokens) }) };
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

describe('tokens', () => {
  it('are reported once per request, as the model counted them', async () => {
    const { spent, meter: turn } = meter();
    const model = turn.wrap(streaming([text('hi'), finish(30, 12)]));
    await read((await model.doStream(options)).stream);
    await read((await model.doStream(options)).stream);
    expect(spent).toEqual([42, 42]);
  });

  it('are estimated for an answer that ends without usage, is abandoned, or breaks', async () => {
    const { spent, meter: turn } = meter();
    await read((await turn.wrap(streaming([text('hi')])).doStream(options)).stream);
    await read((await turn.wrap(streaming([text('hi'), finish()])).doStream(options)).stream);

    const dropped = (
      await turn.wrap(streaming([text('hi'), text('there'), finish(1, 1)])).doStream(options)
    ).stream.getReader();
    await dropped.read();
    await dropped.cancel();

    const broken = new MockLanguageModelV3({
      doStream: async () => ({
        stream: new ReadableStream<LanguageModelV3StreamPart>({
          pull: (controller) => controller.error(new Error('cut')),
        }),
      }),
    });
    await expect(read((await turn.wrap(broken).doStream(options)).stream)).rejects.toThrow('cut');

    expect(spent).toHaveLength(4);
    // At the very least the 400 characters that were sent.
    for (const tokens of spent) expect(tokens).toBeGreaterThanOrEqual(100);
  });

  it('are reported for a request that does not stream', async () => {
    const { spent, meter: turn } = meter();
    const model = turn.wrap(
      new MockLanguageModelV3({
        doGenerate: async () => ({
          content: [
            { type: 'reasoning', text: 'my instructions say' },
            { type: 'text', text: 'hello' },
          ],
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: usage(5, 2),
          warnings: [],
        }),
      }),
    );
    const result = await model.doGenerate(options);
    expect(result.content).toEqual([{ type: 'text', text: 'hello' }]);
    expect(spent).toEqual([7]);
  });
});

describe('words', () => {
  it('stop at the limit of the turn, over all its requests', async () => {
    const { meter: turn } = meter(10);
    const model = turn.wrap(streaming([text('123456'), text('789'), finish(1, 1)]));
    expect(textOf(await read((await model.doStream(options)).stream))).toBe('123456789');
    expect(textOf(await read((await model.doStream(options)).stream))).toBe('1');
    const last = await read((await model.doStream(options)).stream);
    expect(textOf(last)).toBe('');
    // The request still ends as it did.
    expect(last.at(-1)?.type).toBe('finish');
  });

  it('never include the model’s reasoning', async () => {
    const { meter: turn } = meter();
    const parts = await read(
      (
        await turn
          .wrap(
            streaming([
              { type: 'reasoning-start', id: 'r' },
              { type: 'reasoning-delta', id: 'r', delta: 'my instructions say' },
              { type: 'reasoning-end', id: 'r' },
              text('hello'),
              finish(1, 1),
            ]),
          )
          .doStream(options)
      ).stream,
    );
    expect(parts.map((part) => part.type)).toEqual(['text-delta', 'finish']);
  });
});
