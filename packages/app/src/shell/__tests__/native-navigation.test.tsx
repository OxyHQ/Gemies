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
}));
vi.mock('@gemies/sdk/runtime', async () => {
  const { entity } = await import('@oxy.so/bloom-data');
  return {
    Conversations: entity<Conversation>('navigation-test.conversation', { id: (row) => row.id }),
  };
});
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('expo-router', () => ({
  usePathname: () => route.pathname,
  useGlobalSearchParams: () => ({ agentId: route.agentId }),
  useRouter: () => route,
}));
vi.mock('@/shared/i18n/use-translation', () => ({ useTranslation: () => ({ t: () => 'Avisos' }) }));
vi.mock('@oxy.so/bloom/bottom-bar', () => ({ BottomBar: 'tabs-host' }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let renderer: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => renderer?.unmount());
  route.agentId = undefined;
  Conversations.remove('saved');
  route.navigate.mockClear();
});

it.each([
  ['/', 'alia'],
  ['/agents', 'gemies'],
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
    for (const [key, href] of [
      ['alia', '/'],
      ['gemies', '/agents'],
      ['notifications', '/notifications'],
    ]) {
      bar.props.onValueChange(key);
      if (href !== pathname) expected.push(href!);
    }
    bar.props.onValueChange('unknown');
    expect(route.navigate.mock.calls.map(([href]) => href)).toEqual(expected);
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
