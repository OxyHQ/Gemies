import { useTranslation } from '@/shared/i18n/use-translation';
import { useColorScheme } from '@/shared/platform/useColorScheme';
import { GemieAvatar, AmbientField, PARALLAX_DURATION, PARALLAX_EASE } from '@gemies/sdk';
import { Button } from '@oxy.so/bloom/button';
import { useWindowBreakpoint } from '@oxy.so/bloom/hooks';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { fontFamilyStyle, Text } from '@oxy.so/bloom/typography';
import { useAuth } from '@oxy.so/services/ui/client';
import { useScreenOnShow } from '@/shared/platform/use-screen-on-show';
import { GemiesWelcomeArt } from '@/shared/ui/gemies-welcome-art';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Platform,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type PointerEvent,
} from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

/** Milliseconds between revealed characters of the headline. */
const TYPE_INTERVAL = 55;

/** The `ease-out` every entrance transition uses. */
const EASE_OUT = Easing.bezier(0, 0, 0.58, 1);
/** The body reveal curve. */
const EASE_REVEAL = Easing.bezier(0.22, 1, 0.36, 1);
/** The exit curve: everything falls upward and out, accelerating. */
const EASE_FALL = Easing.bezier(0.5, 0, 0.75, 0);

/**
 * The exit is staggered bottom-up — the call to action leaves first and the
 * mark last, so the eye is drawn up and off the screen.
 */
const FALL_CTA = { duration: 420, delay: 0 };
const FALL_SUB = { duration: 420, delay: 60 };
const FALL_HEADLINE = { duration: 460, delay: 120 };
const FALL_MARK = { duration: 460, delay: 180 };
/** How far each element travels as it goes. */
const FALL_DISTANCE = -22;

/** The blinking caret that trails the headline while it types itself out. */
function Caret({ done }: { done: boolean }) {
  const styles = useStyles();
  const wide = useWide();
  const blink = useSharedValue(1);

  useEffect(() => {
    blink.value = withRepeat(withTiming(0, { duration: 520 }), -1, true);
  }, [blink]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: done ? withTiming(0, { duration: 200 }) : blink.value,
  }));

  return <Animated.View style={[styles.caret, wide && styles.wideCaret, animatedStyle]} />;
}

/**
 * The first-run intro: the ambient field, the mark, a headline that types
 * itself, and the two ways out. It fills its parent and dismisses itself —
 * `onExitStart` fires the moment it begins leaving, so whatever sits behind it
 * can rise into view, and `onDismissed` once the exit has finished playing, so
 * the parent can unmount it.
 */
/**
 * The two halves the chat container places: its `background` slot takes the
 * ambient field, its content area the words and the buttons. The intro draws
 * no surface of its own; the container is the surface.
 */
export interface WelcomeIntroSlots {
  background: ReactNode;
  content: ReactNode;
}

/**
 * Whose intro it is. `gemies` is the Gemies home's (its mark and its words, and no way past it
 * without an account: every gemie belongs to somebody); `alia` is a new chat with Alia's, which
 * can be tried signed out.
 */
export type WelcomeIntroBrand = 'alia' | 'gemies';

const INTRO_COPY = {
  alia: 'welcome.intro',
  gemies: 'welcome.gemiesIntro',
} as const;

