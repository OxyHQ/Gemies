/**
 * The sheet `GemieAskProvider` mounts, drawing its charts with Bloom's cards: what
 * `@gemies/sdk/ask/text` loads with the first `ask`, and what `GemieAskSheetWithVoice` wraps for
 * `@gemies/sdk/ask`, `/ask/eager` and the root. `@gemies/sdk/ask/lean` loads `GemieAskSheetBase`
 * without them, so a host there brings its own (`chartCards`).
 */

import './charts/default-chart-cards';

export { GemieAskSheet } from './GemieAskSheetBase';
export type { GemieAskOpening, GemieAskSheetProps } from './GemieAskSheetBase';
