/**
 * The diffs viewer: `@pierre/diffs` (with React, its highlighter and the grammars it loads on
 * demand) built into one asset the page loads when the first patch is opened.
 *
 * It is a bundle of its own, not part of the app's, because Metro hoists what two async chunks share
 * into the chunk every page loads first, and the highlighter's grammars share a lot: loaded through
 * Metro even lazily, they put ~500 KB (gzip) on every first paint. Built by
 * `scripts/build-diffs-viewer.mjs` into `public/diffs/<version>/viewer.js`; it registers itself on
 * `globalThis` (`DIFFS_VIEWER_GLOBAL`) and the app finds it there (`load-diffs-viewer.ts`).
 *
 * What goes under a line (a comment) is the app's to draw, with its own React and components: the
 * viewer only makes an element there and says which it is.
 */
import { PatchDiff, WorkerPoolContext } from '@pierre/diffs/react';
import { createElement, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import {
  DIFFS_VIEWER_GLOBAL,
  type DiffsViewer,
  type MountedPatch,
  type PatchViewEvents,
  type PatchViewState,
} from './contract';
import {
  patchDiffOptions,
  patchSelectionOptions,
  toLibraryPoint,
  toLibraryRange,
} from './patch-options';
import { acquirePool } from './worker-pool';

/** The element under one line, told to the page for as long as it is there. */
function AnnotationHost({
  side,
  line,
  onHost,
}: {
  side: 'old' | 'new';
  line: number;
  onHost: PatchViewEvents['onAnnotationHost'];
}) {
  const ref = useCallback(
    (host: HTMLDivElement | null) => onHost({ side, line }, host),
    [side, line, onHost],
  );
  // The library's code is monospace and keeps its spaces; what the page draws here is not code.
  return createElement('div', { ref, style: { whiteSpace: 'normal' } });
}

function mount(
  container: HTMLElement,
  state: PatchViewState,
  events: PatchViewEvents,
  workerUrl: string,
): MountedPatch {
  const root = createRoot(container);
  const { pool, release } = acquirePool(workerUrl);
  const draw = (next: PatchViewState) =>
    root.render(
      createElement(
        WorkerPoolContext,
        { value: pool },
        createElement(PatchDiff<{ side: 'old' | 'new'; line: number }>, {
          patch: next.patch,
          options: {
            ...patchDiffOptions(next),
            ...patchSelectionOptions(next.selectable, events.onSelectLines),
          },
          selectedLines: next.selection ? toLibraryRange(next.selection) : null,
          lineAnnotations: next.annotated.map((at) => ({ ...toLibraryPoint(at), metadata: at })),
          renderAnnotation: ({ metadata }) =>
            createElement(AnnotationHost, {
              // The library keys its slots by place in the list; a host belongs to its line.
              key: `${metadata.side}:${metadata.line}`,
              ...metadata,
              onHost: events.onAnnotationHost,
            }),
        }),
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
