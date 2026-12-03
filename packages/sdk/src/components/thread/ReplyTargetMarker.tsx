import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';
import { defineKeyframes, EASING, MotionView, type Play, timingOf } from '@oxy.so/bloom/motion';
import { useTheme } from '@oxy.so/bloom/theme';
import { StyleSheet } from 'react-native';

const pulse: Play = {
  id: 1,
  keyframes: defineKeyframes([
    { at: 0, opacity: 0, scaleY: 0.7 },
    { at: 0.22, opacity: 0.95, scaleY: 1 },
    { at: 0.63, opacity: 0.8, scaleY: 1 },
    { at: 1, opacity: 0, scaleY: 0.9 },
  ]),
  timing: timingOf({ duration: 1000, easing: EASING.ease }),
  fill: 'forwards',
  material: false,
  onEnd: undefined,
};

/** The accent marks the outer edge of the original. It never covers text or competes for focus. */
export function ReplyTargetMarker({ outgoing }: { outgoing: boolean }) {
  const reduced = usePrefersReducedMotion();
  const theme = useTheme();
  return (
    <MotionView
      testID="reply-target-highlight"
      pointerEvents="none"
      aria-hidden
      play={reduced ? undefined : pulse}
      style={[
        styles.mark,
        outgoing ? styles.outgoing : styles.incoming,
        { backgroundColor: theme.colors.primary },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  mark: { position: 'absolute', top: '50%', marginTop: -11, width: 3, height: 22, borderRadius: 2 },
  incoming: { start: -7 },
  outgoing: { end: -7 },
});
