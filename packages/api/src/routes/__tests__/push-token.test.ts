import express, { type NextFunction, type Request, type Response } from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/*
 * `POST /notifications/push-token` over HTTP: the Expo app's Expo tokens and the Bloom app's FCM
 * tokens are both stored, each with the service that delivers to it. The repository is a fixture;
 * the SQL is covered by `notificationRepository.pgdb.test.ts`.
 */
const fixture = vi.hoisted(() => ({ upserts: vi.fn() }));

vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: (req: Request, res: Response, next: NextFunction) => {
    if (req.get('authorization') !== 'Bearer a') {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    Object.assign(req, { user: { id: 'account-a' } });
    next();
  },
}));
vi.mock('../../db/index.js', () => ({ getDb: () => ({}) }));
vi.mock('../../db/notifications/notificationRepository.js', () => ({
  upsertPushToken: async (_db: unknown, ...args: unknown[]) => {
    fixture.upserts(args);
    return { id: 'row-1' };
  },
}));
vi.mock('../../lib/notification-service.js', () => ({}));
vi.mock('../../db/agents/agentRepository.js', () => ({}));
vi.mock('../../db/proactive/emailOutreachRepository.js', () => ({ EMAIL_ALERTS_DEFAULT: true }));
vi.mock('../../lib/agent-identity.js', () => ({}));
vi.mock('../../lib/logger.js', () => ({ log: { general: { error: vi.fn(), info: vi.fn() } } }));
vi.mock('../../lib/web-push.js', () => ({ VAPID_PUBLIC_KEY: null }));

const { default: router } = await import('../notifications.js');
let server: Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/notifications', router);
  server = await new Promise<Server>((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('missing test port');
  url = `http://127.0.0.1:${address.port}/notifications/push-token`;
});
afterAll(
  async () =>
    new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
);
beforeEach(() => fixture.upserts.mockClear());

async function register(body: unknown, authorization = 'Bearer a') {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization },
    body: JSON.stringify(body),
  });
}

const EXPO_TOKEN = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]';
const FCM_TOKEN = 'dGVzdA:APA91bH_synthetic-registration-token_0123456789';

describe('POST /notifications/push-token', () => {
  it('stores an Expo token as one when no service is named (the Expo app)', async () => {
    const response = await register({ token: EXPO_TOKEN, platform: 'android' });
    expect(response.status).toBe(200);
    expect(fixture.upserts).toHaveBeenCalledWith([
      'account-a',
      EXPO_TOKEN,
      undefined,
      'android',
      'expo',
    ]);
  });

  it('stores an FCM registration token with its service (the Bloom app on Android)', async () => {
    const response = await register({
      token: FCM_TOKEN,
      service: 'fcm',
      platform: 'android',
      deviceId: 'device-1',
    });
    expect(response.status).toBe(200);
    expect(fixture.upserts).toHaveBeenCalledWith([
      'account-a',
      FCM_TOKEN,
      'device-1',
      'android',
      'fcm',
    ]);
  });

  it('still refuses a non-Expo token sent as an Expo one', async () => {
    expect((await register({ token: FCM_TOKEN })).status).toBe(400);
    expect(fixture.upserts).not.toHaveBeenCalled();
  });

  it('refuses an unknown service, a malformed FCM token and a non-string device', async () => {
    expect((await register({ token: FCM_TOKEN, service: 'apns' })).status).toBe(400);
    expect(
      (await register({ token: 'has spaces in it, not a token', service: 'fcm' })).status,
    ).toBe(400);
    expect((await register({ token: 'short', service: 'fcm' })).status).toBe(400);
    expect((await register({ token: FCM_TOKEN, service: 'fcm', deviceId: 7 })).status).toBe(400);
    expect(fixture.upserts).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated request before storage', async () => {
    expect((await register({ token: FCM_TOKEN, service: 'fcm' }, 'Bearer z')).status).toBe(401);
    expect(fixture.upserts).not.toHaveBeenCalled();
  });
});
