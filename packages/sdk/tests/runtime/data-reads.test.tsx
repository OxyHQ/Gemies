import { DataProvider, Store } from '@oxy.so/bloom-data';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The account's reads beside the conversations (collections, an agent's profile and features, the
 * connections): each waits for the private API, lives in the signed-in account's store (so a
 * switch never shows the previous account's), drops an answer for an account that was left, and
 * keeps the rules its React Query read had (how long it is fresh, what is retried).
 */

const session = vi.hoisted(() => ({ ready: true }));
const wire = vi.hoisted(() => ({
  gets: [] as string[],
  params: [] as unknown[],
  /** What a GET answers; a promise holds it open. */
  answer: (_path: string, _params?: unknown): unknown => ({}),
}));

vi.mock('@oxy.so/bloom/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('expo-web-browser', () => ({ openAuthSessionAsync: vi.fn() }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ isAuthenticated: true, canUsePrivateApi: session.ready }),
}));
vi.mock('../../src/runtime/api', () => {
  const api = {
    get: async (path: string, config?: { params?: unknown }) => {
      wire.gets.push(path);
      wire.params.push(config?.params);
      return { status: 200, data: await wire.answer(path, config?.params) };
    },
  };
  return { useGemieApi: () => api };
});

import { useAgentFeatures, useAgentProfile } from '../../src/runtime/agents';
import { useConversationCollections } from '../../src/runtime/collections';
import { useConnections } from '../../src/runtime/connectors';
import { useGemieExchange } from '../../src/runtime/conversations';
import { retriesRead } from '../../src/runtime/data/read';
import { retryThreadRead } from '../../src/runtime/data/threads';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const snapshot = (pinned: string[]) => ({ collections: [], pinned, favorites: [] });

let renderer: ReactTestRenderer | undefined;
let store: Store;
let show = true;
let probe: () => void = () => undefined;
function Probe() {
  probe();
  return null;
}
const tree = () => <DataProvider store={store}>{show ? <Probe /> : null}</DataProvider>;
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
async function mount(use: () => void) {
  probe = use;
  store = new Store();
  await act(async () => {
    renderer = create(tree());
  });
  await settle();
}
const rerender = () => act(async () => renderer?.update(tree()));
/** Services closes the account's store and opens the next account's. */
async function switchAccount() {
  const left = store;
  store = new Store();
  await left.close();
  await rerender();
}

