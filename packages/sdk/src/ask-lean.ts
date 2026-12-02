// @gemies/sdk/ask/lean — `@gemies/sdk/ask` whose sheet brings no chart cards or emoji bar of its own
// The same provider and hook; the host passes `chartCards` (Bloom's `LineChartCard` and
// `BarListCard`) and `reactionPicker` (Bloom's `ReactionPicker`), loaded however it likes, and the
// conversation draws its charts and its react button with them.

export { GemieAskProvider, useAskGemie } from './components/GemieAskProviderLean';
export type {
  GemieAsk,
  GemieAskAgents,
  GemieAskProviderProps,
} from './components/GemieAskProviderLean';
export type { GemieChartCards } from './components/charts/chart-cards';
export type { GemieReactionPicker } from './components/thread/reaction-picker';
