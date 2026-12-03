import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The notice that a turn ran on the credits fallback shows while the person holds no credits, and
 * goes when they do — a refill or a purchase, with no further turn.
 */
const env = vi.hoisted(() => ({
  credits: undefined as undefined | { credits: number; productAllowance?: { remaining: number } },
}));
vi.mock('@/features/billing/runtime/use-credits', () => ({
  useCredits: () => ({ data: env.credits }),
}));

import { useCreditsFallbackNotice } from '@/features/billing/runtime/credits-fallback';
import { useCreditsFallbackStore } from '@/features/billing/runtime/credits-fallback-store';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let shown: boolean | null = null;
function Probe() {
  shown = useCreditsFallbackNotice();
  return null;
}
const renderers: ReactTestRenderer[] = [];
function mount() {
  act(() => {
    renderers.push(create(React.createElement(Probe)));
  });
}

beforeEach(() => {
  env.credits = { credits: 0 };
  shown = null;
  useCreditsFallbackStore.setState({ active: false });
});
afterEach(() => {
  for (const renderer of renderers.splice(0)) act(() => renderer.unmount());
});

describe('useCreditsFallbackNotice', () => {
  it('is hidden until a turn runs on the fallback', () => {
    mount();
    expect(shown).toBe(false);
  });

  it('shows after a fallback turn while the balance is empty', () => {
    mount();
    act(() => useCreditsFallbackStore.getState().setActive(true));
    expect(shown).toBe(true);
  });

  it('goes as soon as credits are available again, with no further turn', () => {
    useCreditsFallbackStore.setState({ active: true });
    mount();
    expect(shown).toBe(true);

    env.credits = { credits: 300 };
    mount();
    expect(shown).toBe(false);
  });

  it('counts a plan allowance as credits', () => {
    useCreditsFallbackStore.setState({ active: true });
    env.credits = { credits: 0, productAllowance: { remaining: 1200 } };
    mount();
    expect(shown).toBe(false);
  });

  it('ends with the next turn that was not on the fallback', () => {
    useCreditsFallbackStore.setState({ active: true });
    act(() => useCreditsFallbackStore.getState().setActive(false));
    mount();
    expect(shown).toBe(false);
  });
});
