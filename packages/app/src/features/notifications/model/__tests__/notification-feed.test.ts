import { describe, expect, it } from 'vitest';
import { notificationHref } from '../notification-center-items';
import { mergeNotifications, notificationFeedRows, notificationPage } from '../notification-feed';

const now = new Date(2026, 11, 4, 12);
const notice = {
  type: 'reminder',
  title: 'Reunión',
  body: 'Crédito listo',
  status: 'sent',
  priority: 'normal',
  createdAt: now.toISOString(),
} as const;

describe('notification inbox', () => {
  it('accepts current and legacy ids and advances the server offset past dismissed entries', () => {
    const page = notificationPage(
      {
        notifications: [
          { ...notice, id: 'current' },
          { ...notice, _id: 'legacy' },
          { ...notice, id: 'gone', status: 'dismissed' },
        ],
        total: 4,
        unreadCount: 1,
      },
      0,
    );
    expect(page.notifications.map((n) => n._id)).toEqual(['current', 'legacy']);
    expect(page.nextOffset).toBe(3);
    expect(
      notificationPage({ notifications: [], total: 4, unreadCount: 1 }, 3).nextOffset,
    ).toBeUndefined();
    expect(
      mergeNotifications([
        page,
        {
          ...page,
          notifications: [
            { ...notice, _id: 'legacy' },
            { ...notice, _id: 'last' },
          ],
        },
      ]).map((n) => n._id),
    ).toEqual(['current', 'legacy', 'last']);
  });

  it('sections by local calendar day and searches title and body across newly loaded pages', () => {
    const notifications = [
      { ...notice, _id: 'today' },
      {
        ...notice,
        _id: 'week',
        createdAt: new Date(2026, 11, 1).toISOString(),
        title: 'Otra',
        body: 'Reunión de equipo',
      },
      {
        ...notice,
        _id: 'old',
        createdAt: new Date(2026, 10, 23).toISOString(),
        title: 'Otra',
        body: 'Distinta',
      },
    ];
    expect(notificationFeedRows(notifications, '', 'es', now).map((r) => r.key)).toEqual([
      'section-today',
      'today',
      'section-week',
      'week',
      'section-earlier',
      'old',
    ]);
    expect(
      notificationFeedRows(notifications.slice(0, 1), ' reunion ', 'es', now).map((r) => r.key),
    ).toEqual(['section-today', 'today']);
    expect(notificationFeedRows(notifications, ' reunion ', 'es', now).map((r) => r.key)).toEqual([
      'section-today',
      'today',
      'section-week',
      'week',
    ]);
    expect(notificationFeedRows(notifications, 'CREDITO', 'es', now).map((r) => r.key)).toEqual([
      'section-today',
      'today',
    ]);
  });

  it('opens the action supplied by the app or the notification’s agent or conversation', () => {
    expect(notificationHref({ data: { path: '/settings/memory', agentHandle: 'mira' } })).toBe(
      '/settings/memory',
    );
    expect(notificationHref({ data: { agentHandle: 'mira' } })).toBe('/@mira');
    expect(notificationHref({ data: { agentId: 'abc' } })).toBe('/agents/abc');
    expect(notificationHref({ data: { conversationId: 'xyz', path: '//example.org' } })).toBe(
      '/(app)/c/xyz',
    );
  });
});
