import { describe, expect, it, vi } from 'vitest';

vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({}),
}));

import { createGemieApi, GemieApiError, type LinkableOxy } from '../../src/runtime/api';

/**
 * A public route (`publicRoute`, the connectors catalogue) is sent through the linked client's
 * session-optional lane, so a visitor who is not signed in can read it; every other route keeps
 * the lane that refuses a request nobody is signed in for.
 */
function recordingOxy(answer: () => Response = () => new Response('{"ok":true}', { status: 200 })) {
  const sent: Array<{ lane: 'session' | 'optional'; url: string }> = [];
  const oxy: LinkableOxy = {
    createLinkedClient: () => ({
      client: {
        requestAuthenticatedResponse: async (config) => {
          sent.push({ lane: 'session', url: config.url });
          return answer();
        },
        requestResponse: async (config) => {
          sent.push({ lane: 'optional', url: config.url });
          return answer();
        },
      },
      dispose: () => {},
    }),
  };
  return { oxy, sent };
}

describe('a public route', () => {
  it('goes out without requiring a session, and any other route still requires one', async () => {
    const { oxy, sent } = recordingOxy();
    const api = createGemieApi(oxy, 'https://api.gemies.test');

    await api.get('/mcp/registry', { publicRoute: true, params: { q: 'notion', offset: 0 } });
    await api.get('/mcp/installed');

    expect(sent).toEqual([
      { lane: 'optional', url: '/mcp/registry?q=notion&offset=0' },
      { lane: 'session', url: '/mcp/installed' },
    ]);
  });

  it('still reports a refusal as a typed error the reads retry by status', async () => {
    const { oxy } = recordingOxy(() => new Response('{"error":"busy"}', { status: 429 }));
    const api = createGemieApi(oxy, 'https://api.gemies.test');

    await expect(api.get('/mcp/registry', { publicRoute: true })).rejects.toMatchObject({
      name: 'GemieApiError',
      status: 429,
    });
    await expect(api.get('/mcp/registry', { publicRoute: true })).rejects.toBeInstanceOf(
      GemieApiError,
    );
  });
});
