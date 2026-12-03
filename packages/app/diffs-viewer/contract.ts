/**
 * What the diffs viewer (`diffs-viewer/entry.tsx`) and the app agree on.
 *
 * The viewer is not part of the app's Metro bundle: it is built on its own
 * (`scripts/build-diffs-viewer.mjs`) and the page loads it on demand, so the app's shared first-paint
 * chunk does not carry a syntax highlighter and its grammars. Only types cross: the app imports
 * nothing from `diffs-viewer/` at run time.
 */
import type { DiffLinePoint, DiffLineRange } from '@gemies/sdk';

/** What one patch is drawn with. */
export interface PatchViewState {
  /** One file's unified patch. */
  patch: string;
  layout: 'unified' | 'split';
  wrap: boolean;
  appearance: 'light' | 'dark';
  /** The lines with something under them: the viewer makes room, the page draws into it. */
  annotated: readonly DiffLinePoint[];
  /** The lines marked as picked. */
  selection: DiffLineRange | null;
  /** Whether the person can pick lines. */
  selectable: boolean;
}

/** What a patch on screen tells the page. */
export interface PatchViewEvents {
  /** The person picked lines. */
  onSelectLines(range: DiffLineRange): void;
  /** The element under an annotated line, to draw into; `null` when it is taken away. */
  onAnnotationHost(at: DiffLinePoint, host: HTMLElement | null): void;
}

/** One patch on screen: change what it shows, or take it away. */
export interface MountedPatch {
  update(state: PatchViewState): void;
  unmount(): void;
}

export interface DiffsViewer {
  /** Draws a patch into `container`, highlighted by the shared worker pool at `workerUrl`. */
  mount(
    container: HTMLElement,
    state: PatchViewState,
    events: PatchViewEvents,
    workerUrl: string,
  ): MountedPatch;
}

/** Where the built viewer puts itself on `globalThis`, which is how the page finds it. */
export const DIFFS_VIEWER_GLOBAL = '__gemiesDiffsViewer';
