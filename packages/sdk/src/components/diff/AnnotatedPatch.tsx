import { createTokenStyles } from '@oxy.so/bloom/theme';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import {
  createDiffComment,
  type DiffLinePoint,
  type DiffLineRange,
  type DiffSelection,
  diffCommentsOn,
  selectDiffLines,
} from '../../runtime/thread/diff-comments';
import { DiffCommentEditor, DiffCommentNote } from './DiffCommentCards';
import type { DiffCommentsDraft } from './diff-comments-context';
import type {
  DiffLayout,
  GemieDiffAnnotation,
  GemieFileDiffRenderer,
  GemiePatchViewProps,
} from './diff-renderer';
import { PatchLines } from './PatchLines';

export interface AnnotatedPatchProps
  extends Pick<GemiePatchViewProps, 'patch' | 'path' | 'wrap' | 'appearance'> {
  layout: DiffLayout;
  /** The host's drawing of a patch; the SDK's plain lines when it brought none. */
  renderer: GemieFileDiffRenderer | null;
  draft: DiffCommentsDraft | null;
}

const pointKey = ({ side, line }: DiffLinePoint) => `${side}:${line}`;

/**
 * One file's patch with its comments: under each commented line the comments the message being
 * written holds on it, and, under the last of the lines just picked, the editor for a new one.
 * Whichever draws the patch gets the same annotations.
 */
export function AnnotatedPatch({
  patch,
  path,
  layout,
  wrap,
  appearance,
  renderer,
  draft,
}: AnnotatedPatchProps) {
  const styles = useStyles();
  const [selection, setSelection] = useState<DiffSelection | null>(null);
  // The words being typed outlive the editor, which moves when the run of lines grows; they are
  // kept in a ref so a keystroke does not draw the patch again.
  const words = useRef('');

  const select = useCallback(
    (range: DiffLineRange) => {
      const picked = selectDiffLines(patch, range);
      if (picked !== null) setSelection(picked);
    },
    [patch],
  );
  const close = useCallback(() => {
    words.current = '';
    setSelection(null);
  }, []);

  const comments = draft?.comments;
  const add = draft?.add;
  const remove = draft?.remove;
  const annotations = useMemo<GemieDiffAnnotation[]>(() => {
    if (comments === undefined || add === undefined || remove === undefined) return [];
    const lines = new Map<string, { at: DiffLinePoint; notes: ReactNode[] }>();
    const under = (at: DiffLinePoint) => {
      const key = pointKey(at);
      const line = lines.get(key) ?? { at, notes: [] };
      lines.set(key, line);
      return line.notes;
    };
    for (const comment of diffCommentsOn(comments, path, patch)) {
      under(comment.range.to).push(
        <DiffCommentNote key={comment.id} comment={comment} onRemove={() => remove(comment.id)} />,
      );
    }
    if (selection !== null) {
      under(selection.range.to).push(
        <DiffCommentEditor
          key="editor"
          lines={selection.lines}
          initialText={() => words.current}
          onTextChange={(text) => {
            words.current = text;
          }}
          onCancel={close}
          onSubmit={(text) => {
            add(createDiffComment(path, selection, text));
            close();
          }}
        />,
      );
    }
    return [...lines.values()].map(({ at, notes }) => ({
      at,
      content: <View style={styles.notes}>{notes}</View>,
    }));
  }, [comments, add, remove, path, patch, selection, close, styles]);

  const view = {
    patch,
    wrap,
    annotations,
    selection: selection?.range ?? null,
    ...(draft === null ? {} : { onSelectLines: select }),
  };
  if (renderer === null) return <PatchLines {...view} />;
  const { PatchView } = renderer;
  return (
    <PatchView
      {...view}
      path={path}
      layout={renderer.layouts.includes(layout) ? layout : 'unified'}
      appearance={appearance}
    />
  );
}

const useStyles = createTokenStyles(() => ({
  notes: { gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
}));
