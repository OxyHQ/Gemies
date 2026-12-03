/**
 * What Oxy says about Gemies credit packs (`/billing/credit-packs/gemies`,
 * oxy docs/products/credit-packs.md). Oxy is the seller: the packs, prices and
 * both purchase switches are its billing catalogue, never this process.
 */
import { z } from 'zod';

export const CREDIT_PACK_PRODUCT_ID = 'gemies';

const positive = z.number().int().positive();
const availability = z.enum(['available', 'unavailable']);

export const creditPackPublicationSchema = z.object({
  productId: z.literal(CREDIT_PACK_PRODUCT_ID),
  purchase: availability,
  euPurchase: availability,
  currency: z.literal('EUR'),
  termsVersion: z.string().min(1).nullable(),
  packs: z.array(
    z.object({
      packId: z.string(),
      version: positive,
      credits: positive,
      amountMinorUnits: positive,
    }),
  ),
  customAmount: z
    .object({
      version: positive,
      minCredits: positive,
      maxCredits: positive,
      amountMinorUnitsPerThousandCredits: positive,
    })
    .nullable(),
});

export type CreditPackPublication = z.infer<typeof creditPackPublicationSchema>;

export const oxyCreditOrderSchema = z.object({
  state: z.enum(['pending', 'fulfilled', 'closed']),
  closedReason: z.enum(['unpaid', 'country_unavailable', 'country_manual_refund']).optional(),
  operationKey: z.string(),
  accountId: z.string(),
  productId: z.literal(CREDIT_PACK_PRODUCT_ID),
  packId: z.string(),
  packVersion: positive,
  credits: positive,
  amountMinorUnits: positive,
  currency: z.literal('EUR'),
  /** Peable's hosted checkout; its fragment is the payer's capability, so it is never logged. */
  checkoutUrl: z
    .url()
    .refine((value) => new URL(value).origin === 'https://checkout.peable.to')
    .optional(),
});

export type OxyCreditOrder = z.infer<typeof oxyCreditOrderSchema>;
