import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import { defineKeyframes, EASING, MotionView, type Play, timingOf } from '@oxy.so/bloom/motion';
import { type ReactNode, useState } from 'react';
import { StyleSheet } from 'react-native';

const arrival: Play = {
  id: 1,
  keyframes: defineKeyframes([
    { at: 0, opacity: 0, translateY: 9, scale: 0.965 },
    { at: 1, opacity: 1, translateY: 0, scale: 1 },
  ]),
  timing: timingOf({ duration: 240, easing: EASING.outQuart }),
  fill: 'none',
  material: false,
  onEnd: undefined,
};

const styles = StyleSheet.create({ origin: { transformOrigin: 'left bottom' } });

/** Each delivered segment gets its own stable host. Later tokens never start its motion again. */
export function GemieBubbleArrival({
  order,
  testID,
  children,
}: {
  order: number;
  testID: string;
  children: ReactNode;
}) {
  const reduced = usePrefersReducedMotion();
  const [play] = useState<Play | undefined>(() => {
    if (order < 0 || reduced) return undefined;
    if (order === 0) return arrival;
    return { ...arrival, fill: 'backwards', timing: { ...arrival.timing, delay: order * 110 } };
  });
  if (!play) return children;
  return (
    <MotionView testID={testID} play={reduced ? undefined : play} style={styles.origin}>
      {children}
    </MotionView>
  );
}
