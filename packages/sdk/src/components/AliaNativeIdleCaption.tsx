import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { I18nManager, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import {
  AliaButtonCaption as StillCaption,
  useReportCaptionWidth,
  type CaptionProps,
} from './AliaButtonCaption.shared';
import { CaptionInk } from './AliaCaptionInk';
import { aliaPromptHold, aliaPromptTravel } from './AliaCaptionInkView.generated';
import { AliaNativeCaptionViewport } from './AliaNativeCaptionViewport';

function PromptRail({ prompt, ...props }: CaptionProps & { prompt: string }) {
  const { width, height, maxPhraseWidth, onCaptionWidth, snapshotRef } = props;
  const [natural, setNatural] = useState(0);
  const offset = useSharedValue(0);
  const position = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }));
  const reportWidth = useReportCaptionWidth(onCaptionWidth);
  const since = useRef<number | undefined>(undefined);
  const done = useRef(false);
  const complete = useRef(props.onPromptRead);
  useLayoutEffect(() => {
    complete.current = props.onPromptRead;
  }, [props.onPromptRead]);
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    complete.current?.();
  }, []);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    if (nativeEvent.layout.width > 0) setNatural(nativeEvent.layout.width);
  }, []);
  const adaptive = maxPhraseWidth !== undefined && !!onCaptionWidth;
  const limit = adaptive ? maxPhraseWidth : width;

  useLayoutEffect(() => {
    if (!natural) return;
    reportWidth(natural);
    const route = aliaPromptTravel(limit, natural, height, adaptive, I18nManager.isRTL);
    const now = Date.now();
    const first = since.current === undefined;
    const from = first
      ? route.start
      : Math.min(
          Math.max(route.start, route.end),
          Math.max(Math.min(route.start, route.end), offset.value),
        );
    since.current ??= now;
    const elapsed = now - since.current;
    offset.value = from;
    if (done.current) return;
    const distance = Math.abs(route.end - from);
    const hold = route.fits
      ? Math.max(0, aliaPromptHold(prompt.length) - elapsed)
      : route.trailingHold;
    const end = withDelay(
      hold,
      withTiming(route.end, { duration: 0 }, (finished) => {
        if (finished) runOnJS(finish)();
      }),
    );
    offset.value =
      distance < 0.5
        ? end
        : withSequence(
            withDelay(
              Math.max(0, route.leadingHold - elapsed),
              withTiming(route.end, {
                duration: (distance * 1000) / route.speed,
                easing: Easing.linear,
              }),
            ),
            end,
          );
    return () => cancelAnimation(offset);
  }, [prompt, natural, limit, height, adaptive, reportWidth, finish, offset]);

  useLayoutEffect(() => {
    if (!snapshotRef || !natural) return;
    const capture = () => ({ text: prompt, prompt, scale: 1, offset: offset.value });
    snapshotRef.current = capture;
    return () => {
      if (snapshotRef.current === capture) snapshotRef.current = null;
    };
  }, [prompt, natural, offset, snapshotRef]);
  return (
    <View style={styles.page} pointerEvents="none" aria-hidden>
      <AliaNativeCaptionViewport width={width} height={height}>
        <Animated.View style={position}>
          <View onLayout={measure} style={{ opacity: natural ? 1 : 0 }}>
            <CaptionInk
              text={prompt}
              foreground={props.foreground}
              size={props.size}
              density={props.density}
            />
          </View>
        </Animated.View>
      </AliaNativeCaptionViewport>
    </View>
  );
}

export function AliaNativeIdleCaption(props: CaptionProps) {
  const prompt = props.prompt?.trim();
  return props.reduced || !prompt ? (
    <StillCaption {...props} />
  ) : (
    <PromptRail key={prompt} {...props} prompt={prompt} />
  );
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
