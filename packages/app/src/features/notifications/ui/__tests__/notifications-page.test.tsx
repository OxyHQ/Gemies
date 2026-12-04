import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationFeedRow } from '../../model/notification-feed';
import type { ComponentProps, ReactNode } from 'react';
import type { VirtualList } from '@oxy.so/bloom/list';

const env = vi.hoisted(() => ({
  signedIn: true,
  resolved: true,
  platform: 'web',
  mode: 'ready',
  push: vi.fn(),
  mark: vi.fn(),
  dismiss: vi.fn(),
  markAll: vi.fn(),
  retry: vi.fn(),
  signIn: vi.fn(async () => {}),
  filter: 'all',
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return env.platform;
    },
  },
  View: 'View',
  StyleSheet: { create: (x: unknown) => x },
  Linking: { openSettings: vi.fn() },
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: env.push }) }));
vi.mock('@oxy.so/services/ui/client', () => ({
  useAuth: () => ({
    user: env.signedIn ? { id: 'person' } : null,
    isAuthResolved: env.resolved,
    isPrivateApiPending: false,
    canUsePrivateApi: env.signedIn,
    signIn: env.signIn,
  }),
}));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({
    t: (key: string, props?: { title?: string }) => props?.title ?? key,
    locale: 'en',
  }),
}));
vi.mock('@/shared/ui/empty-state', () => ({ EmptyState: 'EmptyState' }));
vi.mock('@/shared/ui/skeletons', () => ({ ListRowsSkeleton: 'Skeleton' }));
vi.mock('@/shared/ui/search-destination', () => ({
  SearchDestination: ({
    actions,
    children,
    ...props
  }: {
    actions?: ReactNode;
    children: ReactNode;
  }) => (
    <main {...props}>
      {actions}
      {children}
    </main>
  ),
}));
vi.mock('@oxy.so/bloom-language/core', () => ({
  Embed: (x: unknown) => x,
  toElement: (x: unknown) => x,
  inlineView: (x: unknown) => x,
}));
vi.mock('@oxy.so/bloom/admonition', () => ({ Admonition: 'Admonition' }));
vi.mock('@oxy.so/bloom/button', () => ({ Button: 'Button' }));
vi.mock('@oxy.so/bloom/search', () => ({ Search: 'Search' }));
vi.mock('@oxy.so/bloom/badge', () => ({ Badge: 'Badge' }));
vi.mock('@oxy.so/bloom/tabs', () => ({ Tabs: 'Tabs', TabsTrigger: 'TabsTrigger' }));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text', Muted: 'Muted' }));
vi.mock('@oxy.so/bloom/theme', () => ({ useTheme: () => ({ colors: { textSecondary: 'gray' } }) }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/features/notifications/ui/notification-icons', () => ({
  notificationIcon: () => () => null,
}));
vi.mock('@oxy.so/bloom/icons/RiCheckDoubleLine', () => ({ RiCheckDoubleLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiCloseLine', () => ({ RiCloseLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiSettings3Line', () => ({ RiSettings3Line: () => null }));
vi.mock('@oxy.so/bloom/list', () => ({
  VirtualList: (p: ComponentProps<typeof VirtualList<NotificationFeedRow>>) => (
    <div>
      {p.ListHeaderComponent as ReactNode}
      {p.data?.length
        ? p.data.map((item, index) => <div key={item.key}>{p.renderItem?.({ item, index })}</div>)
        : (p.ListEmptyComponent as ReactNode)}
      {p.ListFooterComponent as ReactNode}
    </div>
  ),
  ListItem: ({
    label,
    onPress,
    title,
    supporting,
    trailing,
  }: {
    label: string;
    onPress?: () => void;
    title?: ReactNode;
    supporting?: ReactNode;
    trailing?: ReactNode;
  }) => (
    <article aria-label={label} onClick={onPress}>
      {title}
      {supporting}
      {trailing}
    </article>
  ),
}));
vi.mock('@/features/notifications/runtime/use-notifications', () => ({
  useNotifications: (_limit: number, filter: string) => {
    env.filter = filter;
    return {
      isPending: env.mode === 'loading',
      isError: env.mode === 'error',
      refetch: env.retry,
      data:
        env.mode === 'ready'
          ? {
              unreadCount: 1,
              notifications: [
                {
                  _id: 'one',
                  title: 'First',
                  body: 'Résumé',
                  priority: 'high',
                  type: 'reminder',
                  status: 'sent',
                  data: { path: '/settings/memory' },
                  createdAt: '2026-12-04T00:00:00Z',
                },
              ],
            }
          : undefined,
    };
  },
  useMarkAsRead: () => ({ mutate: env.mark }),
  useMarkAllAsRead: () => ({ mutate: env.markAll }),
  useDismissNotification: () => ({ mutate: env.dismiss }),
}));
import NotificationsScreen from '../../../../../app/(app)/(own-header)/(tabs)/notifications';

let tree: ReactTestRenderer;
const find = (type: string) => tree.root.findAllByType(type as never);
async function mount() {
  await act(async () => {
    tree = create(<NotificationsScreen />);
  });
}
async function rerender() {
  await act(async () => tree.update(<NotificationsScreen />));
}
beforeEach(() => {
  Object.assign(env, { signedIn: true, resolved: true, platform: 'web', mode: 'ready' });
  vi.clearAllMocks();
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
});

describe('notifications destination', () => {
  it('keeps loading, guest, retry and empty states distinct', async () => {
    env.resolved = false;
    await mount();
    expect(find('Skeleton')).toHaveLength(1);
    env.resolved = true;
    env.signedIn = false;
    await rerender();
    expect(env.signIn).not.toHaveBeenCalled();
    await act(async () => find('EmptyState')[0]?.props.action.onPress());
    expect(env.signIn).toHaveBeenCalledOnce();
    env.signedIn = true;
    env.mode = 'error';
    await rerender();
    expect(find('EmptyState')[0]?.props.title).toBe('pages.notifications.loadFailed');
    await act(async () => find('EmptyState')[0]?.props.action.onPress());
    expect(env.retry).toHaveBeenCalledOnce();
    env.mode = 'empty';
    await rerender();
    expect(find('EmptyState')[0]?.props.title).toBe('pages.notifications.emptyTitle');
  });
  it('uses the compiled row for reading, navigation and a separate dismiss action, and filters on title or body', async () => {
    await mount();
    const row = find('article')[0];
    expect(row?.props['aria-label']).toContain('First');
    await act(async () => row?.props.onClick());
    expect(env.mark.mock.calls[0]?.[0]).toBe('one');
    expect(env.push).toHaveBeenCalledWith('/settings/memory');
    const dismiss = find('Button').find((n) => n.props.accessibilityLabel === 'First');
    expect(dismiss?.props.stopPropagation).toBe(true);
    await act(async () => dismiss?.props.onPress());
    expect(env.dismiss.mock.calls[0]?.[0]).toBe('one');
    await act(async () =>
      find('Button')
        .find((n) => n.props.accessibilityLabel === 'pages.notifications.markAllRead')
        ?.props.onPress(),
    );
    expect(env.markAll).toHaveBeenCalledOnce();
    await act(async () => find('Search')[0]?.props.onChangeText('resume'));
    expect(find('article')).toHaveLength(1);
    await act(async () => find('Search')[0]?.props.onChangeText('other'));
    expect(find('article')).toHaveLength(0);
    await act(async () => find('Tabs')[0]?.props.onValueChange('agent_task_complete'));
    expect(env.filter).toBe('agent_task_complete');
    env.platform = 'android';
    await rerender();
    expect(find('Search')).toHaveLength(0);
    await act(async () => find('main')[0]?.props.onQueryChange('First'));
    expect(find('article')).toHaveLength(1);
  });
});
