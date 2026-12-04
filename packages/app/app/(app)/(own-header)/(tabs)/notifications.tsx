import {
  notificationHref,
  type InboxNotification,
} from '@/features/notifications/model/notification-center-items';
import {
  notificationFeedRows,
  notificationFilters,
  notificationViewRows,
  type NotificationFilter,
} from '@/features/notifications/model/notification-feed';
import {
  useDismissNotification,
  useMarkAllAsRead,
  useMarkAsRead,
  useNotifications,
} from '@/features/notifications/runtime/use-notifications';
import {
  NotificationSkeleton,
  NotificationsFeed,
} from '@/features/notifications/ui/NotificationsView.generated';
import { useTranslation } from '@/shared/i18n/use-translation';
import { EmptyState } from '@/shared/ui/empty-state';
import { SearchDestination } from '@/shared/ui/search-destination';
import { toElement } from '@oxy.so/bloom-language/core';
import { Button } from '@oxy.so/bloom/button';
import { RiCheckDoubleLine } from '@oxy.so/bloom/icons/RiCheckDoubleLine';
import { RiSettings3Line } from '@oxy.so/bloom/icons/RiSettings3Line';
import { toast } from '@oxy.so/bloom/toast';
import { useAuth } from '@oxy.so/services/ui/client';
import { type Href, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';

const K = 'pages.notifications';
const FILTER_LABELS = {
  all: 'common.all',
  chat_response_ready: K + '.chats',
  agent_task_complete: K + '.tasks',
};

/** Activity: the inbox, drawn by `Notifications.bloom`; this screen owns the data and the intents. */
export default function NotificationsScreen() {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const { user, canUsePrivateApi, isAuthResolved, isPrivateApiPending, signIn } = useAuth();
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [query, setQuery] = useState('');
  const feed = useNotifications(30, filter);
  const mark = useMarkAsRead();
  const markAll = useMarkAllAsRead();
  const dismiss = useDismissNotification();
  const waitingForAccount = !isAuthResolved || isPrivateApiPending;
  const signedIn = !!user?.id && canUsePrivateApi;
  const notifications = feed.data?.notifications;
  const rows = useMemo(
    () =>
      notificationViewRows(notificationFeedRows(notifications ?? [], query, locale), {
        section: (section) => t(K + '.' + section),
        dismiss: (title) => t(K + '.dismissItem', { title }),
      }),
    [notifications, query, locale, t],
  );
  const failedAction = () => toast.error(t(K + '.actionFailed'));

  function open(notification: InboxNotification) {
    if (notification.status !== 'read') mark.mutate(notification._id, { onError: failedAction });
    const href = notificationHref(notification);
    if (href) router.push(href as Href);
  }
  function loadMore() {
    if (feed.hasNextPage && !feed.isFetching) void feed.fetchNextPage();
  }

  const unread = feed.data?.unreadCount ?? 0;
  const searchLabel = t(K + '.search');
  const actions = signedIn ? (
    <>
      {unread > 0 ? (
        <Button
          tone="neutral"
          appearance="plain"
          icon={RiCheckDoubleLine}
          accessibilityLabel={t(K + '.markAllRead')}
          disabled={markAll.isPending}
          onPress={() => markAll.mutate(undefined, { onError: failedAction })}
        />
      ) : null}
      <Button
        tone="neutral"
        appearance="plain"
        icon={RiSettings3Line}
        accessibilityLabel={t('notifications.subtitle')}
        onPress={() => router.push('/settings/proactive')}
      />
    </>
  ) : undefined;

  let body;
  if (waitingForAccount || (signedIn && feed.isPending)) {
    body = toElement(NotificationSkeleton());
  } else if (!signedIn) {
    body = (
      <EmptyState
        title={t(K + '.signInTitle')}
        action={{
          label: t(K + '.signIn'),
          onPress: () => {
            void signIn().catch(failedAction);
          },
        }}
      />
    );
  } else if (feed.isError && !feed.data) {
    body = (
      <EmptyState
        title={t(K + '.loadFailed')}
        action={{ label: t(K + '.retry'), onPress: () => void feed.refetch() }}
      />
    );
  } else {
    const filtering = !!query.trim() || filter !== 'all';
    const paging = feed.isFetchingNextPage
      ? 'loading'
      : feed.isFetchNextPageError
        ? 'retry'
        : feed.hasNextPage
          ? 'more'
          : 'idle';
    body = toElement(
      NotificationsFeed({
        tabs: notificationFilters.map((id) => ({
          id,
          label: t(FILTER_LABELS[id]),
          count: id === 'all' ? unread : 0,
        })),
        active: filter,
        rows,
        empty: {
          title: t(filtering ? 'common.noResults' : K + '.emptyTitle'),
          subtitle: t(filtering ? K + '.emptyFilter' : K + '.emptyDescription'),
        },
        paging: {
          state: paging,
          label: t(paging === 'retry' ? K + '.retry' : K + '.older'),
          failed: t(K + '.loadFailed'),
        },
        refreshing: feed.isRefetching,
        onTab: (id) => {
          if (notificationFilters.includes(id as NotificationFilter))
            setFilter(id as NotificationFilter);
        },
        onOpen: (id) => {
          const notification = notifications?.find((item) => item._id === id);
          if (notification) open(notification);
        },
        onDismiss: (id) => dismiss.mutate(id, { onError: failedAction }),
        onRefresh: () => void feed.refetch(),
        onMore: loadMore,
      }),
    );
  }
  return (
    <SearchDestination
      title={t('notifications.title')}
      searchLabel={searchLabel}
      query={query}
      onQueryChange={setQuery}
      actions={actions}
    >
      {body}
    </SearchDestination>
  );
}
