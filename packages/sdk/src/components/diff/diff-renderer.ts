import { type ComponentType, createContext, useContext } from 'react';

/** How a file's changes are laid out: one column of lines, or the old and new side by side. */
export type DiffLayout = 'unified' | 'split';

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
