// @gemies/sdk/ask — the app's one Alia sheet, without the chat in the entry bundle
// The provider and launcher hooks. The sheet can wait for the first `ask` with preload={false}.
// An app mounts the provider at its root from here rather than from the root entry, which
// would bring the whole chat along with it.

export type { GemieWelcomeCard } from './types';
export { useAskGemieLauncher, type GemieAskLauncherState } from './components/ask-launcher';
export { GemieAskProvider, useAskGemie } from './components/GemieAskProviderLazy';
export type {
  GemieAsk,
  GemieAskAgents,
  GemieAskProviderProps,
} from './components/GemieAskProviderLazy';
