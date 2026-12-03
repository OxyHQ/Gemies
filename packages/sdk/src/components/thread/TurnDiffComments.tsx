import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Muted, Text } from '@oxy.so/bloom/typography';
import { View } from 'react-native';
import { useLabels } from '../../lib/labels';
import type { DiffComment } from '../../runtime/thread/diff-comments';
import { fileChangeName } from '../../runtime/thread/file-changes';
import { diffLinesLabel } from '../diff/diff-comments-context';

/**
 * The diff comments a sent turn carried, drawn with it: where each one is and what it says. The
 * excerpt the gemie reads is not repeated here, the diff is in the conversation above.
 */
export function TurnDiffComments({
  comments,
  color,
}: {
  comments: readonly DiffComment[];
  /** The bubble's own foreground, where the turn is a painted bubble. */
  color?: string;
}) {
  const { t } = useLabels();
  const styles = useStyles();
  if (comments.length === 0) return null;
  const painted = color === undefined ? null : { color };
  return (
    <View style={styles.comments}>
      {comments.map((comment) => (
        <View
          key={comment.id}
          style={[styles.comment, color === undefined ? null : { borderColor: color }]}
        >
          <Muted style={[styles.where, painted]} numberOfLines={1}>
            {t('chat.diffComments.chip', {
              file: fileChangeName(comment.path),
              lines: diffLinesLabel(t, comment.lines),
            })}
          </Muted>
          <Text style={[styles.text, painted]} selectable>
            {comment.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  comments: { gap: 8, paddingBottom: 4 },
  comment: { borderLeftWidth: 2, borderColor: t.border, paddingLeft: 8, gap: 2 },
  where: { fontSize: 12 },
  text: { fontSize: 14, lineHeight: 20 },
}));
