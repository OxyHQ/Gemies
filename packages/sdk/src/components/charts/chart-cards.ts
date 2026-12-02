import type { BarListCard } from '@oxy.so/bloom/chart-cards/bar-list';
import type { LineChartCard } from '@oxy.so/bloom/chart-cards/line';
import { createContext, useContext } from 'react';

/**
 * The two Bloom chart cards the conversation draws: a market or FairCoin quote and a generated
 * chart's single line on `LineChartCard`, everything else a chart says on `BarListCard`.
 *
 * Every entry but `@gemies/sdk/ask/lean` brings Bloom's own (`./default-chart-cards`, imported for
 * its effect next to the chat). `@gemies/sdk/ask/lean` brings none, so a host on it hands its own
 * (`chartCards` on the provider): an app that draws the same cards behind an `import()` of its own
 * keeps them out of its first paint instead of sharing them between its chunk and the sheet's.
 */
export interface GemieChartCards {
  LineChartCard: typeof LineChartCard;
  BarListCard: typeof BarListCard;
}

let defaults: GemieChartCards | null = null;

/** Called once by `./default-chart-cards`, the only SDK module that imports the cards. */
export function provideDefaultChartCards(cards: GemieChartCards): void {
  defaults = cards;
}

const ChartCardsContext = createContext<GemieChartCards | null>(null);

/** The host's own cards (`chartCards`), over the entry's default. */
export const GemieChartCardsProvider = ChartCardsContext.Provider;

/** The cards to draw with: the host's, else the entry's default; `null` when there is neither. */
export function useChartCards(): GemieChartCards | null {
  return useContext(ChartCardsContext) ?? defaults;
}