beforeEach(() => {
  session.ready = true;
  show = true;
  wire.gets = [];
  wire.params = [];
  wire.answer = (path) => (path.endsWith('/collections') ? snapshot(['a']) : {});
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

describe('waiting for the private API', () => {
  it('reads nothing until it is usable, then reads at once', async () => {
    session.ready = false;
    await mount(() => {
      useConversationCollections();
      useConnections();
      useAgentProfile('pepe');
      useAgentFeatures('pepe');
    });
    expect(wire.gets).toEqual([]);
    session.ready = true;
    await rerender();
    await settle();
    expect([...wire.gets].sort()).toEqual([
      '/mcp/installed',
      '/v1/agents/pepe/features',
      '/v1/agents/pepe/profile',
      '/v1/conversations/collections',
    ]);
  });
});

describe('the collections across an account switch', () => {
  it("never shows the previous account's", async () => {
    const seen: string[][] = [];
    await mount(() => {
      seen.push([...useConversationCollections().pinned]);
    });
    expect(seen.at(-1)).toEqual(['a']);
    wire.answer = () => snapshot(['b']);
    const before = seen.length;
    await switchAccount();
    await settle();
    expect(seen.at(-1)).toEqual(['b']);
    expect(seen.slice(before).flat()).not.toContain('a');
  });

  it('drops an answer that lands for the account that was left', async () => {
    let answerFirst!: () => void;
    wire.answer = () =>
      new Promise((resolve) => {
        answerFirst = () => resolve(snapshot(['a']));
      });
    let seen: readonly string[] = [];
    await mount(() => {
      seen = useConversationCollections().pinned;
    });
    wire.answer = () => snapshot(['b']);
    await switchAccount();
    await settle();
    answerFirst();
    await settle();
    expect(seen).toEqual(['b']);
  });
});

describe('how long a read is fresh', () => {
  it("does not read an agent's profile again when a chat opens on it again, but reads its features", async () => {
    await mount(() => {
      useAgentProfile('pepe');
      useAgentFeatures('pepe');
    });
    show = false;
    await rerender();
    show = true;
    await rerender();
    await settle();
    expect(wire.gets.filter((path) => path.endsWith('/profile'))).toHaveLength(1);
    expect(wire.gets.filter((path) => path.endsWith('/features'))).toHaveLength(2);
  });

  it('reads the collections once: the realtime connection keeps them', async () => {
    await mount(() => useConversationCollections());
    show = false;
    await rerender();
    show = true;
    await rerender();
    await settle();
    expect(wire.gets).toEqual(['/v1/conversations/collections']);
  });
});

describe('internal exchange summaries', () => {
  const pair = {
    id: 'pair',
    title: 'Pepe · Mira',
    kind: 'gemies' as const,
    source: 'app',
    agentId: null,
    threadId: null,
    spaceId: null,
    lastMessage: null,
    memberAgentIds: ['pepe', 'mira'],
    app: null,
    unreadCount: 0,
    createdAt: '2026-11-27T10:00:00Z',
    updatedAt: '2026-11-27T10:00:00Z',
  };

  it('reads one count per chain without fetching messages and refreshes that chain', async () => {
    let first = 3;
    wire.answer = (_path, params) => {
      const chainId = (params as { chainId: string }).chainId;
      return { ...pair, chainId, messageCount: chainId === 'one' ? first : 9 };
    };
    let one: ReturnType<typeof useGemieExchange> | undefined;
    let two: ReturnType<typeof useGemieExchange> | undefined;
    await mount(() => {
      one = useGemieExchange('pair', 'one', true);
      useGemieExchange('pair', 'one', true);
      two = useGemieExchange('pair', 'two', true);
    });
    expect(wire.gets).toEqual(['/v1/conversations/pair', '/v1/conversations/pair']);
    expect(wire.params).toEqual([
      { summary: '1', chainId: 'one' },
      { summary: '1', chainId: 'two' },
    ]);
    expect(one?.value?.messageCount).toBe(3);
    expect(two?.value?.messageCount).toBe(9);
    first = 4;
    await act(async () => one?.refresh());
    expect(one?.value?.messageCount).toBe(4);
    expect(two?.value?.messageCount).toBe(9);
  });

  it('counts actual rows returned by older servers for legacy links without a chain id', async () => {
    wire.answer = () => ({
      ...pair,
      messages: [
        { id: 'a', role: 'assistant', content: 'Call' },
        { id: 'b', role: 'assistant', content: 'Answer' },
      ],
    });
    let summary: ReturnType<typeof useGemieExchange> | undefined;
    await mount(() => {
      summary = useGemieExchange('pair', undefined, true);
    });
    expect(summary?.value?.messageCount).toBe(2);
    expect(summary?.value?.messages).toBeUndefined();
  });

  it('keeps the head, older page, full transcript and summary at independent keys', async () => {
    wire.answer = (_path, params) => {
      const p = params as { before?: string; exchangeLimit?: number; summary?: string };
      if (p.summary) return { ...pair, chainId: 'one', messageCount: 60 };
      return {
        ...pair,
        chainId: 'one',
        messages: [],
        ...(p.exchangeLimit ? { nextCursor: p.before ? null : 'previous-row' } : {}),
      };
    };
    let head: ReturnType<typeof useGemieExchange> | undefined;
    let older: ReturnType<typeof useGemieExchange> | undefined;
    await mount(() => {
      head = useGemieExchange('pair', 'one', false, null);
      older = useGemieExchange('pair', 'one', false, 'previous-row');
      useGemieExchange('pair', 'one');
      useGemieExchange('pair', 'one', true);
    });
    expect(wire.params).toEqual([
      { chainId: 'one', exchangeLimit: 50 },
      { chainId: 'one', exchangeLimit: 50, before: 'previous-row' },
      { chainId: 'one' },
      { chainId: 'one', summary: '1' },
    ]);
    expect(head?.value?.nextCursor).toBe('previous-row');
    expect(older?.value?.nextCursor).toBeNull();
  });

  it('never substitutes a whole pair if the server ignores a requested chain', async () => {
    wire.answer = () => ({ ...pair, messages: [] });
    let exchange: ReturnType<typeof useGemieExchange> | undefined;
    await mount(() => {
      exchange = useGemieExchange('pair', 'one');
    });
    expect(wire.params).toEqual([{ chainId: 'one' }]);
    expect(exchange?.value).toBeUndefined();
    expect(exchange?.status).toBe('error');
  });
});

describe('what a read retries', () => {
  const status = (code: number) => ({ status: code });
  it('retries what another attempt can change, at most twice', () => {
    expect(retriesRead(1, new TypeError('Failed to fetch'))).toBe(true);
    expect(retriesRead(1, status(503))).toBe(true);
    expect(retriesRead(2, status(429))).toBe(true);
    expect(retriesRead(3, status(503))).toBe(false);
    expect(retriesRead(1, status(404))).toBe(false);
    expect(retriesRead(1, status(401))).toBe(false);
  });

  it('never retries a thread that is not there', () => {
    expect(retryThreadRead(1, status(404))).toBe(false);
    expect(retryThreadRead(1, status(500))).toBe(true);
    expect(retryThreadRead(3, status(500))).toBe(false);
  });
});
