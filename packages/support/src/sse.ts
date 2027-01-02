/** One server-sent event: its `event:` name (`''` when unnamed) and `data:` payload. */
export interface SseFrame {
  readonly event: string;
  readonly data: string;
}

/**
 * Reassembles an SSE byte stream into whole frames. Both the event name and the data lines live in
 * this object, not in the read loop, because a network chunk can end between an `event:` line and
 * its `data:` line and the name must survive it (the bug that lost `alia.*` frames in the SDK).
 */
export function createSseReader(): { push(chunk: string): SseFrame[] } {
  let buffer = '';
  let event = '';
  let data: string[] = [];

  return {
    push(chunk) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      const frames: SseFrame[] = [];
      for (const raw of lines) {
        const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        if (line === '') {
          if (data.length > 0) frames.push({ event, data: data.join('\n') });
          event = '';
          data = [];
        } else if (line.startsWith('event:')) {
          event = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''));
        }
      }
      return frames;
    },
  };
}
