import { CaptionInk } from './AliaCaptionInk';
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { FrozenIdleCaption, IdleCaption } from './AliaIdleCaption.web';
import { AliaCaptionViewport } from './AliaCaptionViewport';
import {
  AliaButtonCaption as StillCaption,
  AliaCaptionLabel as StillLabel,
  CAPTION_SPEAKER_ENTRY_MS,
  CAPTION_SPEAKER_EXIT_MS,
  useCaptionHandoff,
  useVoicePhrases,
  useReportCaptionWidth,
  type AliaButtonLayout,
  type AliaCaptionMotion,
  type AliaCaptionSnapshot,
  type CaptionProps,
  type LabelProps,
} from './AliaButtonCaption.shared';
export type {
  AliaButtonLayout,
  AliaCaptionMotion,
  AliaCaptionSnapshot,
} from './AliaButtonCaption.shared';

const overlay: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'grid',
  placeItems: 'center',
  pointerEvents: 'none',
};
const line: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: 0,
  display: 'flex',
  alignItems: 'center',
  width: 'max-content',
  whiteSpace: 'nowrap',
};
const translate = (x: number) => `translateX(${x}px)`;
const offsetOf = (el: HTMLElement) => {
  const transform = getComputedStyle(el).transform;
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
};

// A Bloom label includes its own optical spacing. Position consecutive phrases
// using the typeset line, so that spacing is not added twice between sentences.
function textEdges(element: HTMLElement, natural: number) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const first = walker.nextNode();
  if (!first) return { left: 0, right: natural };
  let last = first;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) last = node;
  const range = document.createRange();
  range.setStart(first, 0);
  range.setEnd(last, last.textContent?.length ?? 0);
  const bounds = range.getBoundingClientRect();
  const left = element.getBoundingClientRect().left;
  return { left: bounds.left - left, right: bounds.right - left };
}
type Ink = AliaButtonLayout & { foreground: string };
type Outgoing = NonNullable<AliaCaptionSnapshot['outgoing']>;

function VoiceInk({ text, scale = 1, ...ink }: Ink & { text: string; scale?: number }) {
  const label = <CaptionInk {...ink} text={text} padded={scale === 1} />;
  return scale === 1 ? label : <span style={{ zoom: scale }}>{label}</span>;
}

function OutgoingCaption({
  outgoing,
  ink,
  elementRef,
}: {
  outgoing: Outgoing;
  ink: Ink;
  elementRef?: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <span ref={elementRef} aria-hidden style={{ ...line, transform: translate(outgoing.offset) }}>
      <VoiceInk {...ink} scale={outgoing.scale} text={outgoing.text} />
    </span>
  );
}

/** The sheet starts at the exact position of the moving ink when the user taps. */
export function AliaCaptionLabel(props: LabelProps) {
  const { staticSnapshot: snapshot, width, height, ...ink } = props;
  if (snapshot?.focus) return <FrozenIdleCaption {...props} />;
  if (snapshot?.offset === undefined) return <StillLabel {...props} />;
  const viewport = Math.max(1, width);
  return (
    <span aria-hidden style={overlay}>
      <AliaCaptionViewport width={viewport} height={height} rounded>
        <span style={{ ...line, transform: translate(snapshot.offset), opacity: snapshot.opacity }}>
          {snapshot.outgoing && <OutgoingCaption outgoing={snapshot.outgoing} ink={ink} />}
          <VoiceInk {...ink} scale={snapshot.scale} text={snapshot.text} />
        </span>
      </AliaCaptionViewport>
    </span>
  );
}

// Reading stops are aligned to the beginning of a word. The browser measures the
// actual shaped glyphs once when the text changes, never during the animation.
function measureWordPositions(label: HTMLElement) {
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  const wordPositions: number[] = [];
  const left = label.getBoundingClientRect().left;
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const match of (node.textContent ?? '').matchAll(/\S+/gu)) {
      range.setStart(node, match.index);
      range.setEnd(node, match.index + match[0].length);
      wordPositions.push(range.getBoundingClientRect().left - left);
    }
  }
  return wordPositions;
}

function wordStops(wordPositions: number[], viewport: number, inset: number) {
  const step = Math.max(1, viewport - 2 * inset) * 0.72;
  const stops = [inset];
  for (const word of wordPositions) {
    const position = inset - word;
    if ((stops.at(-1) ?? inset) - position >= step) stops.push(position);
  }
  return stops;
}

