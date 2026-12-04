import { CaptionInk } from './AliaCaptionInk';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  type ExitAnimationsValues,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import {
  AliaButtonCaption as StillCaption,
  AliaCaptionLabel as StillLabel,
  CAPTION_SPEAKER_EXIT_MS,
  CAPTION_SPEAKER_ENTRY_MS,
  useCaptionHandoff,
  useReportCaptionWidth,
  useVoicePhrases,
  type AliaButtonLayout,
  type AliaCaptionMotion,
  type CaptionProps,
  type LabelProps,
} from './AliaButtonCaption.shared';
import { AliaNativeCaptionViewport } from './AliaNativeCaptionViewport';

type InkMeasurement = { text: string; width: number };
type InkProps = AliaButtonLayout & { text: string; foreground: string };
const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  measuring: { height: 0, opacity: 0 },
});

interface Stop {
  x: number;
  duration: number;
  hold: number;
  ease: 'entry' | 'paced' | 'linear';
}

/** Coordinates are relative to the native viewport. Continuing from the actual
 * offset lets a corrected/extended partial keep the first words already read. */
export function nativeCaptionJourney(
  current: number | undefined,
  viewport: number,
  natural: number,
  height: number,
  mode: AliaCaptionMotion,
) {
  const inset = Math.min(viewport / 6, Math.max(4, Math.round(height * 0.19)));
  const fits = natural <= viewport;
  const landing = fits ? (viewport - natural) / 2 : inset;
  const end = fits ? landing : viewport - natural - inset;
  const from = current ?? viewport;
  const start = Math.min(landing, Math.max(end, from));
  const stops: Stop[] = [];
  if (Math.abs(from - start) > 0.5) {
    stops.push({
      x: start,
      duration: CAPTION_SPEAKER_ENTRY_MS,
      hold: from > landing ? 420 : 0,
      ease: 'entry',
    });
  }
  const speed = Math.max(1, height * (mode === 'paced' ? 3.65 : 1.72));
  const step = Math.max(1, (viewport - 2 * inset) * 0.72);
  let x = start;
  // Keep the number of holds bounded on exceptionally narrow accessibility layouts.
  const sections = mode === 'paced' ? Math.min(16, Math.ceil((start - end) / step)) : 1;
  for (let i = 1; i <= sections && x - end > 0.5; i++) {
    const next = start + ((end - start) * i) / sections;
    stops.push({
      x: next,
      duration: Math.max(24, ((x - next) * 1000) / speed),
      hold: i < sections ? 720 : 0,
      ease: mode === 'paced' ? 'paced' : 'linear',
    });
    x = next;
  }
  return { from, end, stops };
}

