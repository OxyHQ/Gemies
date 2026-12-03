import { useAiChatChromeInsets } from '@oxy.so/bloom/ai-chat';
import { Card, CardBody } from '@oxy.so/bloom/card';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

/**
 * A card floating over the top of the thread, in its 768 column: what the thread's search, its
 * find bar and its list of turns stand on. The card is the surface, so nothing on it paints one.
 *
 * It starts under the container's header, which floats over the content on a layer above it.
 */
export function ThreadPanel({ children }: { children: ReactNode }) {
  const insets = useAiChatChromeInsets();
  return (
    <View style={[styles.overlay, { top: insets?.top ?? 0 }]} pointerEvents="box-none">
      <View style={styles.column}>
        <Card elevation="m">
          <CardBody>{children}</CardBody>
        </Card>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    insetInline: 0,
    zIndex: 20,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  column: { width: '100%', maxWidth: 768, alignSelf: 'center' },
});
