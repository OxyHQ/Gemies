import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The person's connected computers (ADR 0030) and, behind the relay flag, their ChatGPT one
 * (ADR 0047). A `chatgpt` link is not a gemie: it never joins the list the gemie cards come from.
 */

const api = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  refreshMyAgents: vi.fn(),
}));
vi.mock('@/shared/api/client', () => ({
  default: { get: api.get, post: api.post, put: api.put, delete: api.delete },
}));
vi.mock('@oxy.so/services/ui/client', () => ({ useOxy: () => ({ isAuthenticated: true }) }));
vi.mock('@oxy.so/bloom-data', () => ({
  useStore: () => ({}),
  withStore: (_store: unknown, run: () => void) => run(),
}));
vi.mock('@/shared/api/account-data', () => ({ refreshMyAgents: api.refreshMyAgents }));

const { useExternalAgents } = await import('../use-external-agents');
const { queryKeys } = await import('@/shared/api/query-keys');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const link = (agentId: string, cli: string, extra: Record<string, unknown> = {}) => ({
  agentId,
  cli,
  hostName: `host-${agentId}`,
  machineId: `m-${agentId}`,
  online: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  lastConnectedAt: '2026-12-02T10:00:00.000Z',
  ...extra,
});

const list = (enabled: boolean, agents: unknown[]) => ({
  data: { agents, chatgptRelay: { enabled } },
});

let renderer: ReactTestRenderer | null = null;
let client: QueryClient;

async function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let current!: ReturnType<typeof useExternalAgents>;
  function Probe() {
    current = useExternalAgents('en');
    return null;
  }
  await act(async () => {
    renderer = create(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    );
  });
  for (let waited = 0; waited < 100 && current.loading; waited++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  return () => current;
}

/** The query cache tells its readers on the next tick. */
const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

beforeEach(() => {
  api.get.mockResolvedValue(
    list(true, [
      link('a1', 'claude'),
      link('c1', 'chatgpt', {
        consent: { active: true, version: 'v1', at: '2026-12-02T10:00:00.000Z' },
      }),
    ]),
  );
});

afterEach(() => {
  if (renderer !== null) act(() => renderer?.unmount());
  renderer = null;
  vi.clearAllMocks();
});

describe('useExternalAgents', () => {
  it('keeps a chatgpt link out of the gemie list, in its own', async () => {
    const hook = await mount();
    expect(hook().agents.map((agent) => agent.agentId)).toEqual(['a1']);
    expect(hook().chatgptLinks.map((agent) => agent.agentId)).toEqual(['c1']);
    expect(hook().chatgptRelayEnabled).toBe(true);
  });

  it('reads a server without the relay field as the relay being off', async () => {
    api.get.mockResolvedValue({ data: { agents: [link('a1', 'codex')] } });
    const hook = await mount();
    expect(hook().chatgptRelayEnabled).toBe(false);
    expect(hook().agents).toHaveLength(1);
  });

  it('mints a chatgpt code with the kind, apart from the coding-agent code', async () => {
    api.post.mockResolvedValue({
      data: {
        code: 'ABCD-1234',
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        prompt: 'npx -y @gemies/cli@latest connect ABCD-1234 --cli chatgpt',
      },
    });
    const hook = await mount();
    await act(async () => {
      await hook().createChatgptInvite();
    });
    expect(api.post).toHaveBeenCalledExactlyOnceWith('/agents/external/pair', {
      locale: 'en',
      kind: 'chatgpt',
    });
    expect(hook().chatgptInvite?.prompt).toContain('--cli chatgpt');
    expect(hook().chatgptInviteExpired).toBe(false);
    expect(hook().invite).toBeNull();
  });

  describe('consent', () => {
    const consentOf = (hook: () => ReturnType<typeof useExternalAgents>) =>
      hook().chatgptLinks[0]?.consent;

    it('moves the switch at once and keeps what the server answers', async () => {
      let answer!: (value: unknown) => void;
      api.put.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const hook = await mount();
      let done!: Promise<void>;
      await act(async () => {
        done = hook().setChatgptConsent('c1', false);
      });
      await flush();
      expect(consentOf(hook)?.active).toBe(false);
      expect(api.put).toHaveBeenCalledExactlyOnceWith('/agents/external/c1/consent', {
        active: false,
      });
      await act(async () => {
        answer({
          data: { consent: { active: false, version: 'v2', at: '2026-12-03T09:00:00.000Z' } },
        });
        await done;
      });
      await flush();
      expect(consentOf(hook)).toEqual({
        active: false,
        version: 'v2',
        at: '2026-12-03T09:00:00.000Z',
      });
    });

    it('puts the switch back when the server refuses, and says so to the caller', async () => {
      let refuse!: (reason: Error) => void;
      api.put.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
      const hook = await mount();
      let error: unknown;
      let done!: Promise<void>;
      await act(async () => {
        done = hook()
          .setChatgptConsent('c1', false)
          .catch((e) => {
            error = e;
          });
      });
      await flush();
      expect(consentOf(hook)?.active).toBe(false);
      await act(async () => {
        refuse(new Error('404'));
        await done;
      });
      await flush();
      expect(error).toBeInstanceOf(Error);
      expect(consentOf(hook)?.active).toBe(true);
      expect(consentOf(hook)?.version).toBe('v1');
    });
  });

  describe('remove', () => {
    it('disconnects a chatgpt link without touching the gemie list', async () => {
      api.delete.mockResolvedValue({});
      const hook = await mount();
      await act(async () => {
        await hook().remove('c1');
      });
      expect(api.delete).toHaveBeenCalledExactlyOnceWith('/agents/external/c1');
      expect(hook().chatgptLinks).toEqual([]);
      expect(hook().agents).toHaveLength(1);
      expect(api.refreshMyAgents).not.toHaveBeenCalled();
    });

    it('still refreshes the sidebar when a gemie goes', async () => {
      api.delete.mockResolvedValue({});
      const hook = await mount();
      await act(async () => {
        await hook().remove('a1');
      });
      expect(hook().agents).toEqual([]);
      expect(hook().chatgptLinks).toHaveLength(1);
      expect(api.refreshMyAgents).toHaveBeenCalledOnce();
    });
  });

  it('is the list the presence signal writes into', async () => {
    const hook = await mount();
    await act(async () => {
      client.setQueryData(queryKeys.agents.external, {
        agents: [link('c1', 'chatgpt', { online: false })],
        chatgptRelay: { enabled: true },
      });
    });
    await flush();
    expect(hook().chatgptLinks[0]?.online).toBe(false);
  });
});
