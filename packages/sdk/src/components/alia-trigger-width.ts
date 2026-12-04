import { Button, type ButtonProps } from '@oxy.so/bloom/button';
import {
  useLayoutEffect,
  useRef,
  type ComponentRef,
  type ComponentType,
  type RefAttributes,
  type RefObject,
} from 'react';
import Animated, {
  Easing,
  type AnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

export const AliaTriggerButton: ComponentType<
  AnimatedProps<ButtonProps> & RefAttributes<ComponentRef<typeof Button>>
> = Animated.createAnimatedComponent(Button);
const VOICE_WIDTH_MS = 240;
const easing = Easing.bezier(0.45, 0, 0.55, 1);

/** Animate the real hit area. An absent width leaves the ordinary Bloom label in charge. */
export function useTriggerWidth(
  _host: RefObject<ComponentRef<typeof Button> | null>,
  target: number | undefined,
  immediate: boolean,
  measuredWidth: number,
) {
  const animatedWidth = useSharedValue(0);
  const compact = useRef(0);
  const painted = useRef(0);
  const lastTarget = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    painted.current = measuredWidth;
  }, [measuredWidth]);
  useLayoutEffect(() => {
    if (target === undefined && lastTarget.current === undefined) {
      if (immediate) animatedWidth.value = 0;
      return;
    }
    if (lastTarget.current === undefined) compact.current = painted.current;
    lastTarget.current = target;
    if (immediate || !compact.current) {
      animatedWidth.value = target ?? 0;
      return;
    }
    animatedWidth.value = painted.current;
    const release = target === undefined;
    animatedWidth.value = withTiming(
      target ?? compact.current,
      { duration: VOICE_WIDTH_MS, easing },
      (finished) => {
        if (finished && release) animatedWidth.value = 0;
      },
    );
  }, [animatedWidth, target, immediate]);
  return useAnimatedStyle(() => ({ width: animatedWidth.value || undefined }));
}