function Rail({
  width,
  height,
  text,
  foreground,
  size,
  density,
  snapshotRef,
  onRead,
  onWidth,
  motion,
  read,
  previousTail,
  preparedInk,
  maxPhraseWidth,
  departing,
  finishDeparture,
}: InkProps & {
  width: number;
  height: number;
  motion: AliaCaptionMotion;
  read: boolean;
  onRead?: () => void;
  onWidth: NonNullable<CaptionProps['onCaptionWidth']>;
  snapshotRef?: CaptionProps['snapshotRef'];
  previousTail: RefObject<number | undefined>;
  preparedInk: RefObject<InkMeasurement | undefined>;
  maxPhraseWidth?: number;
  departing: boolean;
  finishDeparture: () => void;
}) {
  const viewport = Math.max(1, width);
  // The host may animate its own width. Clip to its true bounds immediately,
  // but only retarget the text once the new reading area has settled.
  const [readingWidth, setReadingWidth] = useState(viewport);
  useEffect(() => {
    if (maxPhraseWidth !== undefined || Math.abs(viewport - readingWidth) < 0.5) return;
    const timer = setTimeout(() => setReadingWidth(viewport), 75);
    return () => clearTimeout(timer);
  }, [viewport, readingWidth, maxPhraseWidth]);

  const [measured, setMeasured] = useState<InkMeasurement | undefined>(() =>
    preparedInk.current?.text === text ? preparedInk.current : undefined,
  );
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const measuredWidth = event.nativeEvent.layout.width;
      if (!Number.isFinite(measuredWidth) || measuredWidth <= 0) return;
      setMeasured((prev) =>
        prev?.text === text && prev.width === measuredWidth ? prev : { text, width: measuredWidth },
      );
    },
    [text],
  );
  const enteringSpeaker = useRef(preparedInk.current?.text === text);
  useLayoutEffect(() => {
    if (enteringSpeaker.current) preparedInk.current = undefined;
  }, [preparedInk]);
  const targetWidth =
    maxPhraseWidth === undefined || !measured
      ? readingWidth
      : Math.min(
          maxPhraseWidth,
          Math.max(height, measured.width + 2 * Math.max(6, Math.round(height * 0.22))),
        );
  const offset = useSharedValue(viewport);
  const opacity = useSharedValue(enteringSpeaker.current ? 0.78 : 1);
  const animated = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.value }],
    opacity: opacity.value,
  }));
  const currentWidth = useRef(viewport);
  useLayoutEffect(() => {
    currentWidth.current = viewport;
  }, [viewport]);
  const started = useRef(false);
  const natural = useRef(0);
  const leavingSpeaker = useRef(false);
  useLayoutEffect(
    () => () => {
      previousTail.current =
        started.current && !leavingSpeaker.current ? offset.value + natural.current : undefined;
    },
    [offset, previousTail],
  );
  const sequence = useRef(0);
  const readCallback = useRef(onRead);
  const handoffCallback = useRef(finishDeparture);
  useLayoutEffect(() => {
    readCallback.current = onRead;
    handoffCallback.current = finishDeparture;
  }, [onRead, finishDeparture]);
  const complete = useCallback((id: number) => {
    if (sequence.current !== id) return;
    if (leavingSpeaker.current) handoffCallback.current();
    else readCallback.current?.();
  }, []);

  useLayoutEffect(() => {
    if (departing || !measured || measured.text !== text) return;
    onWidth(measured.width);
    natural.current = measured.width;
    const tail = previousTail.current;
    const first = !started.current;
    const entry = enteringSpeaker.current
      ? currentWidth.current - Math.min(height * 0.33, measured.width)
      : tail === undefined
        ? undefined
        : Math.min(targetWidth, Math.max(0, tail + 5));
    const journey = nativeCaptionJourney(
      started.current ? offset.value : entry,
      targetWidth,
      measured.width,
      height,
      motion,
    );
    if (first && enteringSpeaker.current) {
      opacity.value = withTiming(1, {
        duration: CAPTION_SPEAKER_ENTRY_MS,
        easing: Easing.bezier(0.18, 0.72, 0.26, 1),
      });
    }
    started.current = true;
    const id = ++sequence.current;
    if (read) {
      offset.value = journey.end;
      return;
    }
    offset.value = journey.from;
    const steps: number[] = [];
    for (const stop of journey.stops) {
      steps.push(
        withTiming(stop.x, {
          duration: stop.duration,
          easing:
            stop.ease === 'entry'
              ? Easing.bezier(0.18, 0.72, 0.26, 1)
              : stop.ease === 'paced'
                ? Easing.inOut(Easing.quad)
                : Easing.linear,
        }),
      );
      if (stop.hold) steps.push(withDelay(stop.hold, withTiming(stop.x, { duration: 0 })));
    }
    const finish = withDelay(
      550 + Math.min(540, text.length * 16),
      withTiming(journey.end, { duration: 0 }, (finished) => {
        if (finished) runOnJS(complete)(id);
      }),
    );
    offset.value = withSequence(...steps, finish);
    return () => {
      sequence.current++;
      cancelAnimation(offset);
    };
  }, [
    text,
    measured,
    read,
    targetWidth,
    height,
    motion,
    complete,
    offset,
    opacity,
    onWidth,
    previousTail,
    departing,
  ]);

  useLayoutEffect(() => {
    leavingSpeaker.current = departing;
    if (!departing) return;
    onWidth('handoff');
    const id = ++sequence.current;
    if (!started.current) {
      complete(id);
      return;
    }
    // Fade the old ink as it moves left. Its colour persists until the last
    // painted frame, then the already measured incoming line can enter.
    const timing = { duration: CAPTION_SPEAKER_EXIT_MS, easing: Easing.bezier(0.35, 0, 0.7, 1) };
    const end = Math.max(-natural.current - 1, offset.value - currentWidth.current * 0.55);
    offset.value = withTiming(end, timing);
    // A little ink stays visible until React swaps speakers, including on dark surfaces.
    opacity.value = withTiming(0.25, timing, (finished) => {
      if (finished) runOnJS(complete)(id);
    });
    return () => {
      sequence.current++;
      cancelAnimation(offset);
      cancelAnimation(opacity);
    };
  }, [departing, onWidth, offset, opacity, complete]);

  useLayoutEffect(() => {
    if (!snapshotRef || !measured) return;
    const capture = () => ({ text, scale: 1, offset: offset.value, opacity: opacity.value });
    snapshotRef.current = capture;
    return () => {
      if (snapshotRef.current === capture) snapshotRef.current = null;
    };
  }, [snapshotRef, text, measured, offset, opacity]);

  // Only the ink exits. Moving its clip would cut letters off inside the capsule.
  const leave = useCallback(
    ({ currentWidth }: ExitAnimationsValues) => {
      'worklet';
      const travel = Math.max(0, offset.value + currentWidth + 1);
      return {
        initialValues: { transform: [{ translateX: 0 }] },
        animations: {
          transform: [
            {
              translateX: withTiming(-travel, {
                duration: 240,
                easing: Easing.inOut(Easing.quad),
              }),
            },
          ],
        },
      };
    },
    [offset],
  );

  return (
    <Animated.View
      style={{ opacity: measured ? 1 : 0 }}
      exiting={departing ? undefined : leave}
      pointerEvents="none"
      aria-hidden
    >
      <Animated.View style={animated}>
        <View key={text} onLayout={onLayout}>
          <CaptionInk text={text} foreground={foreground} size={size} density={density} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}

