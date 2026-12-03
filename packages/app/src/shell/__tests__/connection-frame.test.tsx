import { useContext, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { expect, it, vi } from 'vitest';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { NavigationOriginContext } from '@/shared/platform/navigation-origin';
import { ConnectionFrame } from '../connection-frame';

const network = vi.hoisted(() => ({ online: true }));
vi.mock('@oxy.so/bloom/connection-status', () => ({ useNetworkStatus: () => network }));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text' }));
vi.mock('react-native', () => ({
  View: 'View',
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock('react-native-safe-area-context', async () => {
  const { createContext } = await import('react');
  return { SafeAreaInsetsContext: createContext(null) };
});
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (k: string) => k }),
}));
vi.mock('@/shared/platform/useColorScheme', () => ({ useColorScheme: () => ({ colors: {} }) }));

it('keeps the active route mounted through outages, recovery and a second disconnection', () => {
  vi.useFakeTimers();
  const mounted = vi.fn(() => 1);
  const inset = { top: 30, bottom: 18, left: 4, right: 6 };
  function Route() {
    useState(mounted);
    return (
      String(useContext(SafeAreaInsetsContext)?.top ?? 0) +
      '/' +
      String(useContext(NavigationOriginContext))
    );
  }
  const tree = () => (
    <SafeAreaInsetsContext.Provider value={inset}>
      <ConnectionFrame>
        <Route />
      </ConnectionFrame>
    </SafeAreaInsetsContext.Provider>
  );
  let view!: ReactTestRenderer;
  const change = (online: boolean) => {
    network.online = online;
    act(() => view.update(tree()));
  };
  const status = () => view.root.findAll((n) => n.props.role === 'status').at(-1)?.props.children;
  try {
    act(() => {
      view = create(tree());
    });
    expect(status()).toBeUndefined();
    expect(view.root.findByType(Route).children).toEqual(['30/0']);
    change(false);
    expect(status()).toBe('common.offline');
    const notice = view.root
      .findAll((n) => n.props.onLayout && n.props.pointerEvents === 'none')
      .at(-1);
    if (!notice) throw new Error('Expected the measured network notice');
    act(() => notice.props.onLayout({ nativeEvent: { layout: { height: 54 } } }));
    expect(view.root.findByType(Route).children).toEqual(['0/54']);
    change(true);
    expect(status()).toBe('common.backOnline');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    change(false);
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(status()).toBe('common.offline');
    change(true);
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(status()).toBeUndefined();
    expect(view.root.findByType(Route).children).toEqual(['30/0']);
    expect(mounted).toHaveBeenCalledTimes(1);
  } finally {
    act(() => view?.unmount());
    network.online = true;
    vi.useRealTimers();
  }
});
