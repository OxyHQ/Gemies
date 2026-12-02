import { OxyApiError } from '@oxy.so/core';
import type { OxyUserSource } from '@oxy.so/core/server';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { oxy } from './oxy';
import {
  ProductCreditAuthorityUnavailableError,
  sharedOneCreditsEnabled,
} from './product-credit-contract';

const allowance = z.object({
  source: z.literal('oxy_one'),
  planId: z.enum(['go', 'pro', 'max', 'ultra']),
  offerId: z.string(),
  offerVersion: z.number().int().positive(),
  periodStart: z.iso.datetime(),
  periodEnd: z.iso.datetime(),
  included: z.number().int().positive(),
  consumed: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
  creditPackDiscount: z.number().int().min(0).max(100),
});

const balance = z.object({
  subjectAccountId: z.string(),
  productAllowance: allowance.nullable(),
  topUpCredits: z.number().int().nonnegative(),
});

async function asCreditAccount<T>(
  userId: string,
  use: (service: ReturnType<typeof oxy.actingFor>) => Promise<T>,
  onRefused?: () => T,
) {
  try {
    const service = oxy.actingFor({ accountId: userId });
    try {
      return await use(service);
    } finally {
      service.dispose();
    }
  } catch (error) {
    if (onRefused && error instanceof OxyApiError && error.status === 403) return onRefused();
    throw new ProductCreditAuthorityUnavailableError(error);
  }
}

export async function readSharedOneCredits(userId: string) {
  if (!sharedOneCreditsEnabled()) return null;
  return asCreditAccount(
    userId,
    async (service) => {
      const data = balance.parse(
        await service.request('GET', '/credits/product-allowance', undefined, {
          cache: false,
          retry: false,
        }),
      );
      if (data.subjectAccountId !== userId) throw new Error('Oxy credit account changed');
      return data;
    },
    () => null,
  );
}

export async function reserveSharedOneCredits(
  userId: string,
  operationId: string,
  credits: number,
) {
  return asCreditAccount(
    userId,
    async (service) => {
      const result = await service.request(
        'POST',
        '/credits/product-operations',
        {
          action: 'reserve',
          operationId,
          credits,
        },
        { cache: false, retry: true },
      );
      return z.object({ status: z.enum(['reserved', 'unavailable', 'insufficient']) }).parse(result)
        .status;
    },
    () => 'unavailable' as const,
  );
}

export async function settleSharedOneCredits(userId: string, operationId: string, credits: number) {
  return asCreditAccount(userId, async (service) => {
    const result = await service.request(
      'POST',
      '/credits/product-operations',
      {
        action: 'settle',
        operationId,
        credits,
      },
      { cache: false, retry: true },
    );
    return z.object({ charged: z.number().int().nonnegative().max(credits) }).parse(result).charged;
  });
}

const oneCreditPack = z.object({
  id: z.string(),
  name: z.string(),
  credits: z.number().int().positive(),
  price: z.number().int().positive(),
  currency: z.string(),
});

export async function readSharedOneCreditPacks(source: OxyUserSource, userId: string) {
  if (!sharedOneCreditsEnabled()) return null;
  try {
    const data = await oxy.withUser(source, (user) =>
      user.request('GET', '/billing/product-credit-packages', undefined, {
        cache: false,
        retry: false,
      }),
    );
    const answer = z
      .object({ subjectAccountId: z.string(), packages: z.array(oneCreditPack).nullable() })
      .parse(data);
    if (answer.subjectAccountId !== userId) throw new Error('Oxy credit account changed');
    return answer.packages;
  } catch (error) {
    throw new ProductCreditAuthorityUnavailableError(error);
  }
}

export async function startSharedOnePackCheckout(source: OxyUserSource, packageId: string) {
  const data = await oxy.withUser(source, (user) =>
    user.request(
      'POST',
      '/billing/checkout/credits',
      {
        packageId,
        successUrl: 'https://alia.onl/settings/usage?success=true',
        cancelUrl: 'https://alia.onl/settings/usage',
        requireProductAllowance: true,
      },
      { cache: false, retry: false, headers: { 'Idempotency-Key': randomUUID() } },
    ),
  );
  return z.object({ sessionId: z.string(), url: z.url() }).parse(data);
}
