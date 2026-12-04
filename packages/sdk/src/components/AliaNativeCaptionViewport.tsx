import type { ReactNode } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { AliaCaptionViewport } from './AliaCaptionViewport';

// A horizontal native scroll container gives an unwrapped line its true intrinsic width.
// Only the translated ink moves. The outer mask stays on the physical button.
export function AliaNativeCaptionViewport({
  width,
  height,
  children,
}: {
  width: number;
  height: number;
  children: ReactNode;
}) {
  return (
    <AliaCaptionViewport width={width} height={height} rounded>
      <ScrollView
        horizontal
        scrollEnabled={false}
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        showsHorizontalScrollIndicator={false}
        removeClippedSubviews={false}
        importantForAccessibility="no-hide-descendants"
        contentContainerStyle={styles.line}
      >
        {children}
      </ScrollView>
    </AliaCaptionViewport>
  );
}

const styles = StyleSheet.create({
  line: { flexGrow: 1, alignItems: 'center', justifyContent: 'flex-start', direction: 'ltr' },
});
