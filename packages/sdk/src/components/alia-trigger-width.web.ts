import { Button } from '@oxy.so/bloom/button';
import { useLayoutEffect, useRef, type ComponentRef, type RefObject } from 'react';

export const AliaTriggerButton: typeof Button = Button;

/** Let flex lay out the destination, then interpolate only the button's width.
 * Bloom keeps its own hover and press transitions. Reversing starts at the painted width. */
export function useTriggerWidth(
  host: RefObject<ComponentRef<typeof Button> | null>,
  target: number | undefined,
  immediate: boolean,
  measuredWidth: number,
) {
  const lastWidth = useRef(measuredWidth);
  const flight = useRef<Animation | undefined>(undefined);
  useLayoutEffect(() => {
    const node = host.current as unknown as HTMLButtonElement | null;
    if (!node) return;
    const from = flight.current ? node.getBoundingClientRect().width : lastWidth.current;
    flight.current?.cancel();
    flight.current = undefined;
    if (!from || immediate) return;
    const to = node.getBoundingClientRect().width;
    if (Math.abs(from - to) < 1 || typeof node.animate !== 'function') return;
    const animation = node.animate([{ width: from + 'px' }, { width: to + 'px' }], {
      duration: 240,
      easing: 'cubic-bezier(.45,0,.55,1)',
    });
    flight.current = animation;
    animation.onfinish = () => {
      if (flight.current === animation) flight.current = undefined;
    };
  }, [host, target, immediate]);
  useLayoutEffect(() => {
    lastWidth.current = measuredWidth;
  }, [measuredWidth]);
  useLayoutEffect(() => () => flight.current?.cancel(), []);
  return target === undefined ? undefined : { width: target };
}
