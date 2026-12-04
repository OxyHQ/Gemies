import '@/features/settings/ui/__tests__/bloom-language-native-mocks';
import { ALIA_GEMIE_ID, type Conversation } from '@gemies/sdk/model';
import { Conversations } from '@gemies/sdk/runtime';
import { BloomThemeProvider } from '@oxy.so/bloom/theme';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import { nativeNavigation } from '../native-navigation.native';

const route = vi.hoisted(() => ({
  pathname: '/',
  agentId: undefined as string | undefined,
  navigate: vi.fn(),
  selectTab: vi.fn(),
  threadId: undefined as string | undefined,
  listeners: new Set<() => void>(),
  session: 'account-a',
}));
vi.mock('@gemies/sdk/runtime', async () => {
  const { entity } = await import('@oxy.so/bloom-data');
  return {
    Conversations: entity<Conversation>('navigation-test.conversation', { id: (row) => row.id }),
  };
});
vi.mock('@oxy.so/bloom/tab-pager', () => ({ useTabPagerActions: () => route }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@oxy.so/services/ui/client', () => ({
  useOxy: () => ({ activeSessionId: route.session }),
}));
vi.mock('expo-router', async () => {
  const { useSyncExternalStore } = await import('react');
  return {
    usePathname: () => {
      useSyncExternalStore(
        (notify) => {
          route.listeners.add(notify);
          return () => {
            route.listeners.delete(notify);
          };
        },
        () => route.session + ':' + route.pathname,
      );
      return route.pathname;
    },
    useGlobalSearchParams: () => ({ agentId: route.agentId, threadId: route.threadId }),
    useRouter: () => route,
  };
});
vi.mock('@/shared/i18n/use-translation', () => ({ useTranslation: () => ({ t: () => 'Avisos' }) }));
vi.mock('@oxy.so/bloom/bottom-bar', async () => {
  const { createContext } = await import('react');
  return { BottomBar: 'tabs-host', BottomBarBackdropProvider: createContext(null).Provider };
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  route.agentId = undefined;
  route.session = 'account-a';
  Conversations.remove('saved');
  route.navigate.mockClear();
  route.selectTab.mockClear();
  route.threadId = undefined;
});

it.each([
  ['/', 'alia'],
  ['/agents', 'gemies'],
  ['/gemies', 'gemies'],
  ['/notifications', 'notifications'],
  ['/settings', ''],
  ['/@pepe', 'gemies'],
  ['/@alia', 'alia'],
  ['/agents/some-gemie', 'gemies'],
  ['/agents/edit/some-gemie', 'gemies'],
  ['/c/cold', 'alia'],
])(
  'binds %s to its declared .bloom destination and navigates once per different tab',
  (pathname, selected) => {
    route.pathname = pathname;
    act(() => {
      renderer = create(<BloomThemeProvider>{nativeNavigation}</BloomThemeProvider>);
    });
    const bar = renderer!.root.findByType('tabs-host' as never);
    expect(bar.props.appearance).toBe('bare');
    expect(bar.props.testID).toBe('app-navigation-tabs');
    expect(bar.props.value).toBe(selected);
    expect(bar.props.items.map((item: { label: string }) => item.label)).toEqual([
      'Alia',
      'Gemies',
      'Avisos',
    ]);
    const expected: string[] = [];
    for (const [key, href, routeName] of [
      ['alia', '/', 'index'],
      ['gemies', '/gemies', 'gemies'],
      ['notifications', '/notifications', 'notifications'],
    ]) {
      bar.props.onValueChange(key);
      if (href !== pathname) expected.push(routeName!);
    }
    bar.props.onValueChange('unknown');
    expect(route.selectTab.mock.calls.map(([name]) => name)).toEqual(expected);
    expect(route.navigate).not.toHaveBeenCalled();
  },
);

it.each<[Partial<Conversation>, string]>([
  [{ agentId: null }, 'alia'],
  [{ agentId: ALIA_GEMIE_ID }, 'alia'],
  [{ agentId: 'some-gemie' }, 'gemies'],
  [{ memberAgentIds: ['one', 'two'] }, 'gemies'],
  [{ kind: 'gemies' }, 'gemies'],
  [{ spaceId: 'room' }, 'gemies'],
])('selects the saved conversation from the account cache as it arrives', (row, selected) => {
  route.pathname = '/c/saved';
  route.agentId = selected === 'alia' ? 'some-gemie' : ALIA_GEMIE_ID;
  act(() => {
    renderer = create(<BloomThemeProvider>{nativeNavigation}</BloomThemeProvider>);
  });
  const bar = renderer!.root.findByType('tabs-host' as never);
  expect(bar.props.value).toBe(selected === 'alia' ? 'gemies' : 'alia');
  act(() => {
    Conversations.put({ id: 'saved', title: '', createdAt: '', updatedAt: '', ...row });
  });
  expect(bar.props.value).toBe(selected);
  expect(route.navigate).not.toHaveBeenCalled();
});

it('returns to the account’s Alia history while the central tab always opens its default', () => {
  const visit = (path: string) => {
    route.pathname = path;
    act(() => {
      if (renderer) route.listeners.forEach((notify) => notify());
      else renderer = create(<BloomThemeProvider>{nativeNavigation}</BloomThemeProvider>);
    });
    return renderer!.root.findByType('tabs-host' as never);
  };
  route.threadId = 'thread/one';
  visit('/@alia');
  route.threadId = undefined;
  let bar = visit('/notifications');
  bar.props.onValueChange('alia');
  expect(route.selectTab).not.toHaveBeenCalled();
  expect(route.navigate.mock.calls).toEqual([['/@alia?threadId=thread%2Fone']]);
  route.navigate.mockClear();
  visit('/@another-gemie');
  bar = visit('/notifications');
  bar.props.onValueChange('gemies');
  expect(route.selectTab).toHaveBeenLastCalledWith('gemies');
  expect(route.navigate).not.toHaveBeenCalled();
  route.session = 'account-b';
  bar = visit('/notifications');
  bar.props.onValueChange('gemies');
  expect(route.selectTab).toHaveBeenLastCalledWith('gemies');
  bar.props.onValueChange('alia');
  expect(route.selectTab).toHaveBeenLastCalledWith('index');
  expect(route.navigate).not.toHaveBeenCalled();
});
