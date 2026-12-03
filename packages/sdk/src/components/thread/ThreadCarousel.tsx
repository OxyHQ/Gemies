import { Carousel, CarouselItem, type CarouselProps } from '@oxy.so/bloom/carousel';
import { useTouchInput } from '@oxy.so/bloom/hooks';
import { type ReactNode, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { type BubblePart, useMessageSelectionContext } from './message-selection-context';
import { threadReadingInset } from './thread-reading-layout';

/** The track occupies the transcript viewport; only its resting cards observe the reading gutter. */
export function ThreadCarousel({
  accessibilityLabel,
  testID,
  gap = 8,
  slides,
  cardWidth,
}: Pick<CarouselProps, 'accessibilityLabel' | 'testID' | 'gap'> & {
  slides: readonly { key: string; content: ReactNode }[];
  cardWidth: number;
}) {
  const touch = useTouchInput();
  const [width, setWidth] = useState(0);
  const inset = threadReadingInset(width);
  const slideWidth = width ? Math.min(cardWidth, Math.max(1, width - 2 * inset)) : cardWidth;
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Carousel
        accessibilityLabel={accessibilityLabel}
        arrowsPlacement="overlay"
        inset={inset}
        gap={gap}
        showArrows={!touch}
        hideUnavailableArrows
        showDots={false}
        testID={testID}
      >
        {slides.map(({ key, content }) => (
          <CarouselItem key={key} width={slideWidth}>
            {content}
          </CarouselItem>
        ))}
      </Carousel>
    </View>
  );
}

/** Cards and their message share one selection control even though the card track spans the panel. */
export function MessageRail({ part, children }: { part?: BubblePart; children: ReactNode }) {
  const selection = useMessageSelectionContext();
  const selecting = !!selection?.parts.size;
  return (
    <View style={styles.rail}>
      <View
        pointerEvents={selecting ? 'none' : undefined}
        aria-hidden={selecting || undefined}
        accessibilityElementsHidden={selecting}
        importantForAccessibility={selecting ? 'no-hide-descendants' : undefined}
        {...(selecting && Platform.OS === 'web' ? { inert: true } : {})}
      >
        {children}
      </View>
      {selecting && selection && part ? (
        <Pressable
          accessible={false}
          aria-hidden
          focusable={false}
          tabIndex={-1}
          style={StyleSheet.absoluteFill}
          onPress={() => selection.toggle(part)}
        />
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({ rail: { width: '100%', marginTop: 12 } });