interface Movement {
  x: number;
  ms: number;
  ease?: string;
}
function journey(
  from: number,
  to: number,
  mode: AliaCaptionMotion,
  stops: number[],
  height: number,
) {
  const movement: Movement[] = [{ x: from, ms: 0 }];
  let x = from;
  const move = (end: number, speed: number, ease?: string) => {
    const distance = Math.abs(x - end);
    if (distance < 0.3) return;
    movement.push({ x: end, ms: Math.max(20, (1000 * distance) / speed), ease });
    x = end;
  };
  if (mode === 'continuous') {
    move(to, height * 1.72);
  } else {
    for (const stop of stops) {
      if (stop >= x - 2 || stop <= to + 2) continue;
      move(stop, height * 3.65, 'ease-in-out');
      movement.push({ x: stop, ms: 720 });
    }
    move(to, height * 3.65, 'ease-in-out');
  }
  return movement;
}

type SlidingProps = Ink & {
  id: string;
  text: string;
  heading: boolean;
  motion: AliaCaptionMotion;
  width: number;
  height: number;
  maxPhraseWidth?: number;
  snapshotRef?: CaptionProps['snapshotRef'];
  onRead?: () => void;
  departing: boolean;
  finishDeparture: () => void;
  onCaptionWidth?: CaptionProps['onCaptionWidth'];
};

