import { Button } from '@oxy.so/bloom/button';
import { RiArrowDownSLine } from '@oxy.so/bloom/icons/RiArrowDownSLine';
import { RiArrowUpSLine } from '@oxy.so/bloom/icons/RiArrowUpSLine';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { Search } from '@oxy.so/bloom/search';
import { Muted } from '@oxy.so/bloom/typography';
import { useEffect, useRef } from 'react';
import { StyleSheet, type TextInputKeyPressEvent, View } from 'react-native';
import type { ThreadNavigation } from '../../hooks/useThreadNavigation';
import { useLabels } from '../../lib/labels';
import type { TextInputHandle } from '../../lib/text-input';
import { ThreadPanel } from './ThreadPanel';

/**
 * Find in the open conversation: the words, which match of how many, and the way to the others.
 *
 * Not `ThreadSearch`, which asks the server for sentences across every conversation of a gemie's
 * thread: this marks the messages on screen and moves between them. Enter goes to the match
 * above (older), Shift+Enter to the one below, Escape closes.
 */
export function ThreadFindBar({
  find,
  partial,
}: {
  find: ThreadNavigation;
  /** There is history the thread has not loaded, which find cannot see. */
  partial: boolean;
}) {
  const { t } = useLabels();
  const field = useRef<TextInputHandle>(null);
  const { query, total, current, focusRequest, older, newer, close, setQuery } = find;

  // Asked for again while open (the shortcut): the caret comes back to the words.
  useEffect(() => {
    if (focusRequest > 0) field.current?.focus();
  }, [focusRequest]);

  const onKeyPress = (event: TextInputKeyPressEvent) => {
    const { key, shiftKey } = event.nativeEvent as { key: string; shiftKey?: boolean };
    if (key === 'Escape') {
      event.preventDefault();
      close();
    } else if (key === 'Enter' && shiftKey) {
      event.preventDefault();
      newer();
    }
  };

  const asked = query.trim() !== '';
  const none = total === 0;

  return (
    <ThreadPanel>
      <View style={styles.row}>
        <View style={styles.field}>
          <Search
            ref={field}
            label={t('chat.find.placeholder')}
            value={query}
            onChangeText={setQuery}
            onClearText={() => setQuery('')}
            onKeyPress={onKeyPress}
            onSubmitEditing={older}
            // Enter steps through the matches, so the field keeps the caret.
            submitBehavior="submit"
            blurOnSubmit={false}
            autoFocus
            returnKeyType="search"
          />
        </View>
        {asked ? (
          <View accessibilityLiveRegion="polite" aria-live="polite">
            <Muted>
              {none ? t('chat.find.none') : t('chat.find.count', { current: current + 1, total })}
            </Muted>
          </View>
        ) : null}
        <Button
          size="sm"
          appearance="plain"
          tone="neutral"
          iconOnly
          leadingIcon={RiArrowUpSLine}
          accessibilityLabel={t('chat.find.older')}
          disabled={none}
          onPress={older}
        />
        <Button
          size="sm"
          appearance="plain"
          tone="neutral"
          iconOnly
          leadingIcon={RiArrowDownSLine}
          accessibilityLabel={t('chat.find.newer')}
          disabled={none}
          onPress={newer}
        />
        <Button
          size="sm"
          appearance="plain"
          tone="neutral"
          iconOnly
          leadingIcon={RiCloseLine}
          accessibilityLabel={t('common.close')}
          onPress={close}
        />
      </View>
      {partial ? (
        <View style={styles.note}>
          <Muted>{t('chat.find.loadedOnly')}</Muted>
        </View>
      ) : null}
    </ThreadPanel>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  field: { flexGrow: 1, flexShrink: 1, flexBasis: '0%' },
  note: { paddingHorizontal: 4, paddingTop: 8 },
});
