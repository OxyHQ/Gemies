import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { Kaana } from '@kaana.ai/sdk';
import { GEMIES_APPLICATION_ID } from '@gemies/server';
import { connectPostgres, closePostgres, getDb } from '../../db';
import { creditOperations, creditReconciliations } from '../../db/schema/credit-operations';
import { userCredits } from '../../db/schema/billing';
import { getOrCreateUserCredits, findUserCredits } from '../../db/billing/userCreditsRepository';
import { createCreditPriceBook } from '../credit-price-snapshot';
import * as inferenceAuthority from '../kaana/transport';
import { reserveCredits, refundReservation, type CreditReservation } from '../credits-manager';
import {
  recordChatInferenceAttempt,
  reconcileChatCreditOperation,
  requestCreditReconciliation,
  runCreditReconciliation,
} from '../credit-reconciliation';
import { queueCreditSettlement } from '../effects/turn-finish';

let server: Server;
let client: Kaana;
const records = new Map<string, object>();
let reads = 0;
beforeAll(async () => {
  if (!connectPostgres(process.env.DATABASE_URL)) throw new Error('Missing fixture DB');
  server = createServer((req, res) => {
    reads++;
    expect(req.method).toBe('GET');
    const url = new URL(req.url!, 'http://fixture');
    expect(url.pathname).toBe('/v1/generations');
    const key = url.searchParams.get('idempotency_key');
    const record = typeof key === 'string' ? records.get(key) : undefined;
    res.writeHead(record ? 200 : 404, {
      'Content-Type': 'application/json',
      'Kaana-Request-Id': 'readback',
    });
    res.end(
      JSON.stringify(
        record
          ? record
          : {
              schemaVersion: 1,
              code: 'model_not_found',
              message: 'Pending',
              requestId: 'readback',
              retryable: false,
            },
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  client = new Kaana({
    baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    credential: 'synthetic-workload',
    maxRetries: 0,
  });
  vi.spyOn(inferenceAuthority, 'getHostedKaanaClient').mockReturnValue(client);
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await closePostgres();
});

type TrackedReservation = CreditReservation & { operationId: string };

async function admission(): Promise<TrackedReservation> {
  const userId = `cancel-${randomUUID()}`;
  await getOrCreateUserCredits(getDb(), userId);
  await getDb()
    .update(userCredits)
    .set({ creditsFree: 100, creditsPaid: 0 })
    .where(eq(userCredits.id, userId));
  const reservation = await reserveCredits(userId, 1, {
    priceBook: createCreditPriceBook([
      {
        id: 'fixture/model',
        pricing: { inputPerMTok: '3', outputPerMTok: '15', priceVersionId: 'captured-1' },
      },
    ]),
    requestedModel: 'auto',
    aliaRequestId: randomUUID(),
  });
  if (!reservation?.operationId) throw new Error('Missing operation');
  return { ...reservation, operationId: reservation.operationId };
}
async function operation(reservation: TrackedReservation) {
  const [row] = await getDb()
    .select()
    .from(creditOperations)
    .where(eq(creditOperations.id, reservation.operationId));
  return row;
}
function receipt(reservation: CreditReservation, id: string, input: number, output: number) {
  return {
    schemaVersion: 1,
    kind: 'metered_usage',
    requestId: id,
    applicationId: GEMIES_APPLICATION_ID,
    credentialId: 'synthetic-workload',
    delegatedUserId: reservation.userId,
    environment: 'development',
    meteredUsageId: id,
    tariff: { status: 'unpriced', priceVersionId: null },
    customerCharge: { status: 'not_charged' },
    outcome: 'cancelled',
    usageSource: 'provider_reported',
    units: [
      { unit: 'input_tokens', quantity: input },
      { unit: 'output_tokens', quantity: output },
      { unit: 'cached_input_tokens', quantity: 0 },
      { unit: 'reasoning_tokens', quantity: 0 },
      { unit: 'requests', quantity: 1 },
    ],
    model: 'fixture/model@immutable',
    settledAt: new Date().toISOString(),
  };
}

describe('interrupted credit reconciliation', () => {
  it('keeps a pre-metadata interruption unresolved until a late real receipt arrives, then settles once after restart', async () => {
    const held = await admission();
    const key = randomUUID();
    await recordChatInferenceAttempt(held, key, 'prepared', 100);
    await requestCreditReconciliation(held);
    await expect(
      reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000)),
    ).rejects.toMatchObject({ status: 404 });
    expect((await operation(held)).status).toBe('admitted');
    expect((await findUserCredits(getDb(), held.userId))?.creditsFree).toBe(99);
    records.set(key, receipt(held, randomUUID(), 5000, 200));
    // No in-memory reservation/controller survives this reconstruction.
    const restarted = new Kaana({
      baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
      credential: 'synthetic-workload',
      maxRetries: 0,
    });
    await Promise.all([
      reconcileChatCreditOperation(held.operationId, restarted, AbortSignal.timeout(2000)),
      reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000)),
    ]);
    const row = await operation(held);
    expect(row.status).toBe('settled');
    const [schedule] = await getDb()
      .select()
      .from(creditReconciliations)
      .where(eq(creditReconciliations.operationId, row.id));
    expect(schedule.nextAttemptAt).toBeNull();
    expect(row.promptTokens).toBe(5000);
    expect(row.completionTokens).toBe(200);
    expect((await findUserCredits(getDb(), held.userId))?.creditsFree).toBe(
      100 - row.creditsCharged!,
    );
    const before = await findUserCredits(getDb(), held.userId);
    await reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000));
    expect(await findUserCredits(getDb(), held.userId)).toEqual(before);
  });
  it('requires every dispatched step receipt before summing multiple attempts and never charges another account', async () => {
    const held = await admission();
    const first = randomUUID(),
      second = randomUUID();
    await recordChatInferenceAttempt(held, first, 'prepared', 100);
    await recordChatInferenceAttempt(held, second, 'prepared', 100);
    records.set(first, receipt(held, randomUUID(), 1000, 20));
    await expect(
      reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000)),
    ).rejects.toMatchObject({ status: 404 });
    records.set(second, {
      ...receipt(held, randomUUID(), 2000, 40),
      delegatedUserId: 'other-account',
    });
    await expect(
      reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000)),
    ).rejects.toThrow('does not match');
    expect((await operation(held)).status).toBe('admitted');
    records.set(second, receipt(held, randomUUID(), 2000, 40));
    await reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000));
    expect(await operation(held)).toMatchObject({
      status: 'settled',
      promptTokens: 3000,
      completionTokens: 60,
      totalTokens: 3060,
      systemPromptTokens: 100,
    });
  });
  it('rejects the future Gemies binding while the workload is bound to Alia and preserves staging scope', async () => {
    const held = await admission(),
      key = randomUUID();
    await recordChatInferenceAttempt(held, key, 'prepared', 0);
    records.set(key, {
      ...receipt(held, randomUUID(), 100, 10),
      applicationId: 'synthetic-future-gemies-application',
    });
    await expect(
      reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000)),
    ).rejects.toThrow('does not match');
    expect((await operation(held)).status).toBe('admitted');
    vi.stubEnv('NODE_ENV', 'staging');
    try {
      records.set(key, { ...receipt(held, randomUUID(), 100, 10), environment: 'development' });
      await expect(
        reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000)),
      ).rejects.toThrow('does not match');
      records.set(key, { ...receipt(held, randomUUID(), 100, 10), environment: 'staging' });
      await reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000));
      expect((await operation(held)).status).toBe('settled');
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it('only refunds known pre-dispatch cancellation or an authoritative explicit zero, not missing units', async () => {
    const held = await admission();
    const key = randomUUID();
    await recordChatInferenceAttempt(held, key, 'prepared', 0);
    await recordChatInferenceAttempt(held, key, 'not_sent', 0);
    await reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000));
    expect((await operation(held)).status).toBe('refunded');
    const zero = await admission(),
      zeroKey = randomUUID();
    await recordChatInferenceAttempt(zero, zeroKey, 'prepared', 0);
    records.set(zeroKey, {
      ...receipt(zero, randomUUID(), 0, 0),
      units: [],
      usageSource: 'estimated',
    });
    await expect(
      reconcileChatCreditOperation(zero.operationId, client, AbortSignal.timeout(2000)),
    ).rejects.toThrow('unresolved');
    records.set(zeroKey, { ...receipt(zero, randomUUID(), 0, 0), units: [] });
    await reconcileChatCreditOperation(zero.operationId, client, AbortSignal.timeout(2000));
    expect((await operation(zero)).status).toBe('refunded');
  });
  it('bounds retries without refunding uncertainty and retires terminal scheduling after a worker restart', async () => {
    const held = await admission(),
      key = randomUUID();
    await recordChatInferenceAttempt(held, key, 'prepared', 0);
    await getDb()
      .update(creditReconciliations)
      .set({ attempts: 31, nextAttemptAt: new Date(0) })
      .where(eq(creditReconciliations.operationId, held.operationId));
    await runCreditReconciliation();
    const [review] = await getDb()
      .select()
      .from(creditReconciliations)
      .where(eq(creditReconciliations.operationId, held.operationId));
    expect(review).toMatchObject({ attempts: 32, nextAttemptAt: null });
    expect((await operation(held)).status).toBe('admitted');
    const readCount = reads;
    await runCreditReconciliation();
    expect(reads).toBe(readCount);

    const terminal = await admission();
    await recordChatInferenceAttempt(terminal, randomUUID(), 'prepared', 0);
    // Simulate a crash after the original ledger committed but before queue cleanup.
    await refundReservation(terminal);
    const financialBefore = await operation(terminal);
    await runCreditReconciliation();
    const [retired] = await getDb()
      .select()
      .from(creditReconciliations)
      .where(eq(creditReconciliations.operationId, terminal.operationId));
    expect(retired.nextAttemptAt).toBeNull();
    expect(await operation(terminal)).toEqual(financialBefore);
    expect(reads).toBe(readCount);
  });
  it('does not refund measured cache/reasoning-only consumption or silently ignore non-token usage', async () => {
    const held = await admission(),
      key = randomUUID();
    await recordChatInferenceAttempt(held, key, 'prepared', 0);
    const measured = receipt(held, randomUUID(), 0, 0);
    measured.units = [
      { unit: 'input_tokens', quantity: 0 },
      { unit: 'output_tokens', quantity: 0 },
      { unit: 'cached_input_tokens', quantity: 3000 },
      { unit: 'cache_write_input_tokens', quantity: 125 },
      { unit: 'reasoning_tokens', quantity: 60 },
      { unit: 'requests', quantity: 1 },
    ];
    records.set(key, measured);
    await reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000));
    expect(await operation(held)).toMatchObject({
      status: 'settled',
      promptTokens: 3125,
      completionTokens: 60,
      reasoningTokens: 60,
      totalTokens: 3185,
    });
    const settled = await operation(held);
    await reconcileChatCreditOperation(held.operationId, client, AbortSignal.timeout(2000));
    expect(await operation(held)).toEqual(settled);
    const unknown = await admission(),
      unknownKey = randomUUID();
    await recordChatInferenceAttempt(unknown, unknownKey, 'prepared', 0);
    const other = receipt(unknown, randomUUID(), 0, 0);
    records.set(unknownKey, { ...other, units: [...other.units, { unit: 'images', quantity: 1 }] });
    await expect(
      reconcileChatCreditOperation(unknown.operationId, client, AbortSignal.timeout(2000)),
    ).rejects.toThrow('unresolved');
    expect((await operation(unknown)).status).toBe('admitted');
  });
});

