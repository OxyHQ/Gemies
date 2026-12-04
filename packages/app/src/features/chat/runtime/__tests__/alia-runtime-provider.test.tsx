import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { AliaRuntimeProvider } from '../alia-runtime-provider';

const route = vi.hoisted(() => ({
  current: '/',
  listeners: new Set<() => void>(),
  received: vi.fn(),
}));

vi.mock('../use-alia-host', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (callback: () => void) => {
    route.listeners.add(callback);
    return () => {
      route.listeners.delete(callback);
    };
  };
  return {
    useAliaHost: () => {
      const pathname = useSyncExternalStore(subscribe, () => route.current);
      return { openConversation: () => pathname };
    },
  };
});
vi.mock('@gemies/sdk/runtime', () => ({
  GemieRuntimeProvider: ({
    children,
    host,
  }: {
    children: ReactNode;
    host: { openConversation: () => string };
  }) => {
    route.received(host.openConversation());
    return children;
  },
}));
vi.mock('../use-alia-speech', () => ({ useAliaSpeech: () => ({}) }));
vi.mock('../offline-conversations', () => ({ offlineConversations: {} }));
vi.mock('@/shared/platform/config', () => ({ default: { apiUrl: 'https://test.invalid' } }));
vi.mock('expo/fetch', () => ({ fetch: vi.fn() }));

it('updates SDK navigation callbacks without rendering the persistent shell on every navigation', () => {
  const renderShell = vi.fn(() => null);
  const Shell = renderShell;
  let root: ReactTestRenderer;
  act(() => {
    root = create(
      <AliaRuntimeProvider>
        <Shell />
      </AliaRuntimeProvider>,
    );
  });
  for (const path of ['/@example', '/c/thread-123', '/']) {
    act(() => {
      route.current = path;
      for (const notify of route.listeners) notify();
    });
    expect(route.received).toHaveBeenLastCalledWith(path);
  }
  expect(renderShell).toHaveBeenCalledTimes(1);
  act(() => root.unmount());
});
