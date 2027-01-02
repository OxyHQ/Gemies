/**
 * The ask provider of `@gemies/sdk/ask`: its sheet is loaded lazily and mounted on the first
 * `ask`, so an app that mounts this provider at its root keeps the chat out of its entry bundle.
 * Signed in, the sheet's module is fetched in the background so the first `ask` does not wait on
 * the network.
 *
 * This entry, `/ask/lean` and `/ask/text` each have one async boundary. Everything behind it
 * imports statically on web, so Metro emits one chunk for the sheet and hoists nothing of it
 * into `__common.js` (`scripts/check-entry-isolation.mjs`).
 */

import { createLazyAskProvider } from './createLazyAskProvider';

export type { GemieAsk, GemieAskAgents, GemieAskProviderProps } from './GemieAskCore';
export { useAskGemie } from './GemieAskCore';

export const GemieAskProvider = createLazyAskProvider(() => import('./GemieAskSheetWithVoice'));
