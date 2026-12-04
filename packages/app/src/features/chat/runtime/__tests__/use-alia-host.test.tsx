import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import type { GemieRuntimeHost } from '@gemies/sdk/runtime';

/**
 * What the app does when a server tool finishes: the tools that change what other screens show
 * (the memory document, the person's own agents) refresh it, and the rest touch nothing.
 */

const invalidated: unknown[] = [];
const push = vi.hoisted(() => vi.fn());
const route = vi.hoisted(() => ({ pathname: '/', threadId: undefined as string | undefined }));
const history = vi.hoisted(() => ({
  replace: vi.fn(),
  dismissTo: vi.fn(),
  platform: { OS: 'web' },
}));
vi.mock('react-native', () => ({ Platform: history.platform }));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: ({ queryKey }: { queryKey: unknown }) => {
      invalidated.push(queryKey);
      return Promise.resolve();
    },
    setQueryData: vi.fn(),
  }),
}));
vi.mock('expo-router', () => ({
  usePathname: () => route.pathname,
  useGlobalSearchParams: () => ({ threadId: route.threadId }),
  useRouter: () => ({ push, ...history }),
}));
vi.mock('@clarity.surf/sdk', () => ({ resolveFaviconUrl: () => undefined }));
vi.mock('@oxy.so/bloom/hooks', () => ({ useHaptics: () => () => undefined }));
vi.mock('@/features/chat/runtime/global-store', () => ({ useStore: { getState: () => ({}) } }));
vi.mock('@/features/chat/runtime/model-store', () => ({ useModelStore: { getState: () => ({}) } }));
vi.mock('@/features/chat/runtime/use-agent-row-preview', () => ({
  useAgentRowPreview: () => vi.fn(),
}));
vi.mock('@/features/chat/runtime/ui-store', () => ({ useUIStore: { getState: () => ({}) } }));
vi.mock('@/features/memory/runtime/use-user-data', () => ({
  USER_MEMORY_QUERY_KEY: ['user-memory'],
}));
vi.mock('@/shared/platform/device-info', () => ({ collectDeviceInfo: () => ({}) }));
// The person's agents are the account's (`myAgents`): reading them again is `refreshMyAgents`.
vi.mock('@/shared/api/account-data', () => ({
  refreshMyAgents: () => invalidated.push('my-agents'),
  heldMyAgents: () => [{ _id: 'mira', handle: 'mira' }],
}));
vi.mock('@/features/chat/runtime/turn-checkpoints', () => ({
  listTurnCheckpoints: vi.fn(),
  revertTurnCheckpoint: vi.fn(),
}));
vi.mock('@/features/chat/runtime/decide-approval', () => ({
  decideApproval: vi.fn(),
  listApprovalGrants: vi.fn(),
  revokeApprovalGrant: vi.fn(),
}));

import {
  decideApproval,
  listApprovalGrants,
  revokeApprovalGrant,
} from '@/features/chat/runtime/decide-approval';
import { useAliaHost } from '@/features/chat/runtime/use-alia-host';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function host(): GemieRuntimeHost {
  let value!: GemieRuntimeHost;
  const Probe = () => {
    value = useAliaHost();
    return null;
  };
  act(() => {
    create(<Probe />);
  });
  return value;
}

const finish = (name: string) =>
  host().onToolResult?.({ toolCallId: 't1', name, output: {} } as never);

describe('a coding CLI asking its user for permission', () => {
  it('carries the person’s answer to Gemies, and reads and takes back what they allowed', () => {
    expect(host().onApprovalDecision).toBe(decideApproval);
    expect(host().listApprovalGrants).toBe(listApprovalGrants);
    expect(host().revokeApprovalGrant).toBe(revokeApprovalGrant);
  });
});

it('opens a message author at the same permanent address as the sidebar', () => {
  push.mockClear();
  const open = host().openDirectChat;
  open?.({ id: 'mira', handle: 'former-handle' });
  open?.({ id: 'guest', handle: 'sindi' });
  open?.({ id: 'local gemie' });
  expect(push.mock.calls).toEqual([['/@mira'], ['/@sindi'], ['/agents/local%20gemie']]);
  route.pathname = '/@mira';
  try {
    host().openDirectChat?.({ id: 'mira' });
    expect(push).toHaveBeenCalledTimes(3);
    route.threadId = 'archived';
    host().openDirectChat?.({ id: 'mira' });
    expect(push).toHaveBeenCalledTimes(4);
    expect(push).toHaveBeenLastCalledWith('/@mira');
  } finally {
    route.pathname = '/';
    route.threadId = undefined;
  }
});

describe('a server tool finishing', () => {
  it('refreshes the sidebar’s agents when Alia creates or changes one', () => {
    for (const name of ['createAgent', 'updateAgent']) {
      invalidated.length = 0;
      finish(name);
      expect(invalidated, name).toContainEqual('my-agents');
    }
  });

  it('refreshes the memory document when it is rewritten, and nothing for other tools', () => {
    invalidated.length = 0;
    finish('saveUserMemory');
    expect(invalidated).toEqual([['user-memory']]);
    invalidated.length = 0;
    finish('webSearch');
    expect(invalidated).toEqual([]);
  });
});

it.each(['android', 'ios', 'web'])(
  'opens the first saved turn while preserving %s history',
  (platform) => {
    history.platform.OS = platform;
    history.replace.mockClear();
    history.dismissTo.mockClear();
    push.mockClear();
    try {
      const runtime = host();
      runtime.openConversation?.('saved');
      runtime.closeConversation?.();
      if (platform === 'web') {
        expect(history.replace.mock.calls).toEqual([['/(app)/c/saved'], ['/(app)']]);
        expect(push).not.toHaveBeenCalled();
      } else {
        expect(push.mock.calls).toEqual([['/(app)/c/saved']]);
        expect(history.dismissTo.mock.calls).toEqual([['/']]);
        expect(history.replace).not.toHaveBeenCalled();
      }
    } finally {
      history.platform.OS = 'web';
    }
  },
);
