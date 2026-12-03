import type { PatchViewState } from './contract';

/** Both themes are loaded into the worker pool; each patch says which one it reads in. */
export const DIFF_THEMES = { light: 'pierre-light', dark: 'pierre-dark' } as const;

/**
 * The options `@pierre/diffs` draws a patch with: the viewer's choices (unified or split, wrapped
 * or scrolling), the theme the person reads in, and no header of its own, because each file's
 * header is the viewer's (`FileChangeSection`).
 */
export function patchDiffOptions({ layout, wrap, appearance }: PatchViewState) {
  return {
    theme: DIFF_THEMES,
    themeType: appearance,
    diffStyle: layout,
    overflow: wrap ? ('wrap' as const) : ('scroll' as const),
    disableFileHeader: true,
  };
}
