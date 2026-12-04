import { createElement, useEffect, useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import {
  PrimaryNavigationProvider,
  PrimaryPages,
  usePrimaryWelcome,
} from '../primary-pages.native';
import { primaryDestinations } from '../primary-destinations';
import { useTabPagerActions } from '@oxy.so/bloom/tab-pager';

const router = vi.hoisted(() => ({ navigate: vi.fn(), canDismiss: () => false }));
vi.mock('expo-router', () => ({
  Slot: () => null,
  Link: () => null,
  Stack: { Screen: () => null },
  usePathname: () => '/',
  useIsFocused: () => true,
  useRouter: () => router,
}));
vi.mock('react-native', async () => ({
  ...(await import('@/shared/testing/native-module-stubs')).reactNativeModule({ OS: 'android' }),
  UIManager: { getViewManagerConfig: () => null },
}));
vi.mock('react-native-screens', async () => ({
  Screen: (props: Record<string, unknown>) => createElement('native-screen', props),
}));
vi.mock('react-native-reanimated', async () => ({
  ...(await import('@/shared/testing/native-module-stubs')).reanimatedModule(),
  useHandler: () => ({ doDependenciesDiffer: false }),
  useEvent: () => () => {},
}));
vi.mock('react-native-safe-area-context', async () =>
  (await import('@/shared/testing/native-module-stubs')).safeAreaModule(),
);
vi.mock('expo-blur', async () =>
  (await import('@/shared/testing/native-module-stubs')).blurModule(),
);
vi.mock('react-native-svg', async () =>
  (await import('@/shared/testing/native-module-stubs')).svgModule(),
);
vi.mock('react-native-gesture-handler', async () =>
  (await import('@/shared/testing/native-module-stubs')).gestureHandlerModule(),
);
vi.mock('expo-router/ui', () => ({ useTabsWithTriggers: useTabRoutes }));

const pages = Object.values(primaryDestinations);
const routes = pages.map(({ name }) => ({ name, key: name }));
const mounts: string[] = [];
function Page({ name }: { name: string }) {
  const [value, setValue] = useState('');
  useEffect(() => {
    mounts.push(name);
  }, [name]);
  return createElement('page-input', { name, value, setValue });
}
const descriptors = Object.fromEntries(
  routes.map(({ name }) => [name, { render: () => <Page name={name} /> }]),
);
const routeNames = routes.map(({ name }) => name);
function useTabRoutes() {
  const [index, setIndex] = useState(0);
  return {
    state: { index, routes, routeNames, key: 'tabs', history: [] },
    navigation: {
      navigate: (name: (typeof routeNames)[number]) => setIndex(routeNames.indexOf(name)),
    },
    descriptors,
    NavigationContent: FragmentHost,
  };
}
function FragmentHost({ children }: { children: React.ReactNode }) {
  return children;
}
function Bar() {
  const { selectTab } = useTabPagerActions();
  return createElement('tab-selector', { selectTab });
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let tree: ReactTestRenderer | undefined;
function mounted() {
  if (!tree) throw new Error('The tab group has not mounted');
  return tree;
}
afterEach(() => {
  act(() => tree?.unmount());
  mounts.length = 0;
  router.navigate.mockClear();
  vi.unstubAllGlobals();
});

it('mounts on the first visit, retains local input in the three destinations, and clears them on account change', () => {
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  const app = (scope: string) => (
    <PrimaryNavigationProvider scope={scope} guest={false}>
      <Bar />
      <PrimaryPages />
    </PrimaryNavigationProvider>
  );
  act(() => {
    tree = create(app('account-a'));
  });
  const select = (name: string) =>
    act(() =>
      mounted()
        .root.findByType('tab-selector' as never)
        .props.selectTab(name),
    );
  const value = (name: string) =>
    mounted().root.find((item) => item.type === ('page-input' as never) && item.props.name === name)
      .props;
  expect(mounts).toEqual(['index']);
  act(() => value('index').setValue('draft'));
  select('gemies');
  expect(mounts).toEqual(['index', 'gemies']);
  act(() => value('gemies').setValue('Pepe'));
  select('notifications');
  act(() => value('notifications').setValue('task'));
  for (const [name, text] of [
    ['index', 'draft'],
    ['gemies', 'Pepe'],
    ['notifications', 'task'],
  ] as const) {
    select(name);
    expect(value(name).value).toBe(text);
  }
  expect(mounts).toEqual(['index', 'gemies', 'notifications']);
  expect(router.navigate).not.toHaveBeenCalled();
  act(() => mounted().update(app('account-b')));
  expect(mounts).toEqual(['index', 'gemies', 'notifications', 'index']);
  expect(value('index').value).toBe('');
  expect(mounted().root.findAllByType('page-input' as never)).toHaveLength(1);
});

it('finishes the open guest intro before discarding retained guest pages on first sign-in', () => {
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0));
  vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  function Intro({ showing }: { showing: boolean }) {
    usePrimaryWelcome(showing);
    return null;
  }
  const app = (guest: boolean, showing: boolean) => (
    <PrimaryNavigationProvider scope={guest ? 'guest' : 'account-a'} guest={guest}>
      <Intro showing={showing} />
      <PrimaryPages />
    </PrimaryNavigationProvider>
  );
  act(() => {
    tree = create(app(true, true));
  });
  act(() => mounted().update(app(false, true)));
  expect(mounts).toEqual(['index']);
  act(() => mounted().update(app(false, false)));
  expect(mounts).toEqual(['index', 'index']);
});
