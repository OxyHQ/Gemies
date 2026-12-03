import { Button } from '@oxy.so/bloom/button';
import { RiArrowDownSLine } from '@oxy.so/bloom/icons/RiArrowDownSLine';
import { RiArrowRightSLine } from '@oxy.so/bloom/icons/RiArrowRightSLine';
import { RiFileCopyLine } from '@oxy.so/bloom/icons/RiFileCopyLine';
import { Item } from '@oxy.so/bloom/item';
import { createTokenStyles, useTheme } from '@oxy.so/bloom/theme';
import { Muted, Text } from '@oxy.so/bloom/typography';
import { View } from 'react-native';
import { copyText } from '../../lib/clipboard';
import { useLabels } from '../../lib/labels';
import { type CallFileChange, patchLines } from '../../runtime/thread/file-changes';
import { AnnotatedPatch } from './AnnotatedPatch';
import type { DiffCommentsDraft } from './diff-comments-context';
import type { DiffLayout, GemieFileDiffRenderer } from './diff-renderer';

const MARK = { add: 'A', update: 'M', delete: 'D', rename: 'R' } as const;

/** `+12 −3`, the way a diff header says how much a file changed. */
export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  const styles = useStyles();
  const { t } = useLabels();
  return (
    <View
      style={styles.stat}
      accessible
      accessibilityLabel={t('chat.fileChanges.stats', { additions, deletions })}
    >
      {additions > 0 || deletions === 0 ? (
        <Text style={styles.added}>{`+${additions}`}</Text>
      ) : null}
      {deletions > 0 ? <Text style={styles.removed}>{`−${deletions}`}</Text> : null}
    </View>
  );
}

export interface FileChangeSectionProps {
  change: CallFileChange;
  expanded: boolean;
  onToggle: () => void;
  layout: DiffLayout;
  wrap: boolean;
  /** The host's drawing of a patch; the SDK's plain lines when it brought none. */
  renderer: GemieFileDiffRenderer | null;
  /** The comments of the message being written; `null` where nothing takes them. */
  draft: DiffCommentsDraft | null;
}

/**
 * One changed file: a header that says what happened to it and how much (`A`/`M`/`D`/`R`, its
 * path, `+X −Y`), copies its path, and folds its patch open or shut. The patch is drawn only while
 * the section is open, so a long list of files costs what the person has opened.
 */
export function FileChangeSection({
  change,
  expanded,
  onToggle,
  layout,
  wrap,
  renderer,
  draft,
}: FileChangeSectionProps) {
  const { t } = useLabels();
  const { isDark, colors } = useTheme();
  const styles = useStyles();
  const Chevron = expanded ? RiArrowDownSLine : RiArrowRightSLine;
  const operation = t(`chat.fileChanges.operation.${change.operation}`);
  const tint = {
    add: colors.success,
    update: colors.warning,
    delete: colors.error,
    rename: colors.info,
  }[change.operation];

  return (
    <View style={styles.section} testID={`file-change-${change.key}`}>
      <Item
        density="compact"
        leading={
          <Text style={[styles.mark, { color: tint }]} accessibilityLabel={operation}>
            {MARK[change.operation]}
          </Text>
        }
        title={change.path}
        subtitle={
          change.oldPath === undefined
            ? undefined
            : t('chat.fileChanges.renamedFrom', { path: change.oldPath })
        }
        trailing={
          <View style={styles.trailing}>
            <DiffStat additions={change.additions} deletions={change.deletions} />
            <Button
              iconOnly
              size="sm"
              appearance="plain"
              tone="neutral"
              leadingIcon={RiFileCopyLine}
              accessibilityLabel={t('chat.fileChanges.copyPath')}
              onPress={() => {
                void copyText(change.path, t);
              }}
            />
            <Chevron size="sm" fill={colors.textSecondary} />
          </View>
        }
        expanded={expanded}
        onPress={onToggle}
        accessibilityLabel={`${operation}, ${change.path}`}
      />
      {expanded ? (
        <View style={styles.body}>
          <ChangeBody
            change={change}
            layout={layout}
            wrap={wrap}
            renderer={renderer}
            draft={draft}
            appearance={isDark ? 'dark' : 'light'}
          />
        </View>
      ) : null}
    </View>
  );
}

/** What an open section shows: the patch, or the reason there is none. */
function ChangeBody({
  change,
  layout,
  wrap,
  renderer,
  draft,
  appearance,
}: {
  change: CallFileChange;
  layout: DiffLayout;
  wrap: boolean;
  renderer: GemieFileDiffRenderer | null;
  draft: DiffCommentsDraft | null;
  appearance: 'light' | 'dark';
}) {
  const { t } = useLabels();
  const styles = useStyles();
  const say = (key: string) => (
    <View style={styles.note}>
      <Muted>{t(key)}</Muted>
    </View>
  );
  if (change.binary) return say('chat.fileChanges.binary');
  if (change.patch === undefined) {
    return say(change.truncated ? 'chat.fileChanges.tooLarge' : 'chat.fileChanges.unrecorded');
  }
  // A patch with headers only: a rename with no edit, an empty file, a changed mode.
  if (change.additions === 0 && change.deletions === 0 && patchLines(change.patch).length === 0) {
    return say('chat.fileChanges.noContent');
  }
  return (
    <AnnotatedPatch
      patch={change.patch}
      path={change.path}
      layout={layout}
      wrap={wrap}
      appearance={appearance}
      renderer={renderer}
      draft={draft}
    />
  );
}

const useStyles = createTokenStyles((t) => ({
  section: { borderTopWidth: 1, borderColor: t.border },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stat: { flexDirection: 'row', gap: 6 },
  added: { fontSize: 12, fontWeight: 600, color: t.successText },
  removed: { fontSize: 12, fontWeight: 600, color: t.errorText },
  mark: { fontSize: 12, fontWeight: 700, width: 16, textAlign: 'center' },
  body: { paddingBottom: 8 },
  note: { paddingHorizontal: 16, paddingVertical: 12 },
}));
