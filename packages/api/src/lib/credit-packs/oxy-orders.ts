/** The three Oxy calls a credit-pack purchase makes. */
import { OxyApiError } from '@oxy.so/core';
import { oxy } from '../oxy.js';
import {
  CREDIT_PACK_PRODUCT_ID,
  type CreditPackPublication,
  type OxyCreditOrder,
  creditPackPublicationSchema,
  oxyCreditOrderSchema,
} from './contract.js';

const BASE = `/billing/credit-packs/${CREDIT_PACK_PRODUCT_ID}`;
const ONCE = { cache: false, retry: false } as const;

export async function readCreditPackPublication(): Promise<CreditPackPublication> {
  return creditPackPublicationSchema.parse(await oxy.request('GET', BASE, undefined, ONCE));
}

/** A call made for the buyer on this service's declared authority (oxy ADR 0066). */
async function asBuyer(
  userId: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
): Promise<OxyCreditOrder> {
  const service = oxy.actingFor({ accountId: userId });
  try {
    return oxyCreditOrderSchema.parse(await service.request(method, path, body, ONCE));
  } finally {
    service.dispose();
  }
}

export interface OxyCheckoutInput {
  operationKey: string;
  packId: string;
  packVersion: number;
  credits: number;
  amountMinorUnits: number;
  country: string;
  termsVersion: string;
}

export function startOxyCreditOrder(userId: string, input: OxyCheckoutInput) {
  return asBuyer(userId, 'POST', `${BASE}/checkout`, {
    packId: input.packId,
    packVersion: input.packVersion,
    credits: input.credits,
    idempotencyKey: input.operationKey,
    country: input.country,
    review: {
      immediateStart: true,
      termsVersion: input.termsVersion,
      amountMinorUnits: input.amountMinorUnits,
      currency: 'EUR',
    },
  });
}

export function readOxyCreditOrder(userId: string, operationKey: string) {
  return asBuyer(userId, 'GET', `${BASE}/checkout/${encodeURIComponent(operationKey)}`);
}

/** Oxy's refusal code and status, or `undefined` when the failure is not an answer. */
export function oxyRefusal(error: unknown): { status: number; code: string } | undefined {
  if (!(error instanceof OxyApiError)) return undefined;
  const data = error.response?.data as { error?: unknown } | undefined;
  return {
    status: error.status,
    code: typeof data?.error === 'string' ? data.error : error.code,
  };
}