function SlidingCaption({
  id,
  text,
  heading,
  motion,
  width,
  height,
  maxPhraseWidth,
  snapshotRef,
  onRead,
  departing,
  finishDeparture,
  onCaptionWidth,
  ...ink
}: SlidingProps) {
  const viewport = Math.max(1, width);
  const inset = Math.min(viewport / 6, Math.max(4, Math.round(height * 0.19)));
  // Keep the standard title size; compact headers use slightly smaller running text.
  const scale = !onCaptionWidth && !heading && width < height * 2.5 ? 0.9 : 1;
  const reportWidth = useReportCaptionWidth(onCaptionWidth);
  const leadingHoldUntil = useRef(0);
  const departingWidth = useRef(0);
  const rail = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const previous = useRef<{
    id: string;
    text: string;
    scale: number;
    natural: number;
    size: Ink['size'];
    density: Ink['density'];
    metrics: { edges: ReturnType<typeof textEdges>; words?: number[] };
  }>(undefined);
  const animation = useRef<Animation | undefined>(undefined);
  const departure = useRef<Animation | undefined>(undefined);
  const arrival = useRef<Animation | undefined>(undefined);
  const [outgoing, setOutgoing] = useState<Outgoing>();
  const outgoingInk = useRef<HTMLSpanElement>(null);
  const [widthVersion, setWidthVersion] = useState(0);
  const naturalWidth = useRef(0);
  const [arrived, setArrived] = useState<string>();
  const key = JSON.stringify([id, text, motion, viewport, height, widthVersion]);

  useLayoutEffect(() => {
    const element = label.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (Math.abs(element.offsetWidth - naturalWidth.current) > 0.5) setWidthVersion((v) => v + 1);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = rail.current,
      measured = label.current;
    if (!element || !measured) return;
    const natural = measured.offsetWidth;
    naturalWidth.current = natural;
    const old = previous.current;
    const metrics =
      old?.text === text &&
      old.scale === scale &&
      old.natural === natural &&
      old.size === ink.size &&
      old.density === ink.density
        ? old.metrics
        : { edges: textEdges(measured, natural), words: undefined };
    const { edges } = metrics;
    const changed = old && old.id !== id;
    if (departing) {
      // The shrinking mask and old ink travel together. Layout notifications
      // from that interpolation must not restart the departure.
      if (departure.current) return;
      const from = offsetOf(element);
      // Dissolve over a short slide instead of sweeping a wide caption off
      // screen at several times its reading speed.
      const to = from - Math.min(Math.max(0, from + edges.right), viewport * 0.55);
      animation.current?.cancel();
      departingWidth.current = 0;
      setOutgoing(undefined);
      reportWidth('handoff');
      element.style.transform = translate(to);
      // Leave the moving tail faintly visible up to the visual handoff. A full
      // fade would create a blank beat while the width reverses direction.
      element.style.opacity = '0.25';
      const exit = element.animate(
        [
          { transform: translate(from), opacity: 1 },
          { transform: translate(to), opacity: 0.25 },
        ],
        { duration: CAPTION_SPEAKER_EXIT_MS, easing: 'cubic-bezier(.35,0,.7,1)' },
      );
      departure.current = exit;
      animation.current = exit;
      exit.onfinish = () => {
        if (departure.current === exit) finishDeparture();
      };
      return;
    }
    const newSpeaker = Boolean(departure.current && changed);
    departure.current = undefined;
    if (changed && !newSpeaker && onCaptionWidth) departingWidth.current = old.natural;
    // Shrinking the shell now would clip an old glyph before it has travelled to
    // the edge. Let it grow, and release its previous width after the handoff.
    const holding = departingWidth.current > natural;
    reportWidth(holding ? departingWidth.current : heading ? undefined : natural);
    previous.current = { id, text, scale, natural, size: ink.size, density: ink.density, metrics };
    // The shell changes width as the new speaker enters. Keep one animation
    // running through those layout events, even if a partial adds more words.
    if (arrival.current) return;
    const oldOffset = old ? offsetOf(element) : 0;
    animation.current?.cancel();
    element.style.opacity = '1';
    if (newSpeaker) {
      const target =
        onCaptionWidth && maxPhraseWidth !== undefined
          ? Math.min(maxPhraseWidth, natural + 2 * Math.max(6, Math.round(height * 0.22)))
          : viewport;
      const landing = natural <= target ? (target - natural) / 2 : inset;
      const start = viewport - edges.left - Math.min(height * 0.33, edges.right - edges.left);
      element.style.transform = translate(landing);
      const enter = element.animate(
        [
          { transform: translate(start), opacity: 0.78 },
          { transform: translate(landing), opacity: 1 },
        ],
        { duration: CAPTION_SPEAKER_ENTRY_MS, easing: 'cubic-bezier(.18,.72,.26,1)' },
      );
      leadingHoldUntil.current = performance.now() + 780;
      arrival.current = enter;
      animation.current = enter;
      enter.onfinish = () => {
        if (arrival.current !== enter) return;
        arrival.current = undefined;
        setWidthVersion((v) => v + 1);
      };
      return;
    }
    const centered = (viewport - natural) / 2;
    const end =
      natural <= viewport
        ? holding
          ? Math.min(inset, centered)
          : centered
        : viewport - inset - natural;
    let start = oldOffset;
    if (changed) {
      // Place the new ink immediately after the last glyph already on screen.
      // A single translating rail preserves the gap even while the shell resizes.
      const gap = Math.max(4, Math.min(6, Math.round(height * 0.14)));
      const advance = old.metrics.edges.right + gap - edges.left;
      start = oldOffset + advance;
      setOutgoing({ text: old.text, offset: -advance, scale: old.scale });
    } else if (!old) start = heading ? end : viewport;
    // A shorter correction may move the trailing edge. Keep it readable.
    let stops: number[] = [];
    if (motion === 'paced' && !heading && natural > viewport) {
      metrics.words ??= measureWordPositions(measured);
      stops = wordStops(metrics.words, viewport, inset);
    }
    // Enter the viewport promptly, then travel only the excess width at reading
    // speed. A short phrase comes to rest centered before the next one enters.
    const landing = natural <= viewport ? end : inset;
    if (!old || changed) leadingHoldUntil.current = performance.now() + 780;
    const leadPause =
      natural > viewport && start >= landing - 0.5
        ? Math.max(
            0,
            leadingHoldUntil.current -
              performance.now() -
              Math.min(340, (Math.max(0, start - landing) * 1000) / (height * 3.65)),
          )
        : 0;

    const steps =
      start > landing || leadPause > 0
        ? [
            { x: start, ms: 0 },
            {
              x: landing,
              ms: Math.min(
                motion === 'paced' ? 430 : 340,
                (1000 * Math.max(0, start - landing)) / (height * 3.65),
              ),
              ease: 'ease-out',
            },
            ...(leadPause ? [{ x: landing, ms: leadPause }] : []),
            ...journey(landing, end, motion, stops, height).slice(1),
          ]
        : journey(start, end, motion, stops, height);
    const duration = steps.reduce((sum, s) => sum + s.ms, 0);
    element.style.transform = translate(end);
    if (!duration) {
      setArrived(key);
      return;
    }
    let elapsed = 0;
    const frames = steps.map((step, index) => {
      elapsed += step.ms;
      return {
        transform: translate(step.x),
        offset: elapsed / duration,
        easing: steps[index + 1]?.ease ?? 'linear',
      };
    });
    const travel = element.animate(frames, { duration, easing: 'linear' });
    animation.current = travel;
    travel.onfinish = () => {
      if (animation.current !== travel) return;
      setArrived(key);
    };
  }, [
    id,
    text,
    motion,
    viewport,
    height,
    heading,
    inset,
    key,
    scale,
    ink.size,
    ink.density,
    reportWidth,
    onCaptionWidth,
    departing,
    finishDeparture,
    maxPhraseWidth,
  ]);

  useLayoutEffect(() => {
    const tail = outgoingInk.current,
      track = rail.current;
    if (!outgoing || !tail || !track || arrived !== key) return;
    const x = offsetOf(tail);
    const remaining = offsetOf(track) + x + tail.offsetWidth;
    const release = () => {
      const wasHolding = departingWidth.current > (previous.current?.natural ?? 0);
      departingWidth.current = 0;
      setOutgoing(undefined);
      if (wasHolding) setWidthVersion((v) => v + 1);
    };
    if (remaining <= 0) {
      release();
      return;
    }
    // A fitted, centered successor may leave the last few departing pixels on
    // screen. Slide them through the same outer mask before unmounting the ink.
    const exit = tail.animate(
      [{ transform: translate(x) }, { transform: translate(x - remaining - 1) }],
      {
        duration: Math.min(220, Math.max(65, remaining * 5)),
        easing: 'ease-out',
        fill: 'forwards',
      },
    );
    exit.onfinish = release;
    return () => exit.cancel();
  }, [arrived, key, outgoing]);

  useLayoutEffect(() => () => animation.current?.cancel(), []);
  useLayoutEffect(() => {
    if (arrived !== key || !onRead) return;
    const fits = naturalWidth.current <= viewport;
    const timer = setTimeout(
      onRead,
      (motion === 'paced' ? 720 : fits ? 560 : 240) + Math.min(550, text.length * 18),
    );
    return () => clearTimeout(timer);
  }, [arrived, key, onRead, motion, viewport, text]);

  useLayoutEffect(() => {
    if (!snapshotRef) return;
    const read = () => ({
      text,
      scale,
      offset: rail.current ? offsetOf(rail.current) : 0,
      opacity: rail.current ? Number(getComputedStyle(rail.current).opacity) : 1,
      outgoing:
        outgoing && outgoingInk.current
          ? { ...outgoing, offset: offsetOf(outgoingInk.current) }
          : undefined,
    });
    snapshotRef.current = read;
    return () => {
      if (snapshotRef.current === read) snapshotRef.current = null;
    };
  }, [snapshotRef, text, outgoing, scale]);
  return (
    <span aria-hidden style={overlay}>
      <AliaCaptionViewport width={viewport} height={height} rounded>
        <span ref={rail} style={line}>
          {outgoing && <OutgoingCaption outgoing={outgoing} elementRef={outgoingInk} ink={ink} />}
          <span ref={label} style={{ display: 'inline-flex', width: 'max-content' }}>
            <VoiceInk {...ink} scale={scale} text={text} />
          </span>
        </span>
      </AliaCaptionViewport>
    </span>
  );
}

function VoiceCaption(props: CaptionProps) {
  const { label, captionMotion = 'paced', onCaptionSpeaker, ...layout } = props;
  const { phrase: current, markRead } = useVoicePhrases(props);
  const { visible, departing, finishDeparture } = useCaptionHandoff(current, onCaptionSpeaker);
  const id = visible ? `${visible.turn}:${visible.start}` : 'name';
  return (
    <SlidingCaption
      {...layout}
      id={id}
      text={visible?.text ?? label}
      heading={id === 'name'}
      motion={captionMotion}
      onRead={current === visible ? markRead : undefined}
      departing={departing}
      finishDeparture={finishDeparture}
    />
  );
}

export function AliaButtonCaption(props: CaptionProps) {
  if (props.reduced) return <StillCaption {...props} />;
  if (!props.voice && typeof Element !== 'undefined' && !Element.prototype.animate)
    return <StillCaption {...props} reduced />;
  return props.voice ? <VoiceCaption {...props} /> : <IdleCaption {...props} />;
}
