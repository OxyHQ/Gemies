import { Button } from '@oxy.so/bloom/button';
import { Pre } from '@oxy.so/bloom/code';
import { Muted } from '@oxy.so/bloom/typography';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  View,
} from 'react-native';
import { copyText } from '../../lib/clipboard';
import { useLabels } from '../../lib/labels';
import { displayOutput } from '../../runtime/thread/command-output';
import type { StepOutput } from '../../runtime/thread/agent-work';

/** How far from the end still counts as following it. */
const FOLLOW_SLACK_PX = 24;
const MAX_HEIGHT = 240;

export interface CommandOutputProps {
  /** What the command printed, as far as known; `null` before anything arrived. */
  output: StepOutput | null;
  /** The command is still running: more may come. */
  running: boolean;
}

/**
 * What one command printed: monospace, escapes removed, the tail of it, with Copy.
 *
 * It follows the end while the reader is at the end: output that arrives scrolls in. Scroll up to
 * read something and it stops following and offers "Jump to latest", so reading is never fought
 * by the next line. Output cut to its tail says so above it.
 *
 * It draws what it is given and knows nothing of how it arrives: the step mounts it when opened
 * and hands it the live output (`useStepOutput`) or what was stored.
 */
export function CommandOutput({ output, running }: CommandOutputProps) {
  const { t } = useLabels();
  const scroll = useRef<ScrollViewInstance>(null);
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const raw = output?.text ?? '';
  const text = useMemo(() => displayOutput(raw), [raw]);

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const atEnd =
      contentSize.height - (contentOffset.y + layoutMeasurement.height) <= FOLLOW_SLACK_PX;
    following.current = atEnd;
    setAway(!atEnd);
  }, []);

  const onContentSizeChange = useCallback(() => {
    if (following.current) scroll.current?.scrollToEnd({ animated: false });
  }, []);

  const jumpToLatest = useCallback(() => {
    following.current = true;
    setAway(false);
    scroll.current?.scrollToEnd({ animated: true });
  }, []);

  if (text === '') {
    return <Muted>{running ? t('work.waitingOutput') : t('work.noOutput')}</Muted>;
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        {output?.truncated ? <Muted>{t('work.outputTruncated')}</Muted> : <View />}
        <Button appearance="plain" tone="neutral" size="xs" onPress={() => void copyText(text, t)}>
          {t('work.copy')}
        </Button>
      </View>
      <View>
        <ScrollView
          ref={scroll}
          style={styles.scroll}
          nestedScrollEnabled
          scrollEventThrottle={32}
          onScroll={onScroll}
          onContentSizeChange={onContentSizeChange}
          testID="command-output-scroll"
        >
          <Pre selectable>{text}</Pre>
        </ScrollView>
        {away ? (
          <View style={styles.jump}>
            <Button appearance="outline" tone="neutral" size="xs" onPress={jumpToLatest}>
              {t('work.jumpToLatest')}
            </Button>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 4 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  scroll: { maxHeight: MAX_HEIGHT },
  jump: { position: 'absolute', right: 8, bottom: 8 },
});
