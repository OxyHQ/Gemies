import { useAiChatChromeInsets } from '@oxy.so/bloom/ai-chat';
import { Button } from '@oxy.so/bloom/button';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { RiListUnordered } from '@oxy.so/bloom/icons/RiListUnordered';
import { ListItem } from '@oxy.so/bloom/list';
import { Muted } from '@oxy.so/bloom/typography';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useLabels } from '../../lib/labels';
import type { ThreadTurn } from '../../runtime/thread/thread-find';
import { ThreadPanel } from './ThreadPanel';

/** From how many turns a thread offers its list of them without being asked for it. */
export const LONG_THREAD_TURNS = 6;

/**
 * The thread's turns, newest first, each named by the question that opened it: a press lands there.
 *
 * A list rather than a drawn minimap: the thread mounts only a window of its rows, so there are no
 * heights to draw the rest from, and a map built on guesses would land in the wrong place.
 */
export function ThreadTurnList({
  turns,
  onJump,
  onLoadEarlier,
  onClose,
}: {
  turns: readonly ThreadTurn[];
  onJump: (messageId: string) => void;
  /** Page in the history above, whose turns then join the list. Absent where there is none. */
  onLoadEarlier?: () => void;
  onClose: () => void;
}) {
  const { t } = useLabels();
  return (
    <ThreadPanel>
      <View style={styles.header}>
        <View style={styles.title}>
          <Muted>{t('chat.turns.title')}</Muted>
        </View>
        <Button
          size="sm"
          appearance="plain"
          tone="neutral"
          iconOnly
          leadingIcon={RiCloseLine}
          accessibilityLabel={t('common.close')}
          onPress={onClose}
        />
      </View>
      <ScrollView style={styles.turns} keyboardShouldPersistTaps="handled">
        {[...turns].reverse().map((turn) => (
          <ListItem
            key={turn.id}
            title={turn.preview || t('chat.turns.attachment')}
            onPress={() => onJump(turn.id)}
          />
        ))}
        {onLoadEarlier === undefined ? null : (
          <Button appearance="plain" tone="neutral" size="sm" onPress={onLoadEarlier}>
            {t('chat.turns.loadEarlier')}
          </Button>
        )}
      </ScrollView>
    </ThreadPanel>
  );
}

/** The way to the list from a long thread: a button at its edge, under the header. */
export function ThreadTurnsButton({ onPress }: { onPress: () => void }) {
  const { t } = useLabels();
  // The header floats over the transcript, so the edge starts under it.
  const insets = useAiChatChromeInsets();
  return (
    <View style={[styles.edge, { top: (insets?.top ?? 0) + 8 }]} pointerEvents="box-none">
      <Button
        size="sm"
        appearance="outline"
        tone="neutral"
        iconOnly
        leadingIcon={RiListUnordered}
        accessibilityLabel={t('chat.turns.title')}
        onPress={onPress}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: '0%', paddingHorizontal: 4 },
  // A height in px, not a percentage of a parent that has none (see `ThreadSearch`).
  turns: { marginTop: 8, maxHeight: 384 },
  edge: { position: 'absolute', insetInlineEnd: 12, zIndex: 10 },
});
