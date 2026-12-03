import { AccountScopedKey } from '@/shared/state/account-scope';
import { create } from 'zustand';

export const MAX_PINNED_GEMIES = 6;
export const EMPTY_PINNED_GEMIES: readonly string[] = [];

type PinResult = 'saved' | 'full' | 'unavailable' | 'failed';

interface PinnedGemiesState {
  accountId: string | null;
  ready: boolean;
  pinnedIds: readonly string[];
  loadPinnedGemies: (accountId: string | null) => Promise<void>;
  setGemiePinned: (agentId: string, pinned: boolean) => Promise<PinResult>;
  prunePinnedGemies: (knownAgentIds: ReadonlySet<string>) => Promise<PinResult>;
}

const storage = new AccountScopedKey('alia-pinned-gemies');

function pinsFromStorage(stored: string | null): readonly string[] {
  if (stored === null) return EMPTY_PINNED_GEMIES;
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? [
          ...new Set(parsed.filter((id): id is string => typeof id === 'string' && id !== '')),
        ].slice(0, MAX_PINNED_GEMIES)
      : EMPTY_PINNED_GEMIES;
  } catch {
    return EMPTY_PINNED_GEMIES;
  }
}

/** Sidebar shortcuts on this device. Conversation pins are separate account collections. */
export const usePinnedGemiesStore = create<PinnedGemiesState>((set, get) => {
  // The desktop and mobile sidebars share this store. Save their operations in order so a slow
  // write can't lose a later pin or let two callers use the final slot.
  let pending: Promise<unknown> = Promise.resolve();
  const save = (
    change: (current: readonly string[]) => readonly string[] | null,
  ): Promise<PinResult> => {
    const token = storage.token;
    const operation = pending.then(async (): Promise<PinResult> => {
      if (!storage.isCurrent(token) || !storage.account || !get().ready) return 'unavailable';
      const current = get().pinnedIds;
      const next = change(current);
      if (next === null) return 'full';
      if (next === current) return 'saved';
      try {
        await storage.setItem(JSON.stringify(next));
      } catch {
        return storage.isCurrent(token) ? 'failed' : 'unavailable';
      }
      if (!storage.isCurrent(token)) return 'unavailable';
      set({ pinnedIds: next });
      return 'saved';
    });
    pending = operation;
    return operation;
  };

  return {
    accountId: null,
    ready: false,
    pinnedIds: EMPTY_PINNED_GEMIES,
    loadPinnedGemies: async (accountId) => {
      const token = storage.bind(accountId);
      set({ accountId, ready: false, pinnedIds: EMPTY_PINNED_GEMIES });
      if (accountId === null) return;
      await pending;
      if (!storage.isCurrent(token)) return;
      try {
        const stored = await storage.getItem();
        if (storage.isCurrent(token)) set({ ready: true, pinnedIds: pinsFromStorage(stored) });
      } catch (error) {
        console.error('Error loading the pinned Gemies:', error);
      }
    },
    setGemiePinned: (agentId, pinned) =>
      save((current) => {
        const exists = current.includes(agentId);
        if (exists === pinned) return current;
        if (!pinned) return current.filter((id) => id !== agentId);
        return current.length >= MAX_PINNED_GEMIES ? null : [...current, agentId];
      }),
    prunePinnedGemies: (knownAgentIds) =>
      save((current) =>
        current.every((id) => knownAgentIds.has(id))
          ? current
          : current.filter((id) => knownAgentIds.has(id)),
      ),
  };
});
