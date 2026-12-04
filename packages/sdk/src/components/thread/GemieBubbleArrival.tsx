import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import { defineKeyframes, EASING, MotionView, type Play, timingOf } from '@oxy.so/bloom/motion';
import { type ReactNode, useState } from 'react';
import { I18nManager, StyleSheet } from 'react-native';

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

const outgoing = (rtl: boolean): Play => ({
  ...arrival,
  keyframes: defineKeyframes([
    { at: 0, opacity: 0, translateX: rtl ? -5 : 5, translateY: 12, scale: 0.96 },
    { at: 1, opacity: 1, translateX: 0, translateY: 0, scale: 1 },
  ]),
  timing: timingOf({ duration: 185, easing: EASING.outQuart }),
});
const outgoingLeft = outgoing(true);
const outgoingRight = outgoing(false);
const styles = StyleSheet.create({
  left: { transformOrigin: 'left bottom' },
  right: { transformOrigin: 'right bottom' },
});

/** Each delivered segment gets its own stable host. Later tokens never start its motion again. */
export function GemieBubbleArrival({
  order,
  direction = 'incoming',
  testID,
  children,
}: {
  order: number;
  direction?: 'incoming' | 'outgoing';
  testID: string;
  children: ReactNode;
}) {
  const reduced = usePrefersReducedMotion();
  const [play] = useState<Play | undefined>(() => {
    if (order < 0 || reduced) return undefined;
    if (direction === 'outgoing') return I18nManager.isRTL ? outgoingLeft : outgoingRight;
    if (order === 0) return arrival;
    return { ...arrival, fill: 'backwards', timing: { ...arrival.timing, delay: order * 110 } };
  });
  if (!play) return children;
  return (
    <MotionView
      testID={testID}
      play={reduced ? undefined : play}
      style={(direction === 'outgoing') !== I18nManager.isRTL ? styles.right : styles.left}
    >
      {children}
    </MotionView>
  );
}
