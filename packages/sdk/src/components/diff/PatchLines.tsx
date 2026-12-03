import { Button } from '@oxy.so/bloom/button';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { useMemo, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { useLabels } from '../../lib/labels';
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

/**
 * One file's patch as monospace lines, with its line numbers and the added and removed lines
 * tinted: the SDK's own drawing of a patch, which draws on every platform and needs nothing
 * installed. Drawn a page at a time, so a large patch costs what the person has read.
 */
export function PatchLines({ patch, wrap }: Pick<GemiePatchViewProps, 'patch' | 'wrap'>) {
  const { t } = useLabels();
  const styles = useStyles();
  const lines = useMemo(() => patchLines(patch), [patch]);
  const [shown, setShown] = useState(PATCH_LINES_PAGE);
  const rows = lines.slice(0, shown);
  const gutter = digitsOf(lines);

  const body = (
    <View style={wrap ? styles.wrapped : undefined}>
      {rows.map((line, index) => (
        // A patch's lines never reorder: their place in it is their identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <Row key={`${index}:${line.kind}`} line={line} gutter={gutter} wrap={wrap} />
      ))}
    </View>
  );

  return (
    <View>
      {wrap ? body : <ScrollView horizontal>{body}</ScrollView>}
      {lines.length > shown ? (
        <View style={styles.more}>
          <Button
            size="sm"
            appearance="outline"
            tone="neutral"
            onPress={() => setShown((count) => count + PATCH_LINES_PAGE)}
          >
            {t('chat.fileChanges.showMore', { count: lines.length - shown })}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

function Row({ line, gutter, wrap }: { line: PatchLine; gutter: number; wrap: boolean }) {
  const styles = useStyles();
  if (line.kind === 'hunk' || line.kind === 'note') {
    return (
      <View style={styles.rowMeta}>
        <Text style={styles.metaText}>{line.text}</Text>
      </View>
    );
  }
  const number = line.kind === 'delete' ? line.oldLine : line.newLine;
  return (
    <View
      style={[
        styles.row,
        line.kind === 'add' ? styles.added : null,
        line.kind === 'delete' ? styles.removed : null,
      ]}
    >
      <Text style={[styles.number, { minWidth: gutter * 9 + 12 }]}>{number ?? ''}</Text>
      <Text style={styles.sign}>{SIGN[line.kind]}</Text>
      <Text style={[styles.code, wrap ? styles.codeWrapped : null]} selectable>
        {line.text === '' ? ' ' : line.text}
      </Text>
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
}));
