// @gemies/sdk/ask/lean — `@gemies/sdk/ask` whose sheet brings no chart cards of its own
// The same provider and hook; the host passes `chartCards` (Bloom's `LineChartCard` and
// `BarListCard`, loaded however it likes) and the conversation draws its charts with them.

export { GemieAskProvider, useAskGemie } from './components/GemieAskProviderLean';
export type {
  GemieAsk,
  GemieAskAgents,
  GemieAskProviderProps,
} from './components/GemieAskProviderLean';
export type { GemieChartCards } from './components/charts/chart-cards';

export { AliaAskButton } from './components/AliaAskButton';
export type { AliaAskButtonProps } from './components/AliaAskButton';
export type {
  AliaButtonSuggestion,
  AliaSuggestionEvent,
  SubscribeAliaSuggestions,
} from './hooks/useAliaSuggestions';
