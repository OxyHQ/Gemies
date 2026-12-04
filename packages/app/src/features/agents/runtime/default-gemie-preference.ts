import { ACCOUNT, answerSource, gemieRead } from '@gemies/sdk/runtime';
import type { Agent } from '@/shared/contracts/agents';
import { PERSISTED_DATA_VERSION } from '@/shared/api/persisted-data-version';
import type { AppDataApi } from '@oxy.so/core';
import { isCurrentAccountEpoch } from '@/shared/state/account-epoch';
import { withStore, type Store } from '@oxy.so/bloom-data';

type Preferences = Pick<AppDataApi, 'get' | 'set'>;
const namespace = 'gemies';
const key = 'default-gemie';

export const defaultGemiePreference = answerSource('gemies.default-gemie', {
  ...gemieRead,
  persist: { version: PERSISTED_DATA_VERSION },
  stale: 60_000,
  key: (_api: Preferences) => ACCOUNT,
  load: async (_request, api): Promise<Agent['_id'] | null> => {
    const id = await api.get<unknown>(namespace, key);
    return typeof id === 'string' && id.length > 0 ? id : null;
  },
});

export async function saveDefaultGemie(store: Store, api: Preferences, id: string, epoch: number) {
  if (!isCurrentAccountEpoch(epoch)) return;
  await api.set(namespace, key, id);
  if (!isCurrentAccountEpoch(epoch)) return;
  // This is the store captured for the operation's account. Supersede a slower pre-write read.
  withStore(store, () => {
    defaultGemiePreference.entity.put({ id: ACCOUNT, value: id });
    defaultGemiePreference.invalidate(api);
  });
}
