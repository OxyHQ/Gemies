import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A coding CLI's question to its own user, as the stream carries it (ADR 0043 §5): the two named
 * events, `alia.cli_permission_request` and `alia.cli_permission_resolved`, and what the conversation keeps of
 * them from one turn to the next. The harness is `stream-host.test.tsx`'s.
 */

const harness = vi.hoisted(() => ({
  responses: [] as string[][],
  /** What the stream does after its frames: end (the default), stay open, or break. */
  after: 'end' as 'end' | 'open' | 'break',
}));

vi.mock('@oxy.so/services/ui/client', () => ({
  useAppAssertion: () => ({
    getAppAssertion: async () => 'assertion',
    getAppAssertionHeaders: async () => ({}),
  }),
  useOxy: () => ({
    user: { id: 'u1' },
    oxyServices: {
      createLinkedClient: () => ({
        client: {
          getSessionEpoch: () => 0,
          addTokenChangeListener: () => () => {},
          requestAuthenticatedResponse: async (config: { signal?: AbortSignal }) => {
            const frames = harness.responses.shift() ?? [];
            const encoder = new TextEncoder();
            const body = new ReadableStream<Uint8Array>({
              start(controller) {
                // A real fetch rejects with AbortError when its signal fires; so does this.
                config.signal?.addEventListener('abort', () => {
                  try {
                    controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
                  } catch {
                    /* already closed */
                  }
                });
                for (const frame of frames) controller.enqueue(encoder.encode(frame));
                if (harness.after === 'end') controller.close();
                // Errored a tick later: an error discards what is still queued.
                if (harness.after === 'break')
                  setTimeout(() => controller.error(new Error('connection lost')), 5);
              },
            });
            return { ok: true, status: 200, body };
          },
        },
        dispose: () => {},
      }),
    },
  }),
}));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { error: vi.fn() } }));

import { GemieRuntimeProvider } from '../../src/runtime/config';
import { useConversationStream } from '../../src/runtime/use-conversation-stream';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let api: ReturnType<typeof useConversationStream>;
let renderer: ReactTestRenderer | null = null;

function Probe() {
  api = useConversationStream({ conversationId: 'c1', agentId: 'a-1' });
  return null;
}

async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={client}>
        <GemieRuntimeProvider apiUrl="http://api.test" host={{}}>
          <Probe />
        </GemieRuntimeProvider>
      </QueryClientProvider>,
    );
  });
}

const frame = (payload: unknown, event?: string) =>
  `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(payload)}\n\n`;
const content = (text: string) => frame({ choices: [{ index: 0, delta: { content: text } }] });
const done = 'data: [DONE]\n\n';

const asks = (requestId: string, extra: object = {}) =>
  frame(
    {
      eventVersion: 1,
      requestId,
      agentId: 'a-1',
      tool: 'Bash',
      summary: 'bun test',
      expiresAt: '2026-11-26T12:00:00.000Z',
      ...extra,
    },
    'alia.cli_permission_request',
  );
const answered = (requestId: string, decision: string) =>
  frame({ eventVersion: 1, requestId, decision }, 'alia.cli_permission_resolved');

const send = (text: string) =>
  act(async () => {
    await api.append({ role: 'user', content: text });
  });

beforeEach(() => {
  harness.responses.length = 0;
  harness.after = 'end';
});

/** Starts a turn without waiting for it: its stream stays open until the test ends it. */
async function begin(text = 'go') {
  await act(async () => {
    void api.append({ role: 'user', content: text });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(async () => {
  if (renderer !== null) {
    await act(async () => renderer?.unmount());
    renderer = null;
  }
});

describe('approvals in the stream', () => {
  it('holds a question the CLI asked, waiting, with what it acts on and the answers it offers', async () => {
    harness.after = 'open';
    harness.responses.push([
      content('working'),
      asks('r-1', { options: [{ id: 'go', kind: 'allow', label: 'Run it' }] }),
    ]);
    await mount();
    await begin('run the tests');

    expect(api.approvals).toEqual([
      expect.objectContaining({
        requestId: 'r-1',
        agentId: 'a-1',
        tool: 'Bash',
        summary: 'bun test',
        outcome: 'pending',
        options: [
          { id: 'go', kind: 'allow', label: 'Run it' },
          { id: 'deny', kind: 'deny' },
        ],
      }),
    ]);
    await act(async () => api.detach());
  });

  it('settles it when the stream says it was answered, or ran out of time', async () => {
    harness.responses.push([
      asks('r-1'),
      asks('r-2'),
      asks('r-3'),
      answered('r-1', 'allow'),
      answered('r-2', 'expired'),
      frame(
        { eventVersion: 1, requestId: 'r-3', decision: 'allow_session', auto: true },
        'alia.cli_permission_resolved',
      ),
      content('done'),
      done,
    ]);
    await mount();
    await send('go');

    expect(api.approvals.map((a) => [a.requestId, a.outcome, a.auto])).toEqual([
      ['r-1', 'allow', undefined],
      ['r-2', 'expired', undefined],
      ['r-3', 'allow_session', true],
    ]);
  });

  it('shows the same question once, and ignores frames that are not one', async () => {
    harness.after = 'open';
    harness.responses.push([
      asks('r-1'),
      asks('r-1'),
      asks('r-bad', { tool: undefined }),
      asks('r-late', { expiresAt: 'whenever' }),
      answered('r-unknown', 'allow'),
      frame({ requestId: 'r-1', decision: 'maybe' }, 'alia.cli_permission_resolved'),
    ]);
    await mount();
    await begin();

    expect(api.approvals.map((a) => [a.requestId, a.outcome])).toEqual([['r-1', 'pending']]);
    await act(async () => api.detach());
  });

  it('takes the person’s own answer at once, with what they told the agent', async () => {
    harness.after = 'open';
    harness.responses.push([asks('r-1')]);
    await mount();
    await begin();
    await act(async () => api.settleApproval('r-1', 'deny', 'use bun'));

    expect(api.approvals[0]).toMatchObject({ outcome: 'deny', feedback: 'use bun' });
    await act(async () => api.detach());
  });
});

describe('every end of a turn closes the questions it left open', () => {
  it('closes them when the turn completes', async () => {
    harness.responses.push([
      asks('r-1'),
      asks('r-2'),
      answered('r-1', 'deny'),
      content('ok'),
      done,
    ]);
    await mount();
    await send('go');
    expect(api.approvals.map((a) => [a.requestId, a.outcome])).toEqual([
      ['r-1', 'deny'],
      ['r-2', 'ended'],
    ]);
  });

  it('closes them as stopped when the person leaves the turn', async () => {
    harness.after = 'open';
    harness.responses.push([asks('r-1')]);
    await mount();
    await begin();
    expect(api.approvals[0]?.outcome).toBe('pending');
    await act(async () => {
      api.detach();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(api.approvals[0]?.outcome).toBe('cancel');
  });

  it('closes them when the connection breaks', async () => {
    harness.after = 'break';
    harness.responses.push([asks('r-1')]);
    await mount();
    await send('go');
    expect(api.error).not.toBeNull();
    expect(api.approvals.map((a) => [a.requestId, a.outcome])).toEqual([['r-1', 'ended']]);
  });

  it('starts the next turn with none of the last one’s questions', async () => {
    harness.responses.push([asks('r-1'), asks('r-2'), answered('r-1', 'allow'), done]);
    harness.responses.push([content('next'), done]);
    await mount();
    await send('first');
    expect(api.approvals).toHaveLength(2);
    await send('second');

    expect(api.approvals).toEqual([]);
  });
});
