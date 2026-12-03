/**
 * The diffs viewer: `@pierre/diffs` (with React, its highlighter and the grammars it loads on
 * demand) built into one asset the page loads when the first patch is opened.
 *
 * It is a bundle of its own, not part of the app's, because Metro hoists what two async chunks share
 * into the chunk every page loads first, and the highlighter's grammars share a lot: loaded through
 * Metro even lazily, they put ~500 KB (gzip) on every first paint. Built by
 * `scripts/build-diffs-viewer.mjs` into `public/diffs/<version>/viewer.js`; it registers itself on
 * `globalThis` (`DIFFS_VIEWER_GLOBAL`) and the app finds it there (`load-diffs-viewer.ts`).
 */
import { PatchDiff, WorkerPoolContext } from '@pierre/diffs/react';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DIFFS_VIEWER_GLOBAL,
  type DiffsViewer,
  type MountedPatch,
  type PatchViewState,
} from './contract';
import { patchDiffOptions } from './patch-options';
import { acquirePool } from './worker-pool';

function mount(container: HTMLElement, state: PatchViewState, workerUrl: string): MountedPatch {
  const root = createRoot(container);
  const { pool, release } = acquirePool(workerUrl);
  const draw = (next: PatchViewState) =>
    root.render(
      createElement(
        WorkerPoolContext,
        { value: pool },
        createElement(PatchDiff, { patch: next.patch, options: patchDiffOptions(next) }),
      ),
    );
  draw(state);
  return {
    update: draw,
    unmount() {
      root.unmount();
      release();
    },
  };
}

const viewer: DiffsViewer = { mount };
Object.assign(globalThis, { [DIFFS_VIEWER_GLOBAL]: viewer });
