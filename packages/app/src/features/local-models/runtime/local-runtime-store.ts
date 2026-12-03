/**
 * The inference runtime running on THIS device, if the person has one.
 *
 * Ollama, LM Studio, llama.cpp's server, vLLM — anything answering the OpenAI
 * shape at an address only this device can reach. Alia's backend still runs the
 * whole turn (prompt, tools, memory, persistence); this device only carries the
 * bytes, because `localhost` is not a place a server in another datacentre can
 * dial.
 *
 * ## Why the address lives here and nowhere else
 *
 * `endpoint` is never sent to the API. A server that accepted a URL and fetched
 * it would be a server-side-request-forgery primitive with a settings screen in
 * front of it; keeping the address client-side means the only thing that can
 * reach it is the browser that already could.
 *
 * `runtimeId` is minted once and kept, because a model selection has to survive
 * a reconnect — a socket id would not — and because the person's OTHER devices
 * address this one by that id.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { migrateLocalRuntimeState } from './local-runtime-migration';
import type { LocalRuntimeConsent } from './local-runtime-migration';
import { createRandomUuid } from '@/shared/platform/random-uuid';

export type { LocalRuntimeConsent } from './local-runtime-migration';

/** Ollama's own OpenAI-compatible surface, which is the common case. */
export const DEFAULT_LOCAL_ENDPOINT = 'http://localhost:11434/v1';

interface LocalRuntimeState {
  /** Only Settings can grant access to probe this device for models. */
  consent: LocalRuntimeConsent;
  endpoint: string;
  /** Stable across reconnects and app launches; how other devices name this one. */
  runtimeId: string;
  /** What this device calls itself in another device's model picker. */
  label: string;
  /** Last known model list, so the picker has something before the first probe. */
  models: string[];
  setConsent: (consent: LocalRuntimeConsent) => void;
  setEndpoint: (endpoint: string) => void;
  setLabel: (label: string) => void;
  setModels: (models: string[]) => void;
}

export const useLocalRuntimeStore = create<LocalRuntimeState>()(
  persist(
    (set) => ({
      consent: 'unasked',
      endpoint: DEFAULT_LOCAL_ENDPOINT,
      runtimeId: createRandomUuid(),
      label: '',
      models: [],
      setConsent: (consent) => set({ consent }),
      setEndpoint: (endpoint) => set({ endpoint }),
      setLabel: (label) => set({ label }),
      setModels: (models) => set({ models }),
    }),
    {
      name: 'alia-local-runtime',
      storage: createJSONStorage(() => AsyncStorage),
      version: 2,
      migrate: migrateLocalRuntimeState,
    },
  ),
);
