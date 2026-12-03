import { Chip } from '@oxy.so/bloom/chip';
import { RiChat3Line } from '@oxy.so/bloom/icons/RiChat3Line';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { View } from 'react-native';
import { useLabels } from '../../lib/labels';
import type { DiffComment } from '../../runtime/thread/diff-comments';
import { fileChangeName } from '../../runtime/thread/file-changes';
import { diffLinesLabel } from './diff-comments-context';

/** How much of a comment its chip shows. */
const PREVIEW_CHARS = 40;

const preview = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > PREVIEW_CHARS ? `${line.slice(0, PREVIEW_CHARS - 1)}…` : line;
};

/**
 * The diff comments the next message carries, over the composer: the file and lines each is on and
 * the start of what it says, with a way to take it out.
 */
export function DiffCommentChips({
  comments,
  onRemove,
}: {
  comments: readonly DiffComment[];
  onRemove: (id: string) => void;
}) {
  const { t } = useLabels();
  const styles = useStyles();
  if (comments.length === 0) return null;
  return (
    <View style={styles.chips}>
      {comments.map((comment) => {
        const where = {
          file: fileChangeName(comment.path),
          lines: diffLinesLabel(t, comment.lines),
        };
        return (
          <Chip
            key={comment.id}
            size="sm"
            leadingIcon={RiChat3Line}
            onClose={() => onRemove(comment.id)}
            closeLabel={t('chat.diffComments.removeFrom', where)}
          >
            {`${t('chat.diffComments.chip', where)} · ${preview(comment.text)}`}
          </Chip>
        );
      })}
    </View>
  );
}

const useStyles = createTokenStyles(() => ({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 8, paddingBottom: 8 },
}));
