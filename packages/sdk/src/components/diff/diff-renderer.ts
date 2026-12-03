import { type ComponentType, createContext, type ReactNode, useContext } from 'react';
import type { DiffLinePoint, DiffLineRange } from '../../runtime/thread/diff-comments';

/** How a file's changes are laid out: one column of lines, or the old and new side by side. */
export type DiffLayout = 'unified' | 'split';

/** Something drawn under one line of a patch: its comments, or the one being written. */
export interface GemieDiffAnnotation {
  at: DiffLinePoint;
  content: ReactNode;
}

export interface GemiePatchViewProps {
  /** One file's unified patch (`diff --git` headers, then its hunks). */
  patch: string;
  /** The file's path, to pick its language by. */
  path: string;
  layout: DiffLayout;
  /** Long lines wrap instead of scrolling sideways. */
  wrap: boolean;
  /** The theme the person reads in. */
  appearance: 'light' | 'dark';
  /** What to draw under its lines; one entry a line. */
  annotations: readonly GemieDiffAnnotation[];
  /** The lines being commented on, to mark them. */
  selection: DiffLineRange | null;
  /**
   * The person picked lines to comment on, in either order. Absent where nothing takes comments:
   * the lines are then not selectable.
   */
  onSelectLines?: (range: DiffLineRange) => void;
}

/**
 * The drawing of one file's patch. The SDK draws every patch itself, as plain monospace lines
 * (`PatchLines`: nothing to install, the same on every platform); a host that wants more brings
 * its own, as the app does on the web with syntax highlighting and a split layout
 * (`@pierre/diffs`, which the SDK does not depend on).
 */
export interface GemieFileDiffRenderer {
  PatchView: ComponentType<GemiePatchViewProps>;
  /** The layouts it can draw; the viewer offers a choice only when there is more than one. */
  layouts: readonly DiffLayout[];
}

const FileDiffRendererContext = createContext<GemieFileDiffRenderer | null>(null);

/** The host's own drawing of a patch (`fileDiffRenderer`), over the SDK's plain lines. */
export const GemieFileDiffRendererProvider = FileDiffRendererContext.Provider;

/** The host's renderer, `null` when it brought none. */
export function useFileDiffRenderer(): GemieFileDiffRenderer | null {
  return useContext(FileDiffRendererContext);
}
