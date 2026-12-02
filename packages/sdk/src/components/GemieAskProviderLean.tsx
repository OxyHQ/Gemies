/**
 * The ask provider of `@gemies/sdk/ask/lean`: `@gemies/sdk/ask`'s, whose sheet comes without
 * Bloom's chart cards. The host draws the charts with its own (`chartCards`), so an app that
 * already loads those cards behind an `import()` of its own (its insights, say) loads them once, in
 * that chunk, instead of having them shared between its chunk and the sheet's — and hoisted into
 * its first paint (`__common.js`) for it.
 *
 * Its `import()` is the one async boundary of this entry, as in `GemieAskProviderLazy`.
 */

import { lazy, Suspense } from 'react';
import { type AskSheetComponent, createAskProvider } from './GemieAskCore';

const loadSheet = () => import('./GemieAskSheetLean');
const LazyAskSheet = lazy(() => loadSheet().then((module) => ({ default: module.GemieAskSheet })));

const SuspendedAskSheet: AskSheetComponent = (props) => (
  <Suspense fallback={null}>
    <LazyAskSheet {...props} />
  </Suspense>
);

export type { GemieAsk, GemieAskAgents, GemieAskProviderProps } from './GemieAskCore';
export { useAskGemie } from './GemieAskCore';

export const GemieAskProvider = createAskProvider(SuspendedAskSheet, loadSheet);
