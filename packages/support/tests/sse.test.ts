import { describe, expect, it } from 'vitest';
import { createSseReader } from '../src/sse';

const STREAM =
  'event: alia.conversation\ndata: {"conversationId":"c1"}\n\n' +
  'data: {"choices":[{"delta":{"content":"Hi"}}]}\r\n\r\n' +
  'data: line one\ndata: line two\n\n' +
  'data: [DONE]\n\n';
const EXPECTED = [
  { event: 'alia.conversation', data: '{"conversationId":"c1"}' },
  { event: '', data: '{"choices":[{"delta":{"content":"Hi"}}]}' },
  { event: '', data: 'line one\nline two' },
  { event: '', data: '[DONE]' },
];

describe('createSseReader', () => {
  it('reads whole frames', () => {
    expect(createSseReader().push(STREAM)).toEqual(EXPECTED);
  });

  it('reads the same frames when the stream is cut at every offset', () => {
    for (let cut = 0; cut <= STREAM.length; cut += 1) {
      const reader = createSseReader();
      const frames = [...reader.push(STREAM.slice(0, cut)), ...reader.push(STREAM.slice(cut))];
      expect(frames, `cut at ${cut}`).toEqual(EXPECTED);
    }
  });

  it('forgets an event name once its frame is closed', () => {
    const frames = createSseReader().push('event: a\ndata: 1\n\ndata: 2\n\n');
    expect(frames.map((f) => f.event)).toEqual(['a', '']);
  });

  it('ignores comments, unknown fields and frames with no data', () => {
    expect(createSseReader().push(': ping\nretry: 1\n\nevent: x\n\n')).toEqual([]);
  });
});
