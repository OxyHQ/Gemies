import {
  notificationHref,
  type InboxNotification,
} from '@/features/notifications/model/notification-center-items';
import {
  notificationFeedRows,
  notificationFilters,
  type NotificationFeedRow,
  type NotificationFilter,
} from '@/features/notifications/model/notification-feed';
import {
  useDismissNotification,
  useMarkAllAsRead,
  useMarkAsRead,
  useNotifications,
} from '@/features/notifications/runtime/use-notifications';
import {
  NotificationFeed,
  NotificationRow,
} from '@/features/notifications/ui/NotificationFeed.bloom';
import { notificationIcon } from '@/features/notifications/ui/notification-icons';
import { useTranslation } from '@/shared/i18n/use-translation';
import { EmptyState } from '@/shared/ui/empty-state';
import { SearchDestination } from '@/shared/ui/search-destination';
import { ListRowsSkeleton } from '@/shared/ui/skeletons';
import { Embed, toElement } from '@oxy.so/bloom-language/core';
import { Admonition } from '@oxy.so/bloom/admonition';
import { Badge } from '@oxy.so/bloom/badge';
import { Button } from '@oxy.so/bloom/button';
import { RiCheckDoubleLine } from '@oxy.so/bloom/icons/RiCheckDoubleLine';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { RiSettings3Line } from '@oxy.so/bloom/icons/RiSettings3Line';
import { Search } from '@oxy.so/bloom/search';
import { Tabs, TabsTrigger } from '@oxy.so/bloom/tabs';
import { useTheme } from '@oxy.so/bloom/theme';
import { toast } from '@oxy.so/bloom/toast';
import { Muted, Text } from '@oxy.so/bloom/typography';
import { useAuth } from '@oxy.so/services/ui/client';
import { type Href, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Linking, Platform, StyleSheet, View } from 'react-native';

const K = 'pages.notifications';
const PRIORITY_TONES = {
  urgent: 'error',
  high: 'warning',
  normal: 'info',
  low: 'default',
} as const;
const FILTER_LABELS = {
  all: 'common.all',
  chat_response_ready: K + '.chats',
  agent_task_complete: K + '.tasks',
};

export default function NotificationsScreen() {
  const { t, locale } = useTranslation();
  const router = useRouter();
  const { colors } = useTheme();
  const { user, canUsePrivateApi, isAuthResolved, isPrivateApiPending, signIn } = useAuth();
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [query, setQuery] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const feed = useNotifications(30, filter);
  const mark = useMarkAsRead();
  const markAll = useMarkAllAsRead();
  const dismiss = useDismissNotification();
  const waitingForAccount = !isAuthResolved || isPrivateApiPending;
  const signedIn = !!user?.id && canUsePrivateApi;
  const rows = useMemo(
    () => notificationFeedRows(feed.data?.notifications ?? [], query, locale),
    [feed.data, query, locale],
  );
  const dates = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
    [locale],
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
  function renderRow(row: NotificationFeedRow) {
    if (row.kind === 'section') {
      return Embed(
        <View style={styles.section}>
          <Text accessibilityRole="header" variant="caption-1-semibold">
            {t(K + '.' + row.section)}
          </Text>
        </View>,
      );
    }
    const item = row.notification;
    const Icon = notificationIcon(item.type);
    const unread = item.status !== 'read';
    const time = Date.parse(item.createdAt);
    return NotificationRow({
      label: [item.title, item.body, unread && t(K + '.unreadItem')].filter(Boolean).join('. '),
      summary: item.body,
      interactive: unread || !!notificationHref(item),
      onOpen: unread || notificationHref(item) ? () => open(item) : undefined,
      title: Embed(
        <Text variant={unread ? 'body-semibold' : 'body-regular'} numberOfLines={2}>
          {item.title}
        </Text>,
      ),
      leading: Embed(
        <Badge dot color={PRIORITY_TONES[item.priority]} invisible={!unread}>
          <Icon width={20} height={20} fill={colors.textSecondary} />
        </Badge>,
      ),
      trailing: Embed(
        <View style={styles.trailing}>
          {Number.isFinite(time) ? <Muted>{dates.format(time)}</Muted> : null}
          <Button
            tone="neutral"
            appearance="plain"
            size="sm"
            icon={RiCloseLine}
            stopPropagation
            accessibilityLabel={t(K + '.dismissItem', { title: item.title })}
            onPress={() => dismiss.mutate(item._id, { onError: failedAction })}
          />
        </View>,
      ),
    });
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
        pressed={showSettings}
        accessibilityLabel={t('notifications.subtitle')}
        onPress={() => setShowSettings(!showSettings)}
      />
    </>
  ) : undefined;

  const header = (
    <View style={styles.header}>
      {Platform.OS === 'web' ? (
        <Search
          label={searchLabel}
          value={query}
          onChangeText={setQuery}
          onClearText={() => setQuery('')}
        />
      ) : null}
      <Tabs
        value={filter}
        onValueChange={(next) => {
          if (notificationFilters.includes(next as NotificationFilter))
            setFilter(next as NotificationFilter);
        }}
      >
        {notificationFilters.map((id) => (
          <TabsTrigger
            key={id}
            value={id}
            label={t(FILTER_LABELS[id])}
            count={id === 'all' ? unread : undefined}
          />
        ))}
      </Tabs>
      {showSettings ? (
        <View style={styles.controls}>
          <Button
            tone="neutral"
            appearance="subtle"
            onPress={() => router.push('/settings/proactive')}
          >
            {t('settings.sections.proactive')}
          </Button>
          {Platform.OS !== 'web' ? (
            <Button
              tone="neutral"
              appearance="subtle"
              onPress={() => {
                void Linking.openSettings().catch(failedAction);
              }}
            >
              {t('settings.devices.openSettings')}
            </Button>
          ) : null}
        </View>
      ) : null}
      {feed.isRefetchError ? (
        <Admonition type="warning">
          <Text>{t(K + '.loadFailed')}</Text>
          <Button onPress={() => void feed.refetch()}>{t(K + '.retry')}</Button>
        </Admonition>
      ) : null}
    </View>
  );

  let body;
  if (waitingForAccount || (signedIn && feed.isPending)) {
    body = <ListRowsSkeleton rows={5} mark="tile" />;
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
    const empty = (
      <EmptyState
        title={t(filtering ? 'common.noResults' : K + '.emptyTitle')}
        description={t(filtering ? K + '.emptyFilter' : K + '.emptyDescription')}
      />
    );
    const footer = feed.isFetchingNextPage ? (
      <ListRowsSkeleton rows={2} mark="tile" />
    ) : feed.hasNextPage ? (
      <View style={styles.section}>
        {feed.isFetchNextPageError ? <Muted>{t(K + '.loadFailed')}</Muted> : null}
        <Button tone="neutral" appearance="plain" onPress={loadMore}>
          {t(feed.isFetchNextPageError ? K + '.retry' : K + '.older')}
        </Button>
      </View>
    ) : null;
    body = toElement(
      NotificationFeed({
        rows,
        identity: 'notifications-' + user?.id + '-' + filter,
        header: Embed(header),
        empty: Embed(empty),
        footer: footer ? Embed(footer) : null,
        renderRow,
        onEnd: () => {
          if (!feed.isFetchNextPageError) loadMore();
        },
        refreshing: feed.isRefetching,
        onRefresh: () => {
          void feed.refetch();
        },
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

const styles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingTop: 8, gap: 8 },
  section: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  trailing: { alignItems: 'flex-end', gap: 2 },
});