function MovingVoiceCaption(props: CaptionProps) {
  const { phrase, markRead } = useVoicePhrases(props);
  const { visible, departing, finishDeparture } = useCaptionHandoff(phrase, props.onCaptionSpeaker);
  const reportWidth = useReportCaptionWidth(props.onCaptionWidth);
  const previousTail = useRef<number | undefined>(undefined);
  const preparedInk = useRef<InkMeasurement | undefined>(undefined);
  useLayoutEffect(() => {
    if (!visible) {
      previousTail.current = undefined;
      reportWidth(undefined);
    }
  }, [visible, reportWidth]);
  return (
    <View style={styles.page} pointerEvents="none" aria-hidden>
      <AliaNativeCaptionViewport width={Math.max(1, props.width)} height={props.height}>
        {visible && (
          <Rail
            key={JSON.stringify([visible.turn, visible.start])}
            {...props}
            text={visible.text}
            read={visible.read}
            motion={props.captionMotion ?? 'paced'}
            onRead={visible === phrase && !departing ? markRead : undefined}
            departing={departing}
            finishDeparture={finishDeparture}
            onWidth={reportWidth}
            previousTail={previousTail}
            preparedInk={preparedInk}
          />
        )}
        {departing && phrase && (
          <View pointerEvents="none" aria-hidden style={styles.measuring}>
            <View
              key={phrase.text}
              onLayout={(event) => {
                const width = event.nativeEvent.layout.width;
                if (width > 0) preparedInk.current = { text: phrase.text, width };
              }}
            >
              <CaptionInk {...props} text={phrase.text} />
            </View>
          </View>
        )}
      </AliaNativeCaptionViewport>
      {!visible && <StillLabel {...props} text={props.label} />}
    </View>
  );
}

export function AliaNativeVoiceCaption(props: CaptionProps) {
  return props.reduced ? <StillCaption {...props} /> : <MovingVoiceCaption {...props} />;
}

/** Freeze the moving native text at the same offset as the pressed button. */
export function AliaNativeCaptionLabel(props: LabelProps) {
  const snapshot = props.staticSnapshot;
  if (snapshot?.offset === undefined) return <StillLabel {...props} />;
  return (
    <View pointerEvents="none" aria-hidden style={styles.page}>
      <AliaNativeCaptionViewport width={Math.max(1, props.width)} height={props.height}>
        <View style={{ transform: [{ translateX: snapshot.offset }], opacity: snapshot.opacity }}>
          <CaptionInk {...props} text={snapshot.text} />
        </View>
      </AliaNativeCaptionViewport>
    </View>
  );
}