export function WelcomeIntro({
  brand = 'alia',
  still = false,
  onExitStart,
  onDismissed,
  children,
}: {
  brand?: WelcomeIntroBrand;
  /**
   * Drawn whole from the first frame, with no entrance, and as tall as the window: the top of a page
   * that goes on below it, and that was in view before the app was.
   */
  still?: boolean;
  onExitStart?: () => void;
  onDismissed: () => void;
  children: (slots: WelcomeIntroSlots) => ReactNode;
}) {
  const styles = useStyles();
  const wide = useWide();
  const { t } = useTranslation();
  const { isDarkColorScheme } = useColorScheme();
  const { signIn } = useAuth();
  // A route pushed over the intro keeps it mounted; its field stops meanwhile.
  const onShow = useScreenOnShow();

  const copy = INTRO_COPY[brand];
  const headline = t(`${copy}.headline`);
  const [typed, setTyped] = useState(still ? headline.length : 0);
  const { height: windowHeight } = useWindowDimensions();
  const entered = still ? 1 : 0;
  const [exiting, setExiting] = useState(false);
  const [bodyHeight, setBodyHeight] = useState(0);
  const [stage, setStage] = useState({ width: 0, height: 0 });

  const pointerX = useSharedValue(0);
  const pointerY = useSharedValue(0);

  // Entrance drivers — each element has its own duration and delay.
  const headlineIn = useSharedValue(entered);
  const reveal = useSharedValue(entered);
  const subtitleIn = useSharedValue(entered);
  const ctaIn = useSharedValue(entered);
  // Exit drivers, 0 at rest and 1 once the element has fallen.
  const markFall = useSharedValue(0);
  const headlineFall = useSharedValue(0);
  const subtitleFall = useSharedValue(0);
  const ctaFall = useSharedValue(0);

  useEffect(() => {
    if (still) return;
    headlineIn.value = withTiming(1, { duration: 500, easing: EASE_OUT });
    reveal.value = withTiming(1, { duration: 800, easing: EASE_REVEAL });
    subtitleIn.value = withDelay(400, withTiming(1, { duration: 500, easing: EASE_OUT }));
    ctaIn.value = withDelay(700, withTiming(1, { duration: 400, easing: EASE_OUT }));
  }, [still, headlineIn, reveal, subtitleIn, ctaIn]);

  // Reveal the headline one character at a time; the interval clears itself
  // once the whole string is out.
  useEffect(() => {
    if (still) {
      setTyped(headline.length);
      return;
    }
    setTyped(0);
    const id = setInterval(() => {
      setTyped((n) => {
        if (n >= headline.length) {
          clearInterval(id);
          return n;
        }
        return n + 1;
      });
    }, TYPE_INTERVAL);
    return () => clearInterval(id);
  }, [still, headline]);

  const startExit = () => {
    if (exiting) return;
    // Recorded the moment the exit begins, so a reload mid-animation does not
    // replay the intro.
    setExiting(true);
    onExitStart?.();

    ctaFall.value = withDelay(
      FALL_CTA.delay,
      withTiming(1, { duration: FALL_CTA.duration, easing: EASE_FALL }),
    );
    subtitleFall.value = withDelay(
      FALL_SUB.delay,
      withTiming(1, { duration: FALL_SUB.duration, easing: EASE_FALL }),
    );
    headlineFall.value = withDelay(
      FALL_HEADLINE.delay,
      withTiming(1, { duration: FALL_HEADLINE.duration, easing: EASE_FALL }),
    );
    // The mark is last out, so its completion is the end of the whole exit.
    markFall.value = withDelay(
      FALL_MARK.delay,
      withTiming(1, { duration: FALL_MARK.duration, easing: EASE_FALL }, (finished) => {
        if (finished) runOnJS(onDismissed)();
      }),
    );
  };

  const handleGetStarted = () => {
    signIn()
      .then(startExit)
      .catch(() => {
        // Dialog dismissed without signing in — the intro stays put.
      });
  };

  const markStyle = useAnimatedStyle(() => ({
    opacity: headlineIn.value * (1 - markFall.value),
    transform: [
      {
        translateY: (1 - headlineIn.value) * 10 + markFall.value * FALL_DISTANCE,
      },
      { scale: (0.97 + headlineIn.value * 0.03) * (1 - markFall.value * 0.03) },
    ],
  }));

  const headlineStyle = useAnimatedStyle(() => ({
    opacity: headlineIn.value * (1 - headlineFall.value),
    transform: [
      {
        translateY: (1 - headlineIn.value) * 10 + headlineFall.value * FALL_DISTANCE,
      },
      {
        scale: (0.97 + headlineIn.value * 0.03) * (1 - headlineFall.value * 0.03),
      },
    ],
  }));

  // The body reveal: the measured height scaled by the driver, clipped by the
  // wrapper — the same shape as animating a row from zero to its content.
  const revealStyle = useAnimatedStyle(() => ({
    height: bodyHeight ? bodyHeight * reveal.value : undefined,
  }));

  const subtitleStyle = useAnimatedStyle(() => ({
    opacity: subtitleIn.value * (1 - subtitleFall.value),
    transform: [
      {
        translateY: (1 - subtitleIn.value) * 10 + subtitleFall.value * FALL_DISTANCE,
      },
      { scale: 1 - subtitleFall.value * 0.03 },
    ],
  }));

  const ctaStyle = useAnimatedStyle(() => ({
    opacity: ctaIn.value * (1 - ctaFall.value),
    transform: [
      { translateY: (1 - ctaIn.value) * 10 + ctaFall.value * FALL_DISTANCE },
      { scale: 1 - ctaFall.value * 0.03 },
    ],
  }));

  const handleStageLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setStage({ width, height });
  };

  const handleBodyLayout = (event: LayoutChangeEvent) => {
    setBodyHeight(event.nativeEvent.layout.height);
  };

  // Web only: a mouse has a position, a finger tapping does not — wiring this
  // on native would jerk the field on every touch.
  const handlePointerMove =
    Platform.OS === 'web'
      ? (event: PointerEvent) => {
          if (!stage.width || !stage.height) return;
          const { offsetX, offsetY } = event.nativeEvent;
          pointerX.value = withTiming((offsetX / stage.width) * 2 - 1, {
            duration: PARALLAX_DURATION,
            easing: PARALLAX_EASE,
          });
          pointerY.value = withTiming((offsetY / stage.height) * 2 - 1, {
            duration: PARALLAX_DURATION,
            easing: PARALLAX_EASE,
          });
        }
      : undefined;

  const background = (
    <AmbientField
      entrance
      exiting={exiting}
      isDarkMode={isDarkColorScheme}
      pointerX={pointerX}
      pointerY={pointerY}
      paused={!onShow}
    />
  );

  const content = (
    <View
      style={[styles.stage, still && [styles.pageStage, { minHeight: windowHeight - 140 }]]}
      onLayout={handleStageLayout}
      onPointerMove={handlePointerMove}
    >
      <View style={styles.column}>
        <Animated.View style={styles.lead}>
          <Animated.View style={markStyle}>
            {brand === 'gemies' ? (
              <GemiesWelcomeArt size={stage.width >= 768 ? 240 : 180} />
            ) : (
              <GemieAvatar size={40} interactive />
            )}
          </Animated.View>
          <Animated.View accessibilityLabel={headline} style={[styles.headlineRow, headlineStyle]}>
            {/* Typeface matches the chat greeting in the SDK's
                GemieWelcomeMessage: the display face a title this size takes. */}
            <Text
              role="heading"
              aria-level={1}
              style={[styles.headline, wide && styles.wideHeadline]}
            >
              {headline.slice(0, typed)}
            </Text>
            {still ? null : <Caret done={typed >= headline.length} />}
          </Animated.View>
        </Animated.View>

        <Animated.View style={[styles.reveal, revealStyle]}>
          <View style={styles.body} onLayout={handleBodyLayout}>
            <Animated.View style={subtitleStyle}>
              <Text
                style={
                  brand === 'gemies'
                    ? [styles.gemiesSubtitle, wide && styles.wideGemiesSubtitle]
                    : styles.subtitle
                }
              >
                {t(`${copy}.subtitle`)}
              </Text>
            </Animated.View>

            <Animated.View style={[styles.actions, ctaStyle]}>
              <Button tone="action" onPress={handleGetStarted}>
                {t(`${copy}.cta`)}
              </Button>
              {brand === 'alia' ? (
                <Button tone="neutral" appearance="plain" size="sm" onPress={startExit}>
                  {t('welcome.intro.skip')}
                </Button>
              ) : null}
            </Animated.View>
          </View>
        </Animated.View>
      </View>
    </View>
  );

  return <>{children({ background, content })}</>;
}

