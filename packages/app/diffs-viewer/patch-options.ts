import type { DiffLinePoint, DiffLineRange, DiffSide } from '@gemies/sdk';
import type { SelectedLineRange, SelectionSide } from '@pierre/diffs';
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

/**
 * What lets the person pick lines: pressing or dragging over line numbers (Shift extends), and the
 * gutter's own button on the line under the pointer. Both end in the same range.
 */
export function patchSelectionOptions(
  selectable: boolean,
  onSelectLines: (range: DiffLineRange) => void,
) {
  if (!selectable) return {};
  const picked = (range: SelectedLineRange | null) => {
    if (range) onSelectLines(fromLibraryRange(range));
  };
  return {
    enableLineSelection: true,
    enableGutterUtility: true,
    onGutterUtilityClick: picked,
    onLineSelectionEnd: picked,
  };
}

const LIBRARY_SIDE = { old: 'deletions', new: 'additions' } as const;

const sideOf = (side: SelectionSide | undefined): DiffSide =>
  side === 'deletions' ? 'old' : 'new';

/** A line as the library names it. */
export function toLibraryPoint({ side, line }: DiffLinePoint) {
  return { side: LIBRARY_SIDE[side], lineNumber: line };
}

export function toLibraryRange({ from, to }: DiffLineRange): SelectedLineRange {
  return {
    start: from.line,
    side: LIBRARY_SIDE[from.side],
    end: to.line,
    endSide: LIBRARY_SIDE[to.side],
  };
}

export function fromLibraryRange({ start, side, end, endSide }: SelectedLineRange): DiffLineRange {
  return {
    from: { side: sideOf(side), line: start },
    to: { side: sideOf(endSide ?? side), line: end },
  };
}
