import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { CaptionInk } from './AliaCaptionInk';
import { aliaPromptHold, aliaPromptTravel } from './AliaCaptionInkView.generated';
import { AliaCaptionViewport } from './AliaCaptionViewport';
import {
  useReportCaptionWidth,
  type AliaCaptionSnapshot,
  type CaptionProps,
  type LabelProps,
} from './AliaButtonCaption.shared';

type Pose = NonNullable<AliaCaptionSnapshot['focus']>;
const focusMask = 'linear-gradient(to right, black 34%, transparent 66%)';
const rest: Pose = { maskPosition: '0% 50%', haze: 0, opacity: 1 };
const overlay: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'grid',
  placeItems: 'center',
  pointerEvents: 'none',
};
const railStyle: CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  bottom: 0,
  width: 'max-content',
  display: 'flex',
  alignItems: 'center',
};
const letters: CSSProperties = {
  display: 'inline-grid',
  whiteSpace: 'pre',
  verticalAlign: 'middle',
};
const sameCell: CSSProperties = { gridArea: '1 / 1' };
const translate = (x: number) => `translateX(${x}px)`;
const leftOf = (rail: HTMLElement) => {
  const transform = getComputedStyle(rail).transform;
  return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
};

type SpanRef = RefObject<HTMLSpanElement | null>;
function IdleInk({
  text,
  pose = rest,
  scale = 1,
  group,
  sharp,
  halo,
  ...ink
}: Pick<LabelProps, 'text' | 'foreground' | 'size' | 'density'> & {
  pose?: Pose;
  scale?: number;
  group?: SpanRef;
  sharp?: SpanRef;
  halo?: SpanRef;
}) {
  return (
    <span ref={group} style={{ ...letters, transform: `scale(${scale})`, opacity: pose.opacity }}>
      <span ref={halo} style={{ ...sameCell, filter: 'blur(1.8px)', opacity: pose.haze }}>
        <CaptionInk {...ink} text={text} padded={false} />
      </span>
      <span
        ref={sharp}
        style={{
          ...sameCell,
          maskImage: focusMask,
          maskSize: '300% 100%',
          maskPosition: pose.maskPosition,
        }}
      >
        <CaptionInk {...ink} text={text} padded={false} />
      </span>
    </span>
  );
}

export function FrozenIdleCaption({ staticSnapshot, text, width, height, ...ink }: LabelProps) {
  return (
    <span aria-hidden style={overlay}>
      <AliaCaptionViewport width={width} height={height} rounded>
        <span style={{ ...railStyle, transform: translate(staticSnapshot?.offset ?? 0) }}>
          <IdleInk
            {...ink}
            text={text}
            pose={staticSnapshot?.focus}
            scale={staticSnapshot?.scale}
          />
        </span>
      </AliaCaptionViewport>
    </span>
  );
}

/** The title and short suggestions resolve in place. Longer suggestions travel
 * once, at reading speed, with time to read both ends of the sentence. */
