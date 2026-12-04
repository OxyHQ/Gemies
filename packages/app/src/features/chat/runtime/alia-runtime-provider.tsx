import { GemieRuntimeProvider } from '@gemies/sdk/runtime';
import { fetch as expoFetch } from 'expo/fetch';
import type { ReactNode } from 'react';
import config from '@/shared/platform/config';
import { offlineConversations } from './offline-conversations';
import { useAliaHost } from './use-alia-host';
import { useAliaSpeech } from './use-alia-speech';

/** Route changes update the SDK's navigation callbacks without rebuilding the application's shell. */
export function AliaRuntimeProvider({ children }: { children: ReactNode }) {
  const host = useAliaHost();
  const speech = useAliaSpeech();
  return (
    <GemieRuntimeProvider
      apiUrl={config.apiUrl}
      offline={offlineConversations}
      streamFetch={expoFetch as unknown as typeof fetch}
      speech={speech}
      host={host}
    >
      {children}
    </GemieRuntimeProvider>
  );
}