describe('a chat hold whose request never settled it', () => {
  async function chatAdmission(recoverAfterMs: number): Promise<TrackedReservation> {
    const userId = `crash-${randomUUID()}`;
    await getOrCreateUserCredits(getDb(), userId);
    await getDb()
      .update(userCredits)
      .set({ creditsFree: 100, creditsPaid: 0 })
      .where(eq(userCredits.id, userId));
    const reservation = await reserveCredits(userId, 1, {
      priceBook: createCreditPriceBook([]),
      requestedModel: 'auto',
      aliaRequestId: randomUUID(),
      recoverAfterMs,
    });
    if (!reservation?.operationId) throw new Error('Missing operation');
    return { ...reservation, operationId: reservation.operationId };
  }
  const schedule = async (held: TrackedReservation) =>
    (
      await getDb()
        .select()
        .from(creditReconciliations)
        .where(eq(creditReconciliations.operationId, held.operationId))
    )[0];

  it('is scheduled with the hold itself, so a crash before dispatch refunds it once', async () => {
    const held = await chatAdmission(15 * 60_000);
    const scheduled = await schedule(held);
    expect(scheduled?.nextAttemptAt?.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    // Not due yet: the live request still owns it.
    await runCreditReconciliation();
    expect((await operation(held)).status).toBe('admitted');

    await requestCreditReconciliation(held);
    await runCreditReconciliation();
    await runCreditReconciliation();
    expect((await operation(held)).status).toBe('refunded');
    expect((await findUserCredits(getDb(), held.userId))?.creditsFree).toBe(100);
    expect((await schedule(held))?.nextAttemptAt).toBeNull();
  });

  it('records the prompt cost a dispatch brings to the already scheduled recovery', async () => {
    const held = await chatAdmission(15 * 60_000);
    await recordChatInferenceAttempt(held, randomUUID(), 'prepared', 120);
    const scheduled = await schedule(held);
    expect(scheduled?.systemPromptTokens).toBe(120);
    expect(scheduled?.nextAttemptAt?.getTime()).toBeLessThan(Date.now() + 3 * 60_000);
  });

  it('hands the settlement to the effect outbox, which the recovery then leaves alone', async () => {
    const held = await chatAdmission(15 * 60_000);
    await queueCreditSettlement(
      held,
      { promptTokens: 10, completionTokens: 10, totalTokens: 20 },
      'fixture/model',
    );
    expect((await schedule(held))?.nextAttemptAt).toBeNull();
    expect((await operation(held)).status).toBe('admitted');
  });
});
