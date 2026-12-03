import { expect, it, vi } from 'vitest';
import { textExchange } from '../../../src/components/thread/exchange-rows';
import type { Message } from '../../../src/runtime/types';

// Use the published pure classifier without loading React Native's view module into the Node runner.
vi.mock('@oxy.so/bloom/message-bubble', async () => {
  const { createRequire } = await import('node:module');
  const { dirname, join } = await import('node:path');
  const require = createRequire(import.meta.url);
  return require(
    join(
      dirname(require.resolve('@oxy.so/bloom/package.json')),
      'lib/commonjs/message-bubble/standalone-emoji.js',
    ),
  );
});

const mira = { id: 'agent-mira', name: 'Mira' };
const first: Message = {
  id: 'turn-one',
  role: 'assistant',
  content: 'Here it is.\u2029One more thing.',
  agentInfo: mira,
};
const second: Message = {
  id: 'turn-two',
  role: 'assistant',
  content: 'Tomorrow works.',
  agentInfo: mira,
};
it('uses the same segment addresses for the author, its consecutive bubbles and selection', () => {
  const transcript = textExchange([first, second], new Map([['turn-one', 'Today 4:01 AM']]));
  expect(
    transcript?.rows.map(({ author, continues, day, text }) => [author, continues, day, text]),
  ).toEqual([
    ['Mira', false, 'Today 4:01 AM', 'Here it is.'],
    ['', true, '', 'One more thing.'],
    ['', true, '', 'Tomorrow works.'],
  ]);
  expect(transcript?.parts.get('["turn-one",1]')).toEqual({
    messageId: first.id,
    index: 1,
    text: 'One more thing.',
  });
  expect(transcript?.authors.size).toBe(1);
  expect(transcript?.rows.map((row) => row.canCopy)).toEqual([false, true, true]);
  expect(transcript?.copyByRow.get('["turn-one",1]')).toBe(first.content);
  expect(transcript?.copyByRow.has('["turn-one",0]')).toBe(false);
});
it.each<Partial<Message>>([
  { content: '**Bold text**' },
  { agentInfo: undefined },
  { content: '# Heading' },
  { content: '😊' },
  { content: 'https://oxy.so' },
  { content: 'First paragraph\n\nSecond paragraph' },
  { reactions: ['👍'] },
  { isStreaming: true },
  { toolInvocations: [{ toolCallId: 'id', toolName: 'tool', state: 'result' }] },
  { content: [{ type: 'poll', question: 'When?', options: [] }] },
  { replyTo: { messageId: 'prev', role: 'user', text: 'A quote' } },
])(
  'keeps the complete existing thread when it needs unsupported presentation or actions (%o)',
  (change) => {
    expect(textExchange([first, { ...second, ...change }], new Map())).toBeNull();
  },
);

it('uses one local HTTP preview only when the viewport can render it and keeps the original selection', () => {
  const url = 'https://example.com/release?version=3#notes';
  const message = { ...second, content: url };
  const exchange = textExchange([message], new Map(), true);
  expect(exchange?.rows[0]?.link).toEqual({ url, siteName: 'example.com', title: url });
  expect(exchange && Array.from(exchange.parts.values(), (part) => part.text)).toEqual([url]);
  expect(textExchange([message], new Map(), false)).toBeNull();
  const outgoing = { ...message, role: 'user' as const, agentInfo: undefined };
  expect(textExchange([outgoing], new Map())).toBeNull();
  expect(textExchange([outgoing], new Map(), true)?.rows[0]?.link?.url).toBe(url);
  for (const content of [
    `Read ${url}`,
    `**${url}**`,
    'https://person:password@example.com/private',
  ]) {
    expect(textExchange([{ ...message, content }], new Map(), true)).toBeNull();
  }
});
