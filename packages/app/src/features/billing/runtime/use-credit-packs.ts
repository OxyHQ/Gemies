import { useMutation, useQuery } from '@tanstack/react-query';
import { useOxy } from '@oxy.so/services/ui/client';
import { Platform } from 'react-native';
import apiClient from '@/shared/api/client';
import { queryKeys } from '@/shared/api/query-keys';
import {
  CREDIT_CONSENT_VERSION,
  type CreditPack,
  type CreditPackCatalogue,
  type CreditPackOrder,
} from '../model/credit-packs';

/**
 * Credits are bought on the web only. The store builds sell nothing: an app from
 * App Store or Google Play may not take payment for digital goods outside the
 * store's own billing, which Gemies does not use.
 */
export const creditsSoldHere = (): boolean => Platform.OS === 'web';

/**
 * The packs on sale and the person's latest orders. Read on mount (which also
 * settles an order they have just paid for); the balance itself follows the
 * account's realtime `credits` event.
 */
export function useCreditPacks() {
  const { user, activeSessionId, isAuthenticated, canUsePrivateApi } = useOxy();
  return useQuery({
    queryKey: [...queryKeys.billing.creditPacks, user?.id, activeSessionId],
    enabled: canUsePrivateApi && !!user?.id && !!activeSessionId,
    staleTime: 0,
    queryFn: async () => {
      const { data } = await apiClient.get<{
        subjectAccountId: string | null;
        catalogue: CreditPackCatalogue;
        orders: CreditPackOrder[];
      }>('/billing/credit-packs');
      if (data.subjectAccountId !== user?.id) throw new Error('Credit account changed');
      return data;
    },
  });
}

/** Start the purchase and hand the browser to the hosted checkout. */
export function useBuyCredits() {
  return useMutation({
    mutationFn: async (input: {
      requestId: string;
      pack: CreditPack;
      country: string;
      consented: boolean;
    }) => {
      if (!creditsSoldHere()) throw new Error('Credits are not sold in this app');
      const { data } = await apiClient.post<{ order: CreditPackOrder; checkoutUrl?: string }>(
        '/billing/credit-packs/checkout',
        {
          requestId: input.requestId,
          packId: input.pack.id,
          packVersion: input.pack.version,
          credits: input.pack.credits,
          amountMinorUnits: input.pack.amountMinorUnits,
          country: input.country,
          consent: { accepted: input.consented, textVersion: CREDIT_CONSENT_VERSION },
        },
      );
      // The same tab: a window opened after a request is a blocked pop-up.
      if (data.checkoutUrl) window.location.assign(data.checkoutUrl);
      return data;
    },
  });
}
