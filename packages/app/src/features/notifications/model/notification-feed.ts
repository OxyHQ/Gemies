import type { NotificationViewRow } from '../ui/NotificationsView.generated';
import { notificationHref, shortAge, type InboxNotification } from './notification-center-items';

export const notificationFilters = ['all', 'chat_response_ready', 'agent_task_complete'] as const;
export type NotificationFilter = (typeof notificationFilters)[number];
export type TimeSection = 'today' | 'week' | 'earlier';
export type NotificationFeedRow =
  | { key: string; kind: 'section'; section: TimeSection }
  | { key: string; kind: 'notification'; notification: InboxNotification };

export interface NotificationPage {
  notifications: InboxNotification[];
  total: number;
  unreadCount: number;
  nextOffset?: number;
}

/** SQL rows use id; responses from before the API migration use _id. */
type WireNotification = Omit<InboxNotification, '_id'> & { id?: string; _id?: string };
export function notificationPage(
  response: { notifications: WireNotification[]; total: number; unreadCount: number },
  offset: number,
): NotificationPage {
  const end = offset + response.notifications.length;
  const notifications: InboxNotification[] = [];
  for (const record of response.notifications) {
    const id = record.id || record._id;
    if (id && record.status !== 'dismissed') notifications.push({ ...record, _id: id });
  }
  return {
    notifications,
    total: response.total,
    unreadCount: response.unreadCount,
    nextOffset: end > offset && end < response.total ? end : undefined,
  };
}

/** A row can move across an offset boundary as new updates arrive. Keep its first occurrence. */
export function mergeNotifications(pages: readonly NotificationPage[]): InboxNotification[] {
  const byId = new Map<string, InboxNotification>();
  for (const page of pages) {
    for (const item of page.notifications) {
      if (!byId.has(item._id)) byId.set(item._id, item);
    }
  }
  return [...byId.values()];
}

function searchText(value: string, locale: string): string {
  return value.toLocaleLowerCase(locale).normalize('NFD').replace(/\p{M}/gu, '');
}

export function notificationFeedRows(
  notifications: readonly InboxNotification[],
  query: string,
  locale: string,
  now = new Date(),
): NotificationFeedRow[] {
  const needle = searchText(query.trim(), locale);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const week = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7);
  const rows: NotificationFeedRow[] = [];
  const sections = new Set<TimeSection>();
  for (const notification of notifications) {
    if (
      needle &&
      !searchText(notification.title, locale).includes(needle) &&
      !searchText(notification.body, locale).includes(needle)
    )
      continue;
    const time = Date.parse(notification.createdAt);
    const section = time >= today.getTime() ? 'today' : time >= week.getTime() ? 'week' : 'earlier';
    if (!sections.has(section)) {
      sections.add(section);
      rows.push({ kind: 'section', key: 'section-' + section, section });
    }
    rows.push({ kind: 'notification', key: notification._id, notification });
  }
  return rows;
}

export function notificationViewRows(
  rows: readonly NotificationFeedRow[],
  labels: { section: (section: TimeSection) => string; dismiss: (title: string) => string },
  now = Date.now(),
): NotificationViewRow[] {
  return rows.map((row) => {
    if (row.kind === 'section') {
      return {
        id: row.key,
        header: labels.section(row.section),
        kind: '',
        priority: 'normal',
        title: '',
        body: '',
        time: '',
        unread: false,
        openable: false,
        dismissLabel: '',
      };
    }
    const item = row.notification;
    return {
      id: item._id,
      kind: item.type,
      priority: item.priority,
      title: item.title,
      body: item.body,
      time: shortAge(item.createdAt, now),
      unread: item.status !== 'read',
      openable: notificationHref(item) !== null,
      dismissLabel: labels.dismiss(item.title),
    };
  });
}
