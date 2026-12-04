import { Store, withStore } from '@oxy.so/bloom-data';
import type { AppDataApi } from '@oxy.so/core';
import { expect, it, vi } from 'vitest';
import { currentAccountEpoch, advanceAccountEpoch } from '@/shared/state/account-epoch';
import { defaultGemiePreference, saveDefaultGemie } from '../default-gemie-preference';

vi.mock('@gemies/sdk/runtime', () => import('@/shared/testing/sdk-runtime-data'));

function account(initial: unknown) {
  let value = initial;
  const api = {
    get: vi.fn(async () => value),
    set: vi.fn(async (_ns: string, _key: string, next: unknown) => {
      value = next;
      return value;
    }),
  };
  return { api: api as unknown as Pick<AppDataApi, 'get' | 'set'>, calls: api };
}
const read = (store: Store) =>
  withStore(store, () => defaultGemiePreference.entity.get('account')?.value);

it('reads and saves in Oxy appData and restores the same choice to a second device', async () => {
  const a = account(null);
  const store = new Store();
  await withStore(store, () => defaultGemiePreference.fetch(a.api));
  expect(read(store)).toBeNull();
  await saveDefaultGemie(store, a.api, 'mira', currentAccountEpoch());
  expect(a.calls.set).toHaveBeenCalledWith('gemies', 'default-gemie', 'mira');
  expect(read(store)).toBe('mira');
  const second = new Store();
  await withStore(second, () => defaultGemiePreference.fetch(a.api));
  expect(a.calls.get).toHaveBeenCalledWith('gemies', 'default-gemie');
  expect(read(second)).toBe('mira');
  const b = account({ unexpected: true });
  const other = new Store();
  await withStore(other, () => defaultGemiePreference.fetch(b.api));
  expect(read(other)).toBeNull();
  expect(read(second)).toBe('mira');
});
it('ignores a queued save after switching account and a late save cannot write into a new store', async () => {
  const a = account(null);
  const store = new Store();
  const epoch = currentAccountEpoch();
  let release!: () => void;
  a.calls.set.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve('mira');
      }),
  );
  const saving = saveDefaultGemie(store, a.api, 'mira', epoch);
  advanceAccountEpoch();
  release();
  await saving;
  expect(read(store)).toBeUndefined();
  await saveDefaultGemie(new Store(), a.api, 'pepe', epoch);
  expect(a.calls.set).toHaveBeenCalledTimes(1);
});

it('preserves the saved choice locally and on the account when a new selection fails', async () => {
  const a = account('mira');
  const store = new Store();
  await withStore(store, () => defaultGemiePreference.fetch(a.api));
  a.calls.set.mockRejectedValueOnce(new Error('offline'));
  await expect(saveDefaultGemie(store, a.api, 'pepe', currentAccountEpoch())).rejects.toThrow(
    'offline',
  );
  expect(read(store)).toBe('mira');
  const another = new Store();
  await withStore(another, () => defaultGemiePreference.fetch(a.api));
  expect(read(another)).toBe('mira');
});
