import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * The FCM sender against a stand-in for firebase-admin: what it sends, which refusals deactivate
 * a token, and that nothing is sent without the credential. The credential here is a synthetic
 * service account built at run time; no real one exists in this repository.
 */
const firebase = vi.hoisted(() => ({
  apps: [] as Array<{ name: string }>,
  initializeApp: vi.fn((_options: unknown, name: string) => {
    const app = { name };
    firebase.apps.push(app);
    return app;
  }),
  sendEachForMulticast: vi.fn(),
}));

vi.mock('firebase-admin/app', () => ({
  cert: (account: unknown) => ({ account }),
  getApps: () => firebase.apps,
  getApp: (name: string) => firebase.apps.find((app) => app.name === name),
  initializeApp: firebase.initializeApp,
}));
vi.mock('firebase-admin/messaging', () => ({
  getMessaging: () => ({ sendEachForMulticast: firebase.sendEachForMulticast }),
}));
vi.mock('../logger.js', () => ({
  log: { general: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } },
}));

function syntheticServiceAccount(): string {
  const account = { type: 'service_account', project_id: 'synthetic-project' };
  return Buffer.from(JSON.stringify(account)).toString('base64');
}

async function freshModule() {
  vi.resetModules();
  return import('../fcm-push.js');
}

const MESSAGE = {
  title: 'Alia',
  body: 'Done',
  data: { conversationId: 'c1' },
  priority: 'normal' as const,
};

beforeEach(() => {
  firebase.apps.length = 0;
  firebase.initializeApp.mockClear();
  firebase.sendEachForMulticast.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('sendFcm', () => {
  it('sends nothing without the service account', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', '');
    const { sendFcm, isFcmConfigured } = await freshModule();
    expect(isFcmConfigured()).toBe(false);
    expect(await sendFcm(['token-a'], MESSAGE)).toEqual({ delivered: false, deadTokens: [] });
    expect(firebase.sendEachForMulticast).not.toHaveBeenCalled();
  });

  it('refuses a value that is not a service account', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', Buffer.from('{}').toString('base64'));
    const { isFcmConfigured } = await freshModule();
    expect(isFcmConfigured()).toBe(false);
    expect(firebase.initializeApp).not.toHaveBeenCalled();
  });

  it('sends Android a notification in the `default` channel with the data the tap reads', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', syntheticServiceAccount());
    firebase.sendEachForMulticast.mockResolvedValue({ responses: [{ success: true }] });
    const { sendFcm } = await freshModule();

    const result = await sendFcm(['token-a'], { ...MESSAGE, priority: 'high' });

    expect(result).toEqual({ delivered: true, deadTokens: [] });
    expect(firebase.initializeApp).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'synthetic-project' }),
      'gemies-push',
    );
    expect(firebase.sendEachForMulticast).toHaveBeenCalledWith({
      tokens: ['token-a'],
      notification: { title: 'Alia', body: 'Done' },
      data: { conversationId: 'c1' },
      android: { priority: 'high', notification: { channelId: 'default' } },
    });
  });

  it('names a token FCM says is gone, and only that kind of refusal', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', syntheticServiceAccount());
    firebase.sendEachForMulticast.mockResolvedValue({
      responses: [
        { success: false, error: { code: 'messaging/registration-token-not-registered' } },
        { success: false, error: { errorInfo: { code: 'messaging/invalid-registration-token' } } },
        { success: false, error: { code: 'messaging/internal-error' } },
        { success: true },
      ],
    });
    const { sendFcm } = await freshModule();

    const result = await sendFcm(['gone', 'garbage', 'busy', 'fine'], MESSAGE);

    expect(result).toEqual({ delivered: true, deadTokens: ['gone', 'garbage'] });
  });

  it('splits more than 500 tokens into FCM-sized multicasts', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', syntheticServiceAccount());
    firebase.sendEachForMulticast.mockImplementation(async (message: { tokens: string[] }) => ({
      responses: message.tokens.map(() => ({ success: true })),
    }));
    const { sendFcm } = await freshModule();

    await sendFcm(
      Array.from({ length: 501 }, (_, i) => `token-${i}`),
      MESSAGE,
    );

    const sizes = firebase.sendEachForMulticast.mock.calls.map(
      ([message]) => (message as { tokens: string[] }).tokens.length,
    );
    expect(sizes).toEqual([500, 1]);
  });

  it('survives a failed send without throwing', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', syntheticServiceAccount());
    firebase.sendEachForMulticast.mockRejectedValue(new Error('network'));
    const { sendFcm } = await freshModule();
    expect(await sendFcm(['token-a'], MESSAGE)).toEqual({ delivered: false, deadTokens: [] });
  });
});

describe('fcmData', () => {
  it('carries strings, drops absent values and FCM-reserved keys', async () => {
    const { fcmData } = await freshModule();
    expect(
      fcmData({
        notificationId: 'n1',
        conversationId: undefined,
        agentHandle: 'alia',
        count: 3,
        nested: { a: 1 },
        empty: null,
        from: 'x',
        'google.sent_time': 'x',
      }),
    ).toEqual({ notificationId: 'n1', agentHandle: 'alia', count: '3', nested: '{"a":1}' });
  });
});
