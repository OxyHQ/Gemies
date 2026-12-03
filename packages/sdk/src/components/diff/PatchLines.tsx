import { Button } from '@oxy.so/bloom/button';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { type ReactNode, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { useLabels } from '../../lib/labels';
import {
  type DiffLinePoint,
  diffLinePoint,
  selectDiffLines,
} from '../../runtime/thread/diff-comments';
import { type PatchLine, patchLines } from '../../runtime/thread/file-changes';
import type { GemiePatchViewProps } from './diff-renderer';

/** How many lines are drawn before "Show more": a patch of thousands of lines is not one frame. */
export const PATCH_LINES_PAGE = 400;

const MONO = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
});

/** The width, in digits, of the largest line number: every row's number column is as wide. */
function digitsOf(lines: readonly PatchLine[]): number {
  let largest = 0;
  for (const line of lines) {
    if (line.kind === 'hunk' || line.kind === 'note') continue;
    largest = Math.max(largest, line.oldLine ?? 0, line.newLine ?? 0);
  }
  return String(largest).length;
}

const SIGN = { add: '+', delete: '−', context: ' ' } as const;

const pointKey = ({ side, line }: DiffLinePoint) => `${side}:${line}`;

type PatchLinesProps = Pick<GemiePatchViewProps, 'patch' | 'wrap'> &
  Partial<Pick<GemiePatchViewProps, 'annotations' | 'selection' | 'onSelectLines'>>;

/** The rows `selection` covers, as places in `lines`; none when it is not of this patch. */
function selectedRows(
  patch: string,
  lines: readonly PatchLine[],
  selection: PatchLinesProps['selection'],
): { first: number; last: number } | null {
  const picked = selection ? selectDiffLines(patch, selection) : null;
  if (picked === null) return null;
  const at = (point: DiffLinePoint) =>
    lines.findIndex(
      (line) =>
        line.kind !== 'hunk' &&
        line.kind !== 'note' &&
        pointKey(diffLinePoint(line)) === pointKey(point),
    );
  return { first: at(picked.range.from), last: at(picked.range.to) };
}

/**
 * One file's patch as monospace lines, with its line numbers and the added and removed lines
 * tinted: the SDK's own drawing of a patch, which draws on every platform and needs nothing
 * installed. Drawn a page at a time, so a large patch costs what the person has read.
 *
 * Where it takes comments, a line number picks its line, and a second one picked while the first
 * is marked extends the run to it.
 */
export function PatchLines({
  patch,
  wrap,
  annotations,
  selection,
  onSelectLines,
}: PatchLinesProps) {
  const { t } = useLabels();
  const styles = useStyles();
  const lines = useMemo(() => patchLines(patch), [patch]);
  const [shown, setShown] = useState(PATCH_LINES_PAGE);
  const under = useMemo(
    () => new Map(annotations?.map(({ at, content }) => [pointKey(at), content])),
    [annotations],
  );
  // An annotated line is drawn however far down the patch it is.
  const annotatedThrough = lines.reduce(
    (through, line, index) =>
      line.kind !== 'hunk' && line.kind !== 'note' && under.has(pointKey(diffLinePoint(line)))
        ? index + 1
        : through,
    0,
  );
  const visible = Math.max(shown, annotatedThrough);
  const rows = lines.slice(0, visible);
  const gutter = digitsOf(lines);
  const marked = useMemo(() => selectedRows(patch, lines, selection), [patch, lines, selection]);
  const pick =
    onSelectLines === undefined
      ? undefined
      : (point: DiffLinePoint) =>
          onSelectLines({ from: selection ? selection.from : point, to: point });

  const body = (
    <View style={wrap ? styles.wrapped : undefined}>
      {rows.map((line, index) => (
        <Row
          // A patch's lines never reorder: their place in it is their identity.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          key={`${index}:${line.kind}`}
          line={line}
          gutter={gutter}
          wrap={wrap}
          selected={marked !== null && index >= marked.first && index <= marked.last}
          onPick={pick}
          annotation={
            line.kind === 'hunk' || line.kind === 'note'
              ? undefined
              : under.get(pointKey(diffLinePoint(line)))
          }
        />
      ))}
    </View>
  );

  return (
    <View>
      {wrap ? body : <ScrollView horizontal>{body}</ScrollView>}
      {lines.length > visible ? (
        <View style={styles.more}>
          <Button
            size="sm"
            appearance="outline"
            tone="neutral"
            onPress={() => setShown(visible + PATCH_LINES_PAGE)}
          >
            {t('chat.fileChanges.showMore', { count: lines.length - visible })}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

function Row({
  line,
  gutter,
  wrap,
  selected,
  onPick,
  annotation,
}: {
  line: PatchLine;
  gutter: number;
  wrap: boolean;
  selected: boolean;
  onPick: ((point: DiffLinePoint) => void) | undefined;
  annotation: ReactNode;
}) {
  const { t } = useLabels();
  const styles = useStyles();
  if (line.kind === 'hunk' || line.kind === 'note') {
    return (
      <View style={styles.rowMeta}>
        <Text style={styles.metaText}>{line.text}</Text>
      </View>
    );
  }
  const number = line.kind === 'delete' ? line.oldLine : line.newLine;
  const numberText = (
    <Text style={[styles.number, { minWidth: gutter * 9 + 12 }]}>{number ?? ''}</Text>
  );
  const row = (
    <View
      style={[
        styles.row,
        line.kind === 'add' ? styles.added : null,
        line.kind === 'delete' ? styles.removed : null,
        selected ? styles.selected : null,
      ]}
    >
      {onPick === undefined ? (
        numberText
      ) : (
        <Pressable
          onPress={() => onPick(diffLinePoint(line))}
          accessibilityRole="button"
          accessibilityLabel={t(
            `chat.diffComments.comment.${line.kind === 'delete' ? 'removed' : 'current'}`,
            { line: number },
          )}
          accessibilityState={{ selected }}
        >
          {numberText}
        </Pressable>
      )}
      <Text style={styles.sign}>{SIGN[line.kind]}</Text>
      <Text style={[styles.code, wrap ? styles.codeWrapped : null]} selectable>
        {line.text === '' ? ' ' : line.text}
      </Text>
    </View>
  );
  if (annotation === undefined) return row;
  return (
    <View>
      {row}
      <View style={styles.annotation}>{annotation}</View>
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  wrapped: { alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingRight: 12 },
  rowMeta: { paddingHorizontal: 12, paddingVertical: 4, backgroundColor: t.muted },
  metaText: { fontFamily: MONO, fontSize: 12, color: t.mutedForeground },
  added: { backgroundColor: t.successSubtle },
  removed: { backgroundColor: t.errorSubtle },
  number: {
    fontFamily: MONO,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'right',
    paddingHorizontal: 6,
    color: t.mutedForeground,
  },
  sign: { fontFamily: MONO, fontSize: 12, lineHeight: 18, width: 14, color: t.mutedForeground },
  code: { fontFamily: MONO, fontSize: 12, lineHeight: 18, color: t.foreground },
  codeWrapped: { flexShrink: 1, flexGrow: 1, flexBasis: '0%' },
  more: { alignItems: 'center', paddingVertical: 8 },
  selected: { backgroundColor: t.accent },
  // Beside a patch that scrolls sideways there is no width to fill, so the note keeps its own.
  annotation: { width: '100%', minWidth: 280, maxWidth: 560 },
}));
