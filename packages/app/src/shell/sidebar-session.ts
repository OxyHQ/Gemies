import { useState } from 'react';
import { createStore, useStore } from 'zustand';

type Keys = ReadonlySet<string>;

interface SidebarSessionState {
  searchOpen: boolean;
  query: string;
  pendingBatch: boolean;
  selectedKeys: Keys;
  setSearchOpen: (open: boolean) => void;
  setQuery: (query: string) => void;
  setSelectedKeys: (update: Keys | ((keys: Keys) => Keys)) => void;
}

/** The drawer may be fully dismissed. Keep its controls with the account shell, apart from its rows. */
export const createSidebarSession = () =>
  createStore<SidebarSessionState>((set) => ({
    query: '',
    pendingBatch: false,
    searchOpen: false,
    selectedKeys: new Set(),
    setSearchOpen: (searchOpen) => set({ searchOpen }),
    setQuery: (query) => set({ query }),
    setSelectedKeys: (update) =>
      set((state) => {
        const selectedKeys = typeof update === 'function' ? update(state.selectedKeys) : update;
        return selectedKeys === state.selectedKeys ? state : { selectedKeys };
      }),
  }));

export type SidebarSession = ReturnType<typeof createSidebarSession>;

/** Standalone and desktop sidebars own their session for as long as they are mounted. */
export function useSidebarSession(provided?: SidebarSession): SidebarSession {
  const [initial] = useState(() => provided ?? createSidebarSession());
  return provided ?? initial;
}

export function useSidebarField<K extends keyof SidebarSessionState>(
  session: SidebarSession,
  field: K,
) {
  return useStore(session, (state) => state[field]);
}