/** Whether the window is at Bloom's `md` breakpoint or wider, where the headline grows. */
function useWide(): boolean {
  const tier = useWindowBreakpoint();
  return tier !== 'base' && tier !== 'sm';
}

const useStyles = createTokenStyles((t) => ({
  stage: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingVertical: 24,
  },
  // Above the page's text, not squeezed by it.
  pageStage: { flexShrink: 0, flexBasis: 'auto' },
  column: { width: '100%', maxWidth: 640, alignItems: 'center', gap: 12 },
  lead: { maxWidth: 560, alignItems: 'center', gap: 16 },
  headlineRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  // A title this size is set in the display face, as Bloom's Text set a `text-4xl` class.
  headline: {
    ...fontFamilyStyle('display'),
    textAlign: 'center',
    fontSize: 36,
    lineHeight: 40,
    fontWeight: '300',
    color: t.foreground,
  },
  wideHeadline: { fontSize: 48, lineHeight: 48 },
  caret: {
    marginLeft: 1,
    height: 32,
    width: 2,
    alignSelf: 'center',
    backgroundColor: t.foreground,
  },
  wideCaret: { height: 40 },
  reveal: { width: '100%', overflow: 'hidden' },
  body: { width: '100%', alignItems: 'center', gap: 24 },
  gemiesSubtitle: {
    maxWidth: 560,
    textAlign: 'center',
    fontSize: 18,
    lineHeight: 28,
    color: t.mutedForeground,
  },
  wideGemiesSubtitle: { fontSize: 20, lineHeight: 28 },
  subtitle: { maxWidth: 520, textAlign: 'center', color: t.mutedForeground },
  actions: { alignItems: 'center', gap: 8 },
}));
