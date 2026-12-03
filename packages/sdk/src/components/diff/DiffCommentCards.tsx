import { Button } from '@oxy.so/bloom/button';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { Textarea } from '@oxy.so/bloom/textarea';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Muted, Text } from '@oxy.so/bloom/typography';
import { useState } from 'react';
import { type TextInputKeyPressEvent, View } from 'react-native';
import { useLabels } from '../../lib/labels';
import {
  DIFF_COMMENT_MAX_CHARS,
  type DiffComment,
  type DiffLineSpan,
} from '../../runtime/thread/diff-comments';
import { diffLinesLabel } from './diff-comments-context';

/** A comment of the message being written, under the lines it is about. */
export function DiffCommentNote({
  comment,
  onRemove,
}: {
  comment: DiffComment;
  onRemove: () => void;
}) {
  const { t } = useLabels();
  const styles = useStyles();
  const lines = diffLinesLabel(t, comment.lines);
  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Muted style={styles.lines}>{lines}</Muted>
        <Button
          iconOnly
          size="xs"
          appearance="plain"
          tone="neutral"
          leadingIcon={RiCloseLine}
          accessibilityLabel={t('chat.diffComments.remove', { lines })}
          onPress={onRemove}
        />
      </View>
      <Text style={styles.text} selectable>
        {comment.text}
      </Text>
    </View>
  );
}

/**
 * Where a comment is written. Adding it puts it in the message; Cmd or Ctrl and Enter add it,
 * Escape gives it up.
 */
export function DiffCommentEditor({
  lines,
  initialText,
  onTextChange,
  onCancel,
  onSubmit,
}: {
  lines: DiffLineSpan;
  /** What was typed so far: the editor is made afresh when the patch is drawn anew around it. */
  initialText: () => string;
  onTextChange: (text: string) => void;
  onCancel: () => void;
  onSubmit: (text: string) => void;
}) {
  const { t } = useLabels();
  const styles = useStyles();
  const [text, setText] = useState(initialText);
  const label = diffLinesLabel(t, lines);
  const ready = text.trim() !== '';

  const change = (next: string) => {
    setText(next);
    onTextChange(next);
  };
  const submit = () => {
    if (ready) onSubmit(text);
  };
  const onKeyPress = (event: TextInputKeyPressEvent) => {
    const key = event.nativeEvent as { key: string; metaKey?: boolean; ctrlKey?: boolean };
    if (key.key === 'Escape') {
      // Claimed, so the viewer around the editor does not close with it.
      event.preventDefault();
      onCancel();
    } else if (key.key === 'Enter' && (key.metaKey || key.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <View style={styles.card}>
      <Muted style={styles.lines}>{label}</Muted>
      <Textarea
        size="sm"
        rows={2}
        autoResize
        maxRows={8}
        autoFocus
        maxLength={DIFF_COMMENT_MAX_CHARS}
        value={text}
        onValueChange={change}
        onKeyPress={onKeyPress}
        placeholder={t('chat.diffComments.placeholder')}
        accessibilityLabel={t('chat.diffComments.field', { lines: label })}
      />
      <View style={styles.actions}>
        <Button size="xs" appearance="plain" tone="neutral" onPress={onCancel}>
          {t('chat.diffComments.cancel')}
        </Button>
        <Button size="xs" tone="action" disabled={!ready} onPress={submit}>
          {t('chat.diffComments.add')}
        </Button>
      </View>
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  card: {
    gap: 6,
    padding: 8,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    backgroundColor: t.card,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lines: { flexGrow: 1, fontSize: 12 },
  text: { fontSize: 13, lineHeight: 18 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
}));
