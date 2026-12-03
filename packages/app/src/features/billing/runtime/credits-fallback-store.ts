import { create } from 'zustand';
/**
 * Whether the latest turn was answered on the credits fallback: a lighter model with tools paused,
 * paid for by Gemies because the person's credits ran out. The server says so before the first
 * token (`alia.credits_fallback`) and again on the usage frame; a turn whose usage frame does not
 * say it ends it. Session state, never stored.
 */
export const useCreditsFallbackStore = create<{
  active: boolean;
  setActive: (active: boolean) => void;
}>((set) => ({ active: false, setActive: (active) => set({ active }) }));
