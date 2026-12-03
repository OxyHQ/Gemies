import { Chip } from '@oxy.so/bloom/chip';
import { RiFileCodeLine } from '@oxy.so/bloom/icons/RiFileCodeLine';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLabels } from '../../lib/labels';
import type { MessageCheckpoint } from '../../runtime/thread/checkpoints';
import { type CallFileChange, fileChangeTotals } from '../../runtime/thread/file-changes';
import { FileChangesViewer } from './FileChangesViewer';
import { TurnChangesViewer } from './TurnChangesViewer';

/**
 * "3 files changed +42 −7", under a turn in which an agent edited files: a chip that opens the
 * viewer on every file the turn changed. Nothing is drawn for a turn that changed none.
 *
 * A turn with a checkpoint (`checkpoint`) opens the viewer with the rest it offers: the whole
 * conversation's changes and, where Gemies allows it, going back to before the turn.
 */
export function FileChangesCard({
  changes,
  checkpoint,
}: {
  changes: readonly CallFileChange[];
  checkpoint?: MessageCheckpoint & { conversationId: string };
}) {
  const { t } = useLabels();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const totals = useMemo(() => fileChangeTotals(changes), [changes]);
  if (changes.length === 0) return null;

  return (
    <View style={styles.card}>
      <Chip
        size="md"
        leadingIcon={RiFileCodeLine}
        onPress={() => setOpen(true)}
        accessibilityLabel={t('chat.fileChanges.open', {
          count: totals.files,
          additions: totals.additions,
          deletions: totals.deletions,
        })}
      >
        {t('chat.fileChanges.chip', { count: totals.files })}
        {'  '}
        <Text style={styles.added}>{`+${totals.additions}`}</Text>
        {'  '}
        <Text style={styles.removed}>{`−${totals.deletions}`}</Text>
      </Chip>
      {!open ? null : checkpoint === undefined ? (
        <FileChangesViewer changes={changes} open={open} onClose={() => setOpen(false)} />
      ) : (
        <TurnChangesViewer
          changes={changes}
          checkpoint={checkpoint}
          open={open}
          onClose={() => setOpen(false)}
        />
      )}
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  card: { alignItems: 'flex-start', paddingVertical: 4 },
  added: { color: t.successText, fontWeight: 600 },
  removed: { color: t.errorText, fontWeight: 600 },
}));
