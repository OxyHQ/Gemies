import { DataProvider, Store } from '@oxy.so/bloom-data';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A usage limit with a reset time, on the open stream or before it: the host gets a
 * `UsageLimitError` saying when, and the person's message stays in the thread exactly when the
 * server said it will answer it by itself.
 */

const harness = vi.hoisted(() => ({
  status: 200,
  frames: '',
}));

vi.mock('@oxy.so/services/ui/client', async () => ({
  ...(await import('../support/app-assertion-host')).hostWithoutAppAssertion,
  useOxy: () => ({
    user: null,
    oxyServices: {
      createLinkedClient: () => ({
        client: {
          getSessionEpoch: () => 0,
          addTokenChangeListener: () => () => {},
          requestAuthenticatedResponse: async () =>
            new Response(harness.frames, { status: harness.status }),
        },
        dispose: () => {},
      }),
    },
  }),
}));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));

import { GemieRuntimeProvider } from '../../src/runtime/config';
import { useConversationStream } from '../../src/runtime/use-conversation-stream';
import { UsageLimitError } from '../../src/runtime/usage-limit-error';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const RESETS_AT = '2026-12-03T15:00:00.000Z';
const WINDOW = {
  type: 'rate_limit_error',
  code: 'USAGE_WINDOW_EXCEEDED',
  message: 'Limit reached',
  retryAfter: 600,
  resetsAt: RESETS_AT,
  suggestedAction: 'wait',
  details: { limitType: 'usage_window' },
};
const PROVIDER = {
  type: 'server_error',
  code: 'QUOTA_EXCEEDED',
  message: 'Service quota exceeded',
  retryable: true,
  retryAfter: 3600,
  resetsAt: RESETS_AT,
  suggestedAction: 'wait',
  details: { limitType: 'provider_usage' },
  reference: 'chatcmpl-1',
};

let api: ReturnType<typeof useConversationStream>;
let renderer: ReactTestRenderer | null = null;

function Probe() {
  api = useConversationStream({ conversationId: 'c1' });
  return null;
}

beforeEach(async () => {
  await act(async () => {
    renderer = create(
      <DataProvider store={new Store()}>
        <GemieRuntimeProvider apiUrl="http://test.invalid">
          <Probe />
        </GemieRuntimeProvider>
      </DataProvider>,
    );
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
});

async function send(error: object, status = 200) {
  harness.status = status;
  harness.frames =
    status === 200
      ? `data: ${JSON.stringify({ error })}\n\ndata: [DONE]\n\n`
      : JSON.stringify({ error });
  let outcome = '';
  await act(async () => {
    outcome = await api.append({ role: 'user', content: 'hello?' });
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  return outcome;
}

const limit = () => {
  expect(api.error).toBeInstanceOf(UsageLimitError);
  return (api.error as UsageLimitError).details;
};

describe('a usage limit with a reset time', () => {
  it.each([
    ['the plan window, on the stream', WINDOW, 200, 'usage_window'],
    ['the plan window, as a 429', WINDOW, 429, 'usage_window'],
    ['a provider limit, on the stream', PROVIDER, 200, 'provider_usage'],
    ['a provider limit, as a 503', PROVIDER, 503, 'provider_usage'],
  ])('is a usage limit saying when: %s', async (_name, error, status, limitType) => {
    expect(await send(error, status)).toBe('failed');
    expect(limit()).toMatchObject({
      type: 'rate_limit',
      limitType,
      resetsAt: RESETS_AT,
      retryAfterSeconds: error.retryAfter,
    });
    expect(limit().autoResume).toBeUndefined();
    expect(api.messages).toEqual([]);
  });

  it.each([200, 429])(
    'keeps the message the server will answer by itself (status %s)',
    async (status) => {
      expect(await send({ ...WINDOW, autoResume: true }, status)).toBe('sent');
      expect(limit().autoResume).toBe(true);
      expect(api.messages.map((message) => message.role)).toEqual(['user']);
    },
  );
});
