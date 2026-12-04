import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationViewRow } from '../NotificationsView.generated';

interface FeedProps {
  tabs: { id: string; label: string; count: number }[];
  active: string;
  rows: NotificationViewRow[];
  empty: { title: string; subtitle: string };
  paging: { state: string; label: string; failed: string };
  onTab: (id: string) => void;
  onOpen: (id: string) => void;
  onDismiss: (id: string) => void;
  onMore: () => void;
}

const env = vi.hoisted(() => ({
  signedIn: true,
  resolved: true,
  mode: 'ready',
  push: vi.fn(),
  mark: vi.fn(),
  dismiss: vi.fn(),
  markAll: vi.fn(),
  retry: vi.fn(),
  fetchNext: vi.fn(),
  signIn: vi.fn(async () => {}),
  filter: 'all',
  hasNextPage: false,
  nextError: false,
  feed: undefined as unknown,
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
vi.mock('@oxy.so/bloom-language/core', () => ({ toElement: (x: unknown) => x }));
vi.mock('@oxy.so/bloom/button', () => ({ Button: 'Button' }));
vi.mock('@oxy.so/bloom/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@oxy.so/bloom/icons/RiCheckDoubleLine', () => ({ RiCheckDoubleLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiSettings3Line', () => ({ RiSettings3Line: () => null }));
vi.mock('@/features/notifications/ui/NotificationsView.generated', () => ({
  NotificationSkeleton: () => 'skeleton',
  NotificationsFeed: (props: unknown) => {
    env.feed = props;
    return 'feed';
  },
}));
vi.mock('@/features/notifications/runtime/use-notifications', () => ({
  useNotifications: (_limit: number, filter: string) => {
    env.filter = filter;
    return {
      isPending: env.mode === 'loading',
      isError: env.mode === 'error',
      isRefetching: false,
      isFetching: false,
      isFetchingNextPage: false,
      isFetchNextPageError: env.nextError,
      hasNextPage: env.hasNextPage,
      fetchNextPage: env.fetchNext,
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
          : env.mode === 'empty'
            ? { unreadCount: 0, notifications: [] }
            : undefined,
    };
  },
  useMarkAsRead: () => ({ mutate: env.mark }),
  useMarkAllAsRead: () => ({ mutate: env.markAll }),
  useDismissNotification: () => ({ mutate: env.dismiss }),
}));
import NotificationsScreen from '../../../../../app/(app)/(own-toolbar)/(tabs)/notifications';

let tree: ReactTestRenderer;
const find = (type: string) => tree.root.findAllByType(type as never);
const feed = () => env.feed as FeedProps;
const notices = () => feed().rows.filter((row) => !row.header);
async function mount() {
  await act(async () => {
    tree = create(<NotificationsScreen />);
  });
}
async function rerender() {
  await act(async () => tree.update(<NotificationsScreen />));
}
beforeEach(() => {
  Object.assign(env, {
    signedIn: true,
    resolved: true,
    mode: 'ready',
    hasNextPage: false,
    nextError: false,
    feed: undefined,
  });
  vi.clearAllMocks();
});
afterEach(async () => {
  if (tree) await act(async () => tree.unmount());
});

describe('activity destination', () => {
  it('keeps loading, guest, retry and empty states distinct', async () => {
    env.resolved = false;
    await mount();
    expect(JSON.stringify(tree.toJSON())).toContain('skeleton');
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
    expect(feed().rows).toEqual([]);
    expect(feed().empty.title).toBe('pages.notifications.emptyTitle');
  });

  it('hands the view its tabs and rows, and takes back reading, dismissing and filtering', async () => {
    await mount();
    expect(feed().tabs.map((tab) => [tab.id, tab.count])).toEqual([
      ['all', 1],
      ['chat_response_ready', 0],
      ['agent_task_complete', 0],
    ]);
    expect(feed().rows[0]?.header).toBe('pages.notifications.today');
    expect(notices()).toMatchObject([
      { id: 'one', title: 'First', kind: 'reminder', unread: true, openable: true },
    ]);
    expect(notices()[0]?.dismissLabel).toBe('First');

    await act(async () => feed().onOpen('one'));
    expect(env.mark.mock.calls[0]?.[0]).toBe('one');
    expect(env.push).toHaveBeenCalledWith('/settings/memory');
    await act(async () => feed().onDismiss('one'));
    expect(env.dismiss.mock.calls[0]?.[0]).toBe('one');
    await act(async () =>
      find('Button')
        .find((n) => n.props.accessibilityLabel === 'pages.notifications.markAllRead')
        ?.props.onPress(),
    );
    expect(env.markAll).toHaveBeenCalledOnce();
    await act(async () =>
      find('Button')
        .find((n) => n.props.accessibilityLabel === 'notifications.subtitle')
        ?.props.onPress(),
    );
    expect(env.push).toHaveBeenLastCalledWith('/settings/proactive');

    await act(async () => find('main')[0]?.props.onQueryChange('resume'));
    expect(notices()).toHaveLength(1);
    await act(async () => find('main')[0]?.props.onQueryChange('other'));
    expect(notices()).toHaveLength(0);
    expect(feed().empty.title).toBe('common.noResults');
    await act(async () => find('main')[0]?.props.onQueryChange(''));
    await act(async () => feed().onTab('agent_task_complete'));
    expect(env.filter).toBe('agent_task_complete');
    await act(async () => feed().onTab('nonsense'));
    expect(env.filter).toBe('agent_task_complete');
  });

  it('pages: older rows on request, and a retry after a failed page', async () => {
    env.hasNextPage = true;
    await mount();
    expect(feed().paging.state).toBe('more');
    await act(async () => feed().onMore());
    expect(env.fetchNext).toHaveBeenCalledOnce();
    env.nextError = true;
    await rerender();
    expect(feed().paging).toMatchObject({ state: 'retry', label: 'pages.notifications.retry' });
    await act(async () => feed().onMore());
    expect(env.fetchNext).toHaveBeenCalledTimes(2);
  });
});
