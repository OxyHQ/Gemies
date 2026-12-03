import { beforeEach, describe, expect, it, vi } from 'vitest';

const wire = vi.hoisted(() => ({
  values: new Map<string, string>(),
  get: vi.fn<(key: string) => Promise<string | null>>(),
  set: vi.fn<(key: string, value: string) => Promise<void>>(),
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: wire.get,
    setItem: wire.set,
    removeItem: vi.fn(),
  },
}));

import { MAX_PINNED_GEMIES, usePinnedGemiesStore } from '../pinned-gemies-store';

const pins = usePinnedGemiesStore.getState;
const keyFor = (accountId: string) => `alia-pinned-gemies:${accountId}`;

beforeEach(async () => {
  await pins().loadPinnedGemies(null);
  wire.values.clear();
  wire.get.mockReset().mockImplementation(async (key) => wire.values.get(key) ?? null);
  wire.set.mockReset().mockImplementation(async (key, value) => {
    wire.values.set(key, value);
  });
});

describe('pinned Gemies', () => {
  it('restores the first six distinct valid shortcuts and skips redundant writes', async () => {
    wire.values.set(keyFor('a'), '["p1","",null,"p2","p1",42,"p3","p4","p5","p6","p7"]');
    await pins().loadPinnedGemies('a');
    expect(pins().pinnedIds).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
    expect(await pins().setGemiePinned('p1', true)).toBe('saved');
    expect(await pins().setGemiePinned('absent', false)).toBe('saved');
    expect(wire.set).not.toHaveBeenCalled();
  });

  it('keeps ordered, unique pins in one account after a reload and isolates other accounts', async () => {
    await pins().loadPinnedGemies('a');
    await pins().setGemiePinned('gemie-a', true);
    await pins().setGemiePinned('gemie-b', true);
    await pins().setGemiePinned('gemie-a', true);
    expect(wire.values.get(keyFor('a'))).toBe('["gemie-a","gemie-b"]');

    await pins().loadPinnedGemies('b');
    expect(pins().pinnedIds).toEqual([]);
    await pins().setGemiePinned('gemie-c', true);
    await pins().loadPinnedGemies(null);
    expect(await pins().setGemiePinned('gemie-d', true)).toBe('unavailable');
    expect(pins().pinnedIds).toEqual([]);

    await pins().loadPinnedGemies('a');
    expect(pins().pinnedIds).toEqual(['gemie-a', 'gemie-b']);
    expect(wire.values.get(keyFor('b'))).toBe('["gemie-c"]');
  });

  it('serializes two sidebars at the sixth slot and frees it when a Gemie is unpinned', async () => {
    await pins().loadPinnedGemies('a');
    const ids = Array.from({ length: MAX_PINNED_GEMIES + 1 }, (_, index) => `gemie-${index}`);
    const saved = await Promise.all(ids.map((id) => pins().setGemiePinned(id, true)));
    expect(saved).toEqual([...ids.slice(0, -1).map(() => 'saved'), 'full']);
    expect(pins().pinnedIds).toEqual(ids.slice(0, -1));
    await pins().setGemiePinned('gemie-0', false);
    expect(await pins().setGemiePinned(`gemie-${MAX_PINNED_GEMIES}`, true)).toBe('saved');
    expect(pins().pinnedIds).toEqual(ids.slice(1));
  });

  it('drops a late read from the account that was replaced', async () => {
    let finishRead!: (value: string) => void;
    wire.get.mockImplementation(async (key) =>
      key === keyFor('a')
        ? new Promise((resolve) => {
            finishRead = resolve;
          })
        : '["gemie-b"]',
    );
    const pending = pins().loadPinnedGemies('a');
    await vi.waitFor(() => expect(wire.get).toHaveBeenCalledWith(keyFor('a')));
    await pins().loadPinnedGemies('b');
    finishRead('["gemie-a"]');
    await pending;
    expect(pins()).toMatchObject({ accountId: 'b', pinnedIds: ['gemie-b'] });
  });

  it('finishes a disk write under its original account without publishing it to a new account', async () => {
    await pins().loadPinnedGemies('a');
    let finishWrite!: () => void;
    wire.set.mockImplementationOnce(
      (key, value) =>
        new Promise((resolve) => {
          finishWrite = () => {
            wire.values.set(key, value);
            resolve();
          };
        }),
    );
    const write = pins().setGemiePinned('gemie-a', true);
    await vi.waitFor(() => expect(wire.set).toHaveBeenCalledWith(keyFor('a'), '["gemie-a"]'));
    const switched = pins().loadPinnedGemies('b');
    expect(pins()).toMatchObject({ accountId: 'b', pinnedIds: [] });
    finishWrite();
    expect(await write).toBe('unavailable');
    await switched;
    expect(pins().pinnedIds).toEqual([]);

    await pins().loadPinnedGemies('a');
    expect(pins().pinnedIds).toEqual(['gemie-a']);
  });

  it('keeps a failed save out of the visible list and prunes deleted shortcuts', async () => {
    wire.values.set(keyFor('a'), '["valid","gone"]');
    await pins().loadPinnedGemies('a');
    wire.set.mockRejectedValueOnce(new Error('disk write failed'));
    expect(await pins().setGemiePinned('new', true)).toBe('failed');
    expect(pins().pinnedIds).toEqual(['valid', 'gone']);

    await pins().prunePinnedGemies(new Set(['valid']));
    expect(pins().pinnedIds).toEqual(['valid']);
    expect(wire.values.get(keyFor('a'))).toBe('["valid"]');
  });
});
