import type { ButtonProps } from '@oxy.so/bloom/button';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { CaptionInk } from './AliaCaptionInk';
import type { AliaVoiceCaption } from '../hooks/useAliaVoicePresentation';

export type AliaButtonLayout = Pick<ButtonProps, 'size' | 'density'>;
const enter = FadeIn.duration(170).delay(90);
const leave = FadeOut.duration(120);

export type AliaCaptionMotion = 'continuous' | 'paced';
export const CAPTION_SPEAKER_EXIT_MS = 140;
export const CAPTION_SPEAKER_ENTRY_MS = 180;
export type CaptionWidth = number | 'handoff' | undefined;
export interface AliaCaptionSnapshot {
  /** Full contextual suggestion belonging to the visible idle text. */
  prompt?: string;
  focus?: { maskPosition: string; haze: number; opacity: number };
  offset?: number;
  opacity?: number;
  outgoing?: { text: string; offset: number; scale?: number };
  text: string;
  scale: number;
}

interface CaptionOptions {
  isFinal?: boolean;
}

export function completedWords(text: string, { isFinal }: CaptionOptions) {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  if (isFinal === false && !/(?:\s|[.,!?…:;。！？][”’»"')\]]*)$/u.test(text)) words.pop();
  return words;
}

// An estimate chooses a reading group. The renderer measures its actual type
// before painting, including for long words, custom fonts and accessibility sizes.
function emWidth(word: string) {
  let ems = 0;
  for (const c of word) {
    if (/[ilI.,!'’·]/u.test(c)) ems += 0.3;
    else if (/[MW@%]/u.test(c) || (c.codePointAt(0) ?? 0) > 0x2ff) ems += 1;
    else ems += 0.59;
  }
  return ems;
}

interface PhraseBoundary {
  start: number;
  end: number;
  text: string;
}

const clauseEnd = /[.,;:!?…—。！？][”’»"')\]]*$/u;
const joinsNextWord =
  /^(?:the|a|an|my|your|our|to|of|on|in|for|with|along|el|la|los|las|un|una|unos|unas|mi|tu|su|de|del|en|por|para|con|al)$/iu;

// Voice uses short clauses. Idle prompts only need the width limit.
export function captionPhrase(
  words: string[],
  start: number,
  capacity: number,
  speaker?: string,
  moving = false,
): PhraseBoundary {
  const voice = speaker !== undefined;
  const prefix = speaker && start === 0 ? `${speaker} · ` : '';
  let end = start;
  let width = emWidth(prefix);
  while (end < words.length && (!voice || end - start < (moving ? 12 : 5))) {
    const word = words[end];
    if (word === undefined) break;
    const next = width + (end === start ? 0 : 0.32) + emWidth(word);
    if (end > start && ((!moving && next > capacity) || (voice && /^[¿¡]/u.test(word)))) break;
    width = next;
    end++;
    if (voice && clauseEnd.test(word)) break;
  }
  if (
    voice &&
    !moving &&
    end < words.length &&
    !/^[¿¡]/u.test(words[end] ?? '') &&
    !clauseEnd.test(words[end - 1] ?? '')
  ) {
    // When we can see the next beat, avoid stranding a final noun or ending
    // with an article, e.g. “walk” / “along the river” and “visitar” / “el mercado”.
    if (end - start > 2 && clauseEnd.test(words[end] ?? '')) end--;
    while (end - start > 1 && joinsNextWord.test(words[end - 1] ?? '')) end--;
  }
  return { start, end, text: prefix + words.slice(start, end).join(' ') };
}

/** Keep the pending turns in order while the last reading group finishes. */
export function useVoiceCaptionQueue(voice: boolean, caption?: AliaVoiceCaption) {
  const [turns, setTurns] = useState<AliaVoiceCaption[]>(() => (voice && caption ? [caption] : []));
  useEffect(() => {
    if (!voice) {
      setTurns((q) => (q.length ? [] : q));
      return;
    }
    if (!caption) return;
    setTurns((queue) => {
      const index = queue.findIndex((item) => item.id === caption.id && item.role === caption.role);
      if (index < 0) return [...queue, caption];
      const prior = queue[index];
      if (prior?.text === caption.text && prior.isFinal === caption.isFinal) return queue;
      const updated = queue.slice();
      updated[index] = caption;
      return updated;
    });
  }, [voice, caption]);
  const advance = useCallback(() => setTurns((q) => (q.length > 1 ? q.slice(1) : q)), []);
  return { turn: turns[0], waiting: turns.length > 1, advance };
}

type Speaker = AliaVoiceCaption['role'];
type ReadingPhrase = PhraseBoundary & { turn: string; role: Speaker; read: boolean };

/** Keep the words on screen stable while the transcript grows. A correction to
 * already-visible words resumes at the edit; a narrower host replans unread words. */
export function useVoicePhrases({
  voice,
  caption,
  userLabel,
  width,
  height,
  reduced,
  maxPhraseWidth = width,
}: CaptionProps) {
  const { turn, waiting, advance } = useVoiceCaptionQueue(voice, caption);
  const moving = !reduced;
  const final = turn?.isFinal !== false;
  const words = useMemo(
    () => completedWords(turn?.text ?? '', { isFinal: turn?.isFinal }),
    [turn?.text, turn?.isFinal],
  );
  const id = turn && JSON.stringify([turn.role, turn.id]);
  const role = turn?.role ?? 'assistant';
  const speaker = role === 'user' ? userLabel : '';
  const capacity =
    (maxPhraseWidth - 2 * Math.max(6, Math.round(height * 0.16))) / Math.max(10, height * 0.35);
  const priorWords = useRef<string[]>([]);
  const [phrase, setPhrase] = useState<ReadingPhrase>();
  useLayoutEffect(() => {
    const previous = priorWords.current;
    priorWords.current = words;
    if (!id || !words.length) {
      if (phrase && (!id || phrase.turn === id)) setPhrase(undefined);
      if (waiting) advance();
      return;
    }
    const next = (start: number) => captionPhrase(words, start, capacity, speaker, moving);
    const show = (start: number, force = false) => {
      const part = next(start);
      // Wait for a few complete words or a real break before entering the rail.
      if (
        moving &&
        !force &&
        !final &&
        !waiting &&
        part.end - start < 3 &&
        part.end === words.length &&
        !clauseEnd.test(words[part.end - 1] ?? '')
      )
        return;
      setPhrase({ turn: id, role, ...part, read: false });
    };
    if (phrase?.turn !== id) {
      show(0);
      return;
    }
    if (previous !== words) {
      let changed = 0;
      while (
        changed < phrase.end &&
        changed < previous.length &&
        changed < words.length &&
        previous[changed] === words[changed]
      )
        changed++;
      if (changed < phrase.end) {
        if (changed === words.length && phrase.read) {
          // A shorter final can retract everything after the displayed page.
          // Preserve only its confirmed words without replaying earlier pages.
          const start = Math.min(phrase.start, words.length - 1);
          setPhrase({ turn: id, role, ...next(start), read: true });
        } else {
          const start = Math.min(
            phrase.read ? changed : Math.min(changed, phrase.start),
            words.length - 1,
          );
          show(start, true);
        }
        return;
      }
    }
    // Keep the same rail and word anchor while new partial text extends this
    // clause. The renderer retargets from the actual ink position.
    const candidate = next(phrase.start);
    if (moving && candidate.end > phrase.end) {
      setPhrase({ turn: id, role, ...candidate, read: false });
      return;
    }
    if (phrase.read) {
      if (phrase.end < words.length) show(phrase.end);
      else if (waiting) advance();
      return;
    }
    if (!moving && candidate.end < phrase.end) {
      setPhrase({ turn: id, role, ...candidate, read: false });
    }
  }, [id, role, words, speaker, capacity, phrase, waiting, advance, final, moving]);
  const markRead = useCallback(() => {
    setPhrase((current) => (current && current === phrase ? { ...current, read: true } : current));
  }, [phrase]);
  const current = phrase?.turn === id ? phrase : undefined;
  const exhausted = Boolean(current?.read && current.end === words.length && final && !waiting);
  const [rested, setRested] = useState<ReadingPhrase>();
  useEffect(() => {
    if (!exhausted || !current || rested === current) return;
    const timer = setTimeout(() => setRested(current), 1000);
    return () => clearTimeout(timer);
  }, [exhausted, current, rested]);
  return {
    phrase:
      !id || (exhausted && rested === current)
        ? undefined
        : (current ?? (phrase !== rested ? phrase : undefined)),
    waiting,
    markRead: current && !current.read ? markRead : undefined,
  };
}

/** Retain the visible speaker until the renderer has taken their last glyph
 * through the edge. Incoming transcript updates stay in the reading queue. */
export function useCaptionHandoff(
  phrase: ReadingPhrase | undefined,
  onSpeaker: CaptionProps['onCaptionSpeaker'],
) {
  const [visible, setVisible] = useState(phrase);
  const next = useRef(phrase);
  const departing = Boolean(visible && phrase && visible.role !== phrase.role);
  useLayoutEffect(() => {
    next.current = phrase;
    if (!departing && visible !== phrase) setVisible(phrase);
  }, [phrase, visible, departing]);
  const finishDeparture = useCallback(() => setVisible(next.current), []);
  const visibleSpeaker = visible?.role ?? null;
  useLayoutEffect(() => {
    onSpeaker?.(visibleSpeaker);
  }, [onSpeaker, visibleSpeaker]);
  return { visible, departing, finishDeparture };
}

export function useReportCaptionWidth(onWidth: CaptionProps['onCaptionWidth']) {
  const last = useRef<CaptionWidth>(undefined);
  return useCallback(
    (width: CaptionWidth) => {
      if (!onWidth) return;
      const value = typeof width === 'number' ? Math.ceil(width) : width;
      if (last.current === value) return;
      last.current = value;
      onWidth(value);
    },
    [onWidth],
  );
}

export interface LabelProps extends AliaButtonLayout {
  text: string;
  width: number;
  height: number;
  foreground: string;
  reduced: boolean;
  snapshotRef?: RefObject<(() => AliaCaptionSnapshot) | null>;
  staticScale?: number;
  staticSnapshot?: AliaCaptionSnapshot;
}

/** The natural Bloom label is centered at its measured width. It can scale to fit
 * an unusually wide word, an accessibility font or a particularly small host. */
export function AliaCaptionLabel({
  text,
  width,
  height,
  foreground,
  size,
  density,
  reduced,
  snapshotRef,
  staticScale,
  onNaturalWidth,
  promptForSnapshot,
}: LabelProps & { onNaturalWidth?: (n: number) => void; promptForSnapshot?: string }) {
  const viewport = Math.max(1, width - 2 * Math.max(6, Math.round(height * 0.16)));
  const [natural, setNatural] = useState(0);
  useLayoutEffect(() => {
    if (natural > 0) onNaturalWidth?.(natural);
  }, [natural, onNaturalWidth]);
  const scale = staticScale ?? (natural > viewport ? viewport / natural : 1);
  useLayoutEffect(() => {
    if (!snapshotRef || !natural) return;
    const read = () => ({
      text,
      scale,
      ...(promptForSnapshot ? { prompt: promptForSnapshot } : {}),
    });
    snapshotRef.current = read;
    return () => {
      if (snapshotRef.current === read) snapshotRef.current = null;
    };
  }, [snapshotRef, text, scale, natural, promptForSnapshot]);
  // In a horizontal viewport a long intrinsic label starts at the leading edge.
  // Recenter its box before scaling about its own center.
  const translateX = Math.min(0, (viewport - natural) / 2);
  return (
    <Animated.View
      style={styles.page}
      entering={reduced ? undefined : enter}
      exiting={reduced ? undefined : leave}
      pointerEvents="none"
      aria-hidden
    >
      <View style={{ width: viewport }} pointerEvents="none">
        <ScrollView
          horizontal
          scrollEnabled={false}
          showsHorizontalScrollIndicator={false}
          removeClippedSubviews={false}
          importantForAccessibility="no-hide-descendants"
          contentContainerStyle={styles.row}
        >
          <View onLayout={(event) => setNatural(event.nativeEvent.layout.width)}>
            <View
              style={{
                opacity: natural || staticScale === 1 ? 1 : 0,
                transform: [{ translateX }, { scale }],
              }}
            >
              <CaptionInk foreground={foreground} size={size} density={density} text={text} />
            </View>
          </View>
        </ScrollView>
      </View>
    </Animated.View>
  );
}

export interface CaptionProps extends Omit<LabelProps, 'text' | 'staticScale' | 'staticSnapshot'> {
  captionMotion?: AliaCaptionMotion;
  onCaptionWidth?: (width: CaptionWidth) => void;
  onCaptionSpeaker?: (role: Speaker | null) => void;
  maxPhraseWidth?: number;
  label: string;
  prompt?: string;
  onPromptRead?: () => void;
  voice: boolean;
  caption?: AliaVoiceCaption;
  userLabel: string;
}

function StillVoiceCaption(props: CaptionProps) {
  const { label, onCaptionSpeaker, ...layout } = props;
  const { phrase, waiting, markRead } = useVoicePhrases(props);
  const reportWidth = useReportCaptionWidth(props.onCaptionWidth);
  const speaker = phrase?.role ?? null;
  useLayoutEffect(() => {
    onCaptionSpeaker?.(speaker);
  }, [onCaptionSpeaker, speaker]);
  useLayoutEffect(() => {
    if (!phrase) reportWidth(undefined);
  }, [phrase, reportWidth]);
  useEffect(() => {
    if (!markRead || !phrase) return;
    const timer = setTimeout(
      markRead,
      (waiting ? 540 : 780) + Math.min(650, phrase.text.length * 28),
    );
    return () => clearTimeout(timer);
  }, [markRead, phrase, waiting]);
  return (
    <AliaCaptionLabel
      key={phrase ? JSON.stringify([phrase.turn, phrase.start, phrase.text]) : label}
      {...layout}
      text={phrase?.text ?? label}
      onNaturalWidth={phrase ? reportWidth : undefined}
    />
  );
}

/** With reduced motion, suggestions use successive groups of whole words. The width
 * budget is the host's available space, independent of its current animation. */
function IdlePromptPages({
  prompt,
  onPromptRead,
  reportWidth,
  ...layout
}: CaptionProps & { prompt: string; reportWidth: (width: number) => void }) {
  const words = useMemo(() => completedWords(prompt, {}), [prompt]);
  const viewport =
    (layout.maxPhraseWidth ?? layout.width) - 2 * Math.max(6, Math.round(layout.height * 0.22));
  const capacity = viewport / Math.max(10, layout.height * 0.35);
  const [start, setStart] = useState(0);
  const [painted, setPainted] = useState<string>();
  const page = useMemo(() => captionPhrase(words, start, capacity), [words, start, capacity]);
  const key = JSON.stringify([page.start, page.end]);
  const handled = useRef(false);
  const read = useRef(onPromptRead);
  useLayoutEffect(() => {
    read.current = onPromptRead;
  }, [onPromptRead]);
  const measure = useCallback(
    (width: number) => {
      reportWidth(width);
      setPainted(key);
    },
    [reportWidth, key],
  );
  useEffect(() => {
    if (painted !== key || handled.current) return;
    const timer = setTimeout(
      () => {
        if (page.end < words.length) setStart(page.end);
        else if (!handled.current) {
          handled.current = true;
          read.current?.();
        }
      },
      1450 + Math.min(1550, (page.end - page.start) * 175 + page.text.length * 8),
    );
    return () => clearTimeout(timer);
  }, [painted, key, page, words]);
  return (
    <AliaCaptionLabel
      key={key}
      {...layout}
      text={page.text}
      promptForSnapshot={prompt}
      onNaturalWidth={measure}
    />
  );
}

function StillIdleCaption(props: CaptionProps) {
  const reportWidth = useReportCaptionWidth(props.onCaptionWidth);
  const prompt = props.prompt?.trim();
  useLayoutEffect(() => {
    if (!prompt) reportWidth(undefined);
  }, [prompt, reportWidth]);
  return prompt ? (
    <IdlePromptPages key={prompt} {...props} prompt={prompt} reportWidth={reportWidth} />
  ) : (
    <AliaCaptionLabel {...props} text={props.label} />
  );
}

export function AliaButtonCaption(props: CaptionProps) {
  return props.voice ? <StillVoiceCaption {...props} /> : <StillIdleCaption {...props} />;
}

const styles = StyleSheet.create({
  page: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  row: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
});
