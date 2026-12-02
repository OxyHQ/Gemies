/**
 * Bloom's chart cards as the conversation's default, imported for its effect by every entry that
 * draws the chat except `@gemies/sdk/ask/lean`: the root and `@gemies/sdk/text` with the entry,
 * `@gemies/sdk/ask`, `/ask/eager` and `/ask/text` with their sheet (`GemieAskSheet`). The only SDK
 * module that imports the cards; `scripts/check-entry-isolation.mjs` holds both.
 */

import { BarListCard } from '@oxy.so/bloom/chart-cards/bar-list';
import { LineChartCard } from '@oxy.so/bloom/chart-cards/line';
import { provideDefaultChartCards } from './chart-cards';

provideDefaultChartCards({ LineChartCard, BarListCard });
