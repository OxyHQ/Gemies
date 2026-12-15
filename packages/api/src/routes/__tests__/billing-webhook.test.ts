import Stripe from 'stripe';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `POST /billing/webhook` acts only on an event Stripe signed, over these exact bytes, recently.
 *
 * Signed with the real stripe-node signer (`generateTestHeaderString`) and verified by the real
 * `constructEvent`, so a change in how the SDK reads its `tolerance` (stripe-node 23 made `0` mean
 * "no timestamp check") shows up here as an accepted replay.
 */

vi.mock('../../db/index.js', () => ({ getDb: vi.fn(() => ({})) }));

vi.mock('../../middleware/auth.js', () => ({
  authenticateToken: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
  optionalAuth: vi.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));
vi.mock('../../lib/oxy.js', () => ({ oxy: { users: { get: vi.fn() } } }));

vi.mock('../../db/billing/subscriptionRepository.js', () => ({
  findActiveSubscription: vi.fn(),
  updateSubscriptionByStripeId: vi.fn(),
  upsertSubscriptionByStripeId: vi.fn(),
}));

vi.mock('../../db/billing/userCreditsRepository.js', () => ({
  addCredits: vi.fn(),
  findUserCreditsByStripeCustomerId: vi.fn(),
  setStripeCustomerId: vi.fn(),
}));

vi.mock('../../db/billing/transactionRepository.js', () => ({
  countTransactionsForUser: vi.fn(),
  insertTransaction: vi.fn(),
  isDuplicateTransaction: vi.fn(),
  selectTransactionsForUser: vi.fn(),
}));

vi.mock('../../lib/gateway-client.js', () => ({
  getPlans: vi.fn(),
  getFeatures: vi.fn(),
  getPlanFeatures: vi.fn(),
  getAllRoutingProfiles: vi.fn(),
}));

vi.mock('../../lib/stripe-prices.js', () => ({ ensureStripePriceId: vi.fn() }));
vi.mock('../../lib/user-credits-helpers.js', () => ({ getOrCreateUserCredits: vi.fn() }));
vi.mock('../../lib/plan-access.js', () => ({
  getUserEntitlements: vi.fn(),
  invalidateEntitlementsCache: vi.fn(),
}));

vi.mock('../../lib/logger.js', () => ({
  log: {
    credits: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    general: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  },
}));

import { updateSubscriptionByStripeId } from '../../db/billing/subscriptionRepository.js';
import router, { STRIPE_WEBHOOK_TOLERANCE_SECONDS } from '../billing.js';

type Handler = (req: Record<string, unknown>, res: MockResponse) => Promise<unknown>;

interface MockResponse {
  statusCode: number;
  body: unknown;
  status: (code: number) => MockResponse;
  json: (body: unknown) => MockResponse;
  send: (body: unknown) => MockResponse;
}

function makeRes(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    body: undefined,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(body) {
      res.body = body;
      return res;
    },
    send(body) {
      res.body = body;
      return res;
    },
  };
  return res;
}

const webhook = (() => {
  const layers = (
    router as unknown as {
      stack: {
        route?: { path: string; methods: Record<string, boolean>; stack: { handle: Handler }[] };
      }[];
    }
  ).stack;
  const layer = layers.find((l) => l.route?.path === '/webhook' && l.route.methods.post);
  if (!layer?.route) throw new Error('no handler for POST /webhook');
  return layer.route.stack[layer.route.stack.length - 1].handle;
})();

// Key-shaped values are assembled at run time so no credential-looking literal is committed.
const secretKey = ['sk', 'test', 'webhookverification0000000'].join('_');
const webhookSecret = ['whsec', 'webhookverificationsecret0000'].join('_');
const signer = new Stripe(secretKey).webhooks;

const payload = Buffer.from(
  JSON.stringify({
    id: 'evt_test_webhook',
    object: 'event',
    type: 'customer.subscription.deleted',
    data: { object: { id: 'sub_test_deleted', object: 'subscription' } },
  }),
);

const now = () => Math.floor(Date.now() / 1000);

function sign(body: Buffer, timestamp = now(), secret = webhookSecret): string {
  return signer.generateTestHeaderString({ payload: body.toString('utf8'), secret, timestamp });
}

async function deliver(body: Buffer, signature: string): Promise<MockResponse> {
  const res = makeRes();
  await webhook({ body, headers: { 'stripe-signature': signature } }, res);
  return res;
}

const saved = {
  key: process.env.STRIPE_SECRET_KEY,
  secret: process.env.STRIPE_WEBHOOK_SECRET,
};

beforeAll(() => {
  process.env.STRIPE_SECRET_KEY = secretKey;
  process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
});

afterAll(() => {
  for (const [name, value] of [
    ['STRIPE_SECRET_KEY', saved.key],
    ['STRIPE_WEBHOOK_SECRET', saved.secret],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(updateSubscriptionByStripeId).mockResolvedValue(null as never);
});

describe('POST /billing/webhook signature verification', () => {
  it('checks the timestamp with an explicit, positive tolerance', () => {
    expect(STRIPE_WEBHOOK_TOLERANCE_SECONDS).toBeGreaterThan(0);
  });

  it('passes that tolerance to constructEvent', async () => {
    const spy = vi.spyOn(Stripe.webhooks, 'constructEvent');
    try {
      await deliver(payload, sign(payload));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]?.[3]).toBe(STRIPE_WEBHOOK_TOLERANCE_SECONDS);
    } finally {
      spy.mockRestore();
    }
  });

  it('acts on a freshly signed event', async () => {
    const res = await deliver(payload, sign(payload));

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ received: true });
    expect(updateSubscriptionByStripeId).toHaveBeenCalledWith({}, 'sub_test_deleted', {
      status: 'canceled',
    });
  });

  it('accepts a signature just inside the tolerance', async () => {
    const res = await deliver(
      payload,
      sign(payload, now() - STRIPE_WEBHOOK_TOLERANCE_SECONDS + 30),
    );

    expect(res.statusCode).toBe(200);
    expect(updateSubscriptionByStripeId).toHaveBeenCalledTimes(1);
  });

  it('refuses a payload changed after signing', async () => {
    const signature = sign(payload);
    const tampered = Buffer.from(payload.toString('utf8').replace('sub_test_deleted', 'sub_other'));

    const res = await deliver(tampered, signature);

    expect(res.statusCode).toBe(400);
    expect(updateSubscriptionByStripeId).not.toHaveBeenCalled();
  });

  it('refuses a signature made with another secret', async () => {
    const res = await deliver(
      payload,
      sign(payload, now(), ['whsec', 'someoneelsessecret00000000000'].join('_')),
    );

    expect(res.statusCode).toBe(400);
    expect(updateSubscriptionByStripeId).not.toHaveBeenCalled();
  });

  it('refuses a correctly signed event older than the tolerance (a replay)', async () => {
    const res = await deliver(
      payload,
      sign(payload, now() - STRIPE_WEBHOOK_TOLERANCE_SECONDS - 60),
    );

    expect(res.statusCode).toBe(400);
    expect(updateSubscriptionByStripeId).not.toHaveBeenCalled();
  });
});
