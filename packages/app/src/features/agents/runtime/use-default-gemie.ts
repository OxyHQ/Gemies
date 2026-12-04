import { useAnswer } from '@gemies/sdk/runtime';
import { useMutation } from '@tanstack/react-query';
import { useCallback } from 'react';
import { currentAccountEpoch, isCurrentAccountEpoch } from '@/shared/state/account-epoch';
import { skip, useStore } from '@oxy.so/bloom-data';
import { useOxy } from '@oxy.so/services/ui/client';
import { defaultGemiePreference, saveDefaultGemie } from './default-gemie-preference';

export function useDefaultGemiePreference(enabled = true) {
  const { user, canUsePrivateApi, oxyServices } = useOxy();
  return useAnswer(
    defaultGemiePreference,
    ...(enabled && user?.id && canUsePrivateApi ? [oxyServices.appData] : [skip]),
  );
}

export function useSetDefaultGemie(onError: () => void) {
  const { user, canUsePrivateApi, oxyServices } = useOxy();
  const store = useStore();
  const { mutate } = useMutation({
    scope: { id: `gemies.default-gemie:${user?.id ?? ''}` },
    mutationFn: ({ id, epoch }: { id: string; epoch: number }) =>
      saveDefaultGemie(store, oxyServices.appData, id, epoch),
    onError: (_error, { epoch }) => {
      if (isCurrentAccountEpoch(epoch)) onError();
    },
  });
  return useCallback(
    (id: string) => {
      if (user?.id && canUsePrivateApi) mutate({ id, epoch: currentAccountEpoch() });
    },
    [mutate, user?.id, canUsePrivateApi],
  );
}
