import { streamText, type TextStreamPart, type ToolSet } from 'ai';
import { MockLanguageModelV3, simulateReadableStream } from 'ai/test';
import { describe, expect, it, vi } from 'vitest';
import { bubbleReplyOptions, replyBubbleTransform } from '../reply-bubbles.js';
import { runChunks } from './stream-harness.js';

vi.mock('../../logger.js', () => {
  const child = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { createLogger: () => child, log: { v1: child, chat: child, general: child } };
});

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const BREAK = '\u2029';
const textDelta = (text: string) => ({ type: 'text-delta' as const, id: 'text', text });

async function normalized(chunks: string[], transform = replyBubbleTransform()) {
  const stream = new ReadableStream<TextStreamPart<ToolSet>>({
    start(controller) {
      controller.enqueue({ type: 'text-start', id: 'text' });
      for (const chunk of chunks) controller.enqueue(textDelta(chunk));
      controller.enqueue({ type: 'text-end', id: 'text' });
      controller.close();
    },
  }).pipeThrough(transform({ tools: {}, stopStream: () => {} }));
  let text = '';
  for await (const event of stream) {
    if (event.type === 'text-delta') text += event.text;
  }
  return text;
}

describe('bubble markers', () => {
  it('streams prose immediately and keeps an ambiguous marker prefix off the wire', async () => {
    const stream = replyBubbleTransform()({ tools: {}, stopStream: () => {} });
    const reader = stream.readable.getReader();
    const writer = stream.writable.getWriter();
    const first = reader.read();
    await writer.write(textDelta('Still working'));
    expect((await first).value).toEqual(textDelta('Still working'));

    const second = reader.read();
    await writer.write(textDelta('.\n\n[[ne'));
    expect((await second).value).toEqual(textDelta('.'));
    const next = reader.read();
    await writer.write(textDelta('xt]]\n\nFinished.'));
    expect((await next).value).toEqual(textDelta(`${BREAK}Finished.`));
    const done = reader.read();
    await writer.close();
    expect((await done).done).toBe(true);
  });

  it('converts only complete boundaries with visible text on each side', async () => {
    const pieces = [...'[[next]]\r\nFirst\r\n\r\n[[next]] \r\n\r\n[[next]]\r\nSecond\r\n[[n'];
    expect(await normalized(pieces)).toBe(`First${BREAK}Second`);
    expect(await normalized([...'[[next]]\n[[n'])).toBe('');
    expect(await normalized([...'First\n[[n\nSecond'])).toBe('First\nSecond');
    expect(await normalized(['A [[next]] word.\n[[next]] is a literal reference.'])).toBe(
      'A [[next]] word.\n[[next]] is a literal reference.',
    );
  });

  it('preserves Markdown, fenced code, and multiline inline code exactly', async () => {
    const markdown = [
      '**First thought**  ',
      '- One',
      '',
      '````md',
      '```',
      '[[next]]',
      '````',
      '~~~text',
      '[[next]]',
      '~~~',
      'Literal ``a',
      '[[next]]',
      'b`` and `[[next]]`',
      '',
      '- ~~~text',
      '  [[next]]',
      '  ~~~',
      '- ```text',
      '  [[next]]',
      '  ```',
      '',
      '    [[next]]',
      '\t[[next]]',
    ].join('\n');
    const input = `${markdown}\n\n[[next]]\n\n> Another thought`;
    expect(await normalized([...input])).toBe(`${markdown + BREAK}> Another thought`);
  });

  it('keeps multiline parameters in the existing text-tool protocol intact', async () => {
    const markup =
      '<｜DSML｜invoke name="search"><｜DSML｜parameter name="query" string="true">' +
      'A line\n[[next]]\nAnother line' +
      '</｜DSML｜parameter></｜DSML｜invoke>';
    const transform = replyBubbleTransform({ preserveToolMarkup: true });
    expect(await normalized([...`Let me check.\n${markup}`], transform)).toBe(
      `Let me check.\n${markup}`,
    );
  });

  it('shares the limit with a tools-disabled answer stream in the same turn', async () => {
    const transform = replyBubbleTransform();
    expect(await normalized(['First\n[[next]]\nSecond'], transform)).toBe(`First${BREAK}Second`);
    expect(await normalized(['Third\n[[next]]\nFourth\n[[next]]\nFifth'], transform)).toBe(
      `Third${BREAK}Fourth\n\nFifth`,
    );
  });

  it('sends the same normalized text as the reply the API hands to storage', async () => {
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'stream-start', warnings: [] },
            { type: 'text-start', id: 'answer' },
            { type: 'text-delta', id: 'answer', delta: 'Saved the draft.\n[[ne' },
            { type: 'text-delta', id: 'answer', delta: 'xt]]\nIt is ready to send.' },
            { type: 'text-end', id: 'answer' },
            { type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage },
          ],
          initialDelayInMs: null,
          chunkDelayInMs: null,
        }),
      }),
    });
    const result = streamText({
      model,
      prompt: 'How did it go?',
      ...bubbleReplyOptions('Be concise.', { preserveToolMarkup: true }),
    });
    const chunks = [];
    for await (const chunk of result.fullStream) chunks.push(chunk);
    const { assistantResponse, written } = await runChunks(chunks);
    const wire = written
      .filter((line) => line.startsWith('data: {'))
      .map((line) => JSON.parse(line.slice(6)).choices[0].delta.content ?? '')
      .join('');
    expect(wire).toBe(`Saved the draft.${BREAK}It is ready to send.`);
    expect(assistantResponse).toBe(wire);
    expect(await result.text).toBe(wire);
    expect(model.doStreamCalls).toHaveLength(1);
    expect(model.doStreamCalls[0].prompt[0]).toMatchObject({
      role: 'system',
      content: expect.stringContaining('Be concise.\n\nOccasionally'),
    });
  });
});
