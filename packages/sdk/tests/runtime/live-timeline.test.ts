import { describe, expect, it } from 'vitest';
import { appendStreamBatch, liveTimeline } from '../../src/runtime/thread/live-timeline';
import { ALIA_GEMIE_ID } from '../../src/lib/alia-gemie';
import type { Message } from '../../src/runtime/types';

const row = (id: string, fields: Partial<Message> = {}): Message => ({
  id,
  role: 'assistant',
  content: '',
  ...fields,
});
const author = (id: string) => ({ id, name: id });
const empty = new Map<string, string>();

describe('the live conversation index', () => {
  it('keeps the same structure for text deltas and never inspects settled history again', () => {
    let visits = 0;
    const earlier = Array.from({ length: 300 }, (_, i) => row(String(i)));
    for (const message of earlier)
      Object.defineProperty(message, 'role', {
        get() {
          visits++;
          return 'assistant';
        },
      });
    const messages = [...earlier, row('pepe', { isStreaming: true })];
    const first = liveTimeline(messages);
    visits = 0;
    const updated = appendStreamBatch(messages, empty, 'Hello', 'thinking');
    const current = liveTimeline(updated);
    expect(visits).toBe(0);
    expect(current.shape).toBe(first.shape);
    expect(current.streaming).toEqual([
      expect.objectContaining({ id: 'pepe', content: 'Hello', thinking: 'thinking' }),
    ]);
    expect(current.live).toBe(updated);
    expect(messages.at(-1)?.content).toBe('');
    const edited = [...updated];
    edited[42] = row('replacement', { isStreaming: true });
    expect(liveTimeline(edited).streaming.map((m) => m.id)).toEqual(['replacement', 'pepe']);
  });

  it('keeps direct membership separate from group activity and releases settled writers', () => {
    const rows = [
      row('system', { role: 'system' }),
      row('you', { role: 'user' }),
      row('untagged', { isStreaming: true }),
      row('mira', { isStreaming: true, agentInfo: author('mira') }),
      row('alia', { isStreaming: true, agentInfo: author('alia') }),
      row('done', { isStreaming: true, agentInfo: author('mira'), turnOutcome: 'completed' }),
    ];
    const direct = liveTimeline(rows, ALIA_GEMIE_ID);
    expect(direct.live.map((m) => m.id)).toEqual(['you', 'untagged', 'alia']);
    expect(direct.streaming.map((m) => m.id)).toEqual(['untagged', 'alia']);
    expect(liveTimeline(rows).streaming.map((m) => m.id)).toEqual(['untagged', 'mira', 'alia']);
    const byMember = appendStreamBatch(
      rows,
      new Map([
        ['mira', 'A'],
        ['alia', 'B'],
      ]),
    );
    expect(liveTimeline(byMember, ALIA_GEMIE_ID).shape).toBe(direct.shape);
    expect(liveTimeline(byMember).streaming.map((m) => m.content)).toEqual(['', 'A', 'B']);
    const settled = byMember.map((m) => (m.id === 'alia' ? { ...m, isStreaming: false } : m));
    expect(liveTimeline(settled, ALIA_GEMIE_ID).streaming.map((m) => m.id)).toEqual(['untagged']);
  });

  it('preserves duplicate IDs, member-then-lead ordering and unchanged snapshots', () => {
    const messages = [
      row('toString', { content: 'a' }),
      row('other'),
      row('toString', { content: 'b' }),
    ];
    const changed = appendStreamBatch(messages, new Map([['toString', '1']]), '2');
    expect(changed.map((m) => m.content)).toEqual(['a1', '', 'b12']);
    expect(changed[1]).toBe(messages[1]);
    expect(appendStreamBatch(changed, new Map([['gone', 'text']]))).toBe(changed);
    expect(appendStreamBatch(changed, empty)).toBe(changed);
  });
});
