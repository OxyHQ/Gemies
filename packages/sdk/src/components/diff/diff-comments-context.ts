import { createContext, useContext } from 'react';
import type { Translate } from '../../lib/copy';
import type { DiffComment, DiffLineSpan } from '../../runtime/thread/diff-comments';

/** The comments of the message being written, and how the diff viewer changes them. */
export interface DiffCommentsDraft {
  comments: readonly DiffComment[];
  add: (comment: DiffComment) => void;
  remove: (id: string) => void;
}

const DiffCommentsContext = createContext<DiffCommentsDraft | null>(null);

/**
 * Makes the diff viewers under it take comments, into this draft. A thread with no composer (a
 * shared conversation, one between gemies) has no provider, and its viewers only show the changes.
 */
export const DiffCommentsProvider = DiffCommentsContext.Provider;

export function useDiffCommentsDraft(): DiffCommentsDraft | null {
  return useContext(DiffCommentsContext);
}

/** "Line 4", "Lines 3–5", or the same of removed lines. */
export function diffLinesLabel(t: Translate, { side, start, end }: DiffLineSpan): string {
  const span = start === end ? 'line' : 'lines';
  const kind = side === 'old' ? 'removed' : 'current';
  return t(`chat.diffComments.${kind}.${span}`, { line: start, start, end });
}