export function IdleCaption({
  label,
  prompt,
  onPromptRead,
  snapshotRef,
  width,
  height,
  maxPhraseWidth,
  onCaptionWidth,
  size,
  density,
  foreground,
}: CaptionProps) {
  const requested = prompt || undefined;
  const [shown, setShown] = useState(requested);
  const text = shown ?? label;
  const rail = useRef<HTMLSpanElement>(null);
  const group = useRef<HTMLSpanElement>(null);
  const sharp = useRef<HTMLSpanElement>(null);
  const halo = useRef<HTMLSpanElement>(null);
  const scale = useRef(1);
  const [natural, setNatural] = useState(0);
  const reading = useRef<{ prompt: string; since: number; done: boolean }>(undefined);
  const reportWidth = useReportCaptionWidth(onCaptionWidth);
  const onRead = useRef(onPromptRead);
  useLayoutEffect(() => {
    onRead.current = onPromptRead;
  }, [onPromptRead]);

  useLayoutEffect(() => {
    if (requested === shown) return;
    const el = group.current;
    if (!el?.animate) {
      setShown(requested);
      return;
    }
    const fade = el.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 150,
      easing: 'ease-in',
      fill: 'forwards',
    });
    fade.onfinish = () => setShown(requested);
    return () => fade.cancel();
  }, [requested, shown]);

  useLayoutEffect(() => {
    const el = rail.current;
    if (!el || !text) return;
    const measure = () => setNatural(el.offsetWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);

  // Read against the final width while Bloom interpolates the button towards it.
  // The mask itself always follows the painted width.
  const adaptive = Boolean(shown && maxPhraseWidth !== undefined && onCaptionWidth);
  const limit = adaptive ? (maxPhraseWidth ?? width) : width;
  useLayoutEffect(() => {
    const el = rail.current,
      content = group.current;
    if (!el || !content || !natural || natural !== el.offsetWidth) return;
    reportWidth(shown ? natural : undefined);
    const { viewport, inset, fits, start, end, speed, leadingHold, trailingHold } =
      aliaPromptTravel(limit, natural, height, adaptive, getComputedStyle(el).direction === 'rtl');
    scale.current = !shown && !fits ? Math.min(1, Math.max(1, viewport - 2 * inset) / natural) : 1;
    content.style.transform = `scale(${scale.current})`;
    const centered = (viewport - natural) / 2;
    if (!shown) {
      reading.current = undefined;
      el.style.transform = translate(centered);
      return;
    }
    const prior = reading.current;
    const same = prior?.prompt === shown;
    const state = same ? prior : { prompt: shown, since: performance.now(), done: false };
    reading.current = state;
    const from = same
      ? Math.min(Math.max(start, end), Math.max(Math.min(start, end), leftOf(el)))
      : start;
    el.style.transform = translate(from);
    if (state.done || shown !== requested) return;
    const finish = () => {
      if (reading.current !== state || state.done) return;
      state.done = true;
      onRead.current?.();
    };
    const elapsed = performance.now() - state.since;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let travel: Animation | undefined;
    const distance = Math.abs(from - end);
    if (distance > 0.5 && el.animate) {
      const lead = Math.max(0, leadingHold - elapsed);
      const duration = (1000 * distance) / speed;
      travel = el.animate(
        [
          { transform: translate(from), offset: 0 },
          { transform: translate(from), offset: lead / (lead + duration) },
          { transform: translate(end), offset: 1 },
        ],
        { duration: lead + duration, easing: 'linear', fill: 'forwards' },
      );
      travel.onfinish = () => {
        timer = setTimeout(finish, trailingHold);
      };
    } else {
      el.style.transform = translate(end);
      timer = setTimeout(
        finish,
        fits ? Math.max(0, aliaPromptHold(shown.length) - elapsed) : trailingHold,
      );
    }
    return () => {
      // Commit the visible offset before cancelling to replan from the same word on resize.
      if (travel) {
        el.style.transform = translate(leftOf(el));
        travel.cancel();
      }
      clearTimeout(timer);
    };
  }, [shown, requested, natural, limit, adaptive, height, reportWidth]);

  useLayoutEffect(() => {
    const crisp = sharp.current,
      haze = halo.current;
    if (!text || !crisp?.animate || !haze) return;
    crisp.style.maskImage = focusMask;
    const duration = 770;
    const resolve = crisp.animate(
      [{ maskPosition: '100% 50%' }, { maskPosition: rest.maskPosition }],
      { duration, easing: 'cubic-bezier(.3,0,.38,1)' },
    );
    resolve.onfinish = () => {
      crisp.style.maskImage = 'none';
    };
    const soften = haze.animate(
      [
        { opacity: 0 },
        { opacity: 0.55, offset: 0.17 },
        { opacity: 0.22, offset: 0.68 },
        { opacity: 0 },
      ],
      { duration },
    );
    return () => {
      crisp.style.maskImage = 'none';
      resolve.cancel();
      soften.cancel();
    };
  }, [text]);

  useLayoutEffect(() => {
    if (!snapshotRef) return;
    const read = () => ({
      text,
      ...(shown ? { prompt: shown } : {}),
      scale: scale.current,
      offset: rail.current ? leftOf(rail.current) : 0,
      focus:
        sharp.current && halo.current && group.current
          ? {
              maskPosition: getComputedStyle(sharp.current).maskPosition,
              haze: Number(getComputedStyle(halo.current).opacity),
              opacity: Number(getComputedStyle(group.current).opacity),
            }
          : rest,
    });
    snapshotRef.current = read;
    return () => {
      if (snapshotRef.current === read) snapshotRef.current = null;
    };
  }, [text, shown, snapshotRef]);

  return (
    <span aria-hidden style={overlay}>
      <AliaCaptionViewport width={width} height={height} rounded>
        <span ref={rail} style={railStyle}>
          <IdleInk
            text={text}
            size={size}
            density={density}
            foreground={foreground}
            group={group}
            sharp={sharp}
            halo={halo}
          />
        </span>
      </AliaCaptionViewport>
    </span>
  );
}
