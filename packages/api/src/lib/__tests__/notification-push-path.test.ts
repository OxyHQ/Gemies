/**
 * Every push carries `path`, the app's screen a tap opens (Bloom's `Notifications`: the service
 * worker opens `data.path`; Android hands it to `onOpen`): a gemie's chat, the conversation, a gemie
 * with no handle, or the inbox. The same `path` on Web Push, FCM and Expo, beside every field the
 * Expo app's tap reads today (`agentHandle`, `agentId`, `conversationId`, `notificationId`, `type`).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationPath } from '../notification-path.js';

const sent = vi.hoisted(() => ({
  web: [] as string[],
  fcm: [] as Array<{ data: Record<string, string> }>,
  expo: [] as Array<{ data?: Record<string, unknown> }>,
  row: null as Record<string, unknown> | null,
}));

vi.mock('../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../db/notifications/notificationRepository.js', () => ({
  countUnread: vi.fn(),
  createNotification: vi.fn(async (_db: unknown, input: Record<string, unknown>) => ({
    id: 'n1',
    oxyUserId: input.oxyUserId,
    type: input.type,
    title: input.title,
    body: input.body,
    priority: input.priority,
    data: input.data ?? null,
    conversationId: input.conversationId ?? null,
    deliveryStatus: input.deliveryStatus,
    createdAt: new Date(0),
  })),
  deactivatePushTokenById: vi.fn(),
  deactivatePushTokenByToken: vi.fn(),
  deactivateWebPushSubscriptionById: vi.fn(),
  dismissNotification: vi.fn(),
  hasActivePushToken: vi.fn(async () => true),
  hasActiveWebPushSubscription: vi.fn(async () => true),
  listActivePushTokens: vi.fn(async () => [
    { id: 't1', token: 'fcm-token-1', service: 'fcm' },
    { id: 't2', token: 'ExponentPushToken[abc]', service: 'expo' },
  ]),
  listActiveWebPushSubscriptions: vi.fn(async () => [
    { id: 'w1', endpoint: 'https://push.example/1', keysP256dh: 'p', keysAuth: 'a' },
  ]),
  markAllNotificationsRead: vi.fn(),
  markNotificationRead: vi.fn(),
  setDeliveryStatus: vi.fn(),
  touchPushTokens: vi.fn(),
}));
vi.mock('../../db/integrations/connectedAccountRepository.js', () => ({
  findPersonAccountOf: vi.fn(),
}));
vi.mock('../connected-accounts.js', () => ({ notifyAccountPerson: vi.fn() }));
vi.mock('../realtime/publish.js', () => ({ publishAccountEvent: vi.fn() }));
vi.mock('../logger.js', () => ({
  log: { general: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
}));
vi.mock('../web-push.js', () => ({
  VAPID_PUBLIC_KEY: 'test-key',
  isUnrecoverableSubscriptionError: () => false,
  webPush: {
    sendNotification: vi.fn(async (_sub: unknown, payload: string) => {
      sent.web.push(payload);
    }),
  },
}));
vi.mock('../fcm-push.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../fcm-push.js')>();
  return {
    fcmData: actual.fcmData,
    sendFcm: vi.fn(async (_tokens: string[], message: { data: Record<string, string> }) => {
      sent.fcm.push(message);
      return { delivered: true, deadTokens: [] };
    }),
  };
});
vi.mock('expo-server-sdk', () => {
  class Expo {
    static isExpoPushToken() {
      return true;
    }
    chunkPushNotifications(messages: unknown[]) {
      return [messages];
    }
    async sendPushNotificationsAsync(messages: Array<{ data?: Record<string, unknown> }>) {
      sent.expo.push(...messages);
      return messages.map(() => ({ status: 'ok', id: 'r1' }));
    }
    chunkPushNotificationReceiptIds(ids: unknown[]) {
      return [ids];
    }
    async getPushNotificationReceiptsAsync() {
      return {};
    }
  }
  return { default: Expo };
});

const { sendNotification } = await import('../notification-service.js');

describe('notificationPath', () => {
  it('a gemie’s message opens its chat', () => {
    expect(
      notificationPath({ conversationId: 'c1', data: { agentHandle: 'pepe', agentId: 'g1' } }),
    ).toBe('/@pepe');
  });

  it('a conversation opens it, from the row or the data', () => {
    expect(notificationPath({ conversationId: 'c1', data: null })).toBe('/c/c1');
    expect(notificationPath({ data: { conversationId: 'c2' } })).toBe('/c/c2');
  });

  it('a gemie with no handle opens its page', () => {
    expect(notificationPath({ data: { agentId: 'g1' } })).toBe('/agents/g1');
    expect(
      notificationPath({ data: { gemieId: 'g2', event: 'gemie_phone_line_fee_failed' } }),
    ).toBe('/agents/g2');
  });

  it('a path the notification names wins, when it is a path of the app', () => {
    expect(notificationPath({ conversationId: 'c1', data: { path: '/settings/usage' } })).toBe(
      '/settings/usage',
    );
    expect(
      notificationPath({ conversationId: 'c1', data: { path: 'https://evil.example/' } }),
    ).toBe('/c/c1');
    expect(notificationPath({ data: { path: '//evil.example/' } })).toBe('/notifications');
  });

  it('anything else opens the inbox', () => {
    expect(notificationPath({ data: { callId: 'x' } })).toBe('/notifications');
    expect(notificationPath({})).toBe('/notifications');
  });

  it('never an origin, and the values are escaped into one segment', () => {
    expect(notificationPath({ conversationId: 'a/b?c' })).toBe('/c/a%2Fb%3Fc');
  });
});

describe('every push carries the path', () => {
  beforeEach(() => {
    sent.web.length = 0;
    sent.fcm.length = 0;
    sent.expo.length = 0;
  });

  it('Web Push, FCM and Expo carry the same path beside the fields the Expo app reads', async () => {
    await sendNotification({
      userId: 'u1',
      type: 'agent_task_complete' as never,
      title: 'Pepe',
      body: 'Done',
      conversationId: 'c1',
      data: { agentId: 'g1', agentHandle: 'pepe', messageId: 'm1' },
    });

    expect(sent.web).toHaveLength(1);
    const web = JSON.parse(sent.web[0] ?? '{}') as Record<string, unknown>;
    expect(web).toMatchObject({
      title: 'Pepe',
      body: 'Done',
      path: '/@pepe',
      agentHandle: 'pepe',
      agentId: 'g1',
      conversationId: 'c1',
      notificationId: 'n1',
    });

    expect(sent.fcm[0]?.data).toMatchObject({
      path: '/@pepe',
      agentHandle: 'pepe',
      conversationId: 'c1',
    });
    expect(sent.expo[0]?.data).toMatchObject({
      path: '/@pepe',
      agentHandle: 'pepe',
      conversationId: 'c1',
    });
  });

  it('a system notice opens the inbox', async () => {
    await sendNotification({
      userId: 'u1',
      type: 'system' as never,
      title: 'Prices',
      body: 'They change',
      data: { event: 'gemie_phone_price_change' },
    });
    expect(JSON.parse(sent.web[0] ?? '{}').path).toBe('/notifications');
    expect(sent.fcm[0]?.data.path).toBe('/notifications');
  });
});
