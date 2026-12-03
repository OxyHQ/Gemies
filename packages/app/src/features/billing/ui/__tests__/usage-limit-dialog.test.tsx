import { UsageLimitError, type UsageLimitDetails } from '@gemies/sdk/model';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({
  dialog: null as null | { title: string; description: string; actions: { label: string }[] },
}));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { time?: string }) => (params?.time ? `${key}@${params.time}` : key),
    locale: 'en-GB',
  }),
}));
vi.mock('expo-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('react-native', () => ({ View: 'View', StyleSheet: { create: (s: object) => s } }));
vi.mock('@oxy.so/bloom/icon-circle', () => ({ IconCircle: () => null }));
vi.mock('@oxy.so/bloom/icons/RiBankCardLine', () => ({ RiBankCardLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFlashlightLine', () => ({ RiFlashlightLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiLockLine', () => ({ RiLockLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiTimeLine', () => ({ RiTimeLine: () => null }));
// The error classes only: the SDK's model entry draws nothing.
vi.mock('@gemies/sdk/model', () => import('../../../../../../sdk/src/runtime/usage-limit-error'));
vi.mock('@oxy.so/bloom/dialog', () => ({
  Dialog: (props: NonNullable<typeof seen.dialog>) => {
    seen.dialog = props;
    return null;
  },
}));

import { UsageLimitDialog } from '@/features/billing/ui/usage-limit-dialog';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** Noon today, local time: the same day wherever and whenever the suite runs. */
const resetsAt = new Date(new Date().setHours(12, 0, 0, 0)).toISOString();

function show(details: Partial<UsageLimitDetails>) {
  const error = new UsageLimitError({
    type: 'rate_limit',
    code: 'LIMIT',
    message: 'Limit',
    retryable: true,
    retryAfterSeconds: 90,
    suggestedAction: 'wait',
    ...details,
  });
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(React.createElement(UsageLimitDialog, { error, onDismiss: vi.fn() }));
  });
  const dialog = seen.dialog;
  act(() => tree.unmount());
  return {
    title: dialog?.title,
    description: dialog?.description,
    actions: dialog?.actions.map((action) => action.label),
  };
}

describe('UsageLimitDialog with a reset time', () => {
  it('says when a provider limit resets, and offers no upgrade for it', () => {
    expect(show({ limitType: 'provider_usage', resetsAt })).toEqual({
      title: 'usageLimit.providerTitle',
      description: 'usageLimit.providerDescription@12:00',
      actions: ['usageLimit.gotIt'],
    });
  });

  it.each(['usage_window', 'provider_usage'])(
    'says a kept message is answered by itself (%s)',
    (limitType) => {
      const shown = show({ limitType, resetsAt, autoResume: true });
      expect(shown.description).toBe('usageLimit.autoResumeDescription@12:00');
      expect(shown.actions).not.toContain('usageLimit.tryAgainIn@1:30');
    },
  );

  it('keeps the window’s countdown when nothing resumes it', () => {
    expect(show({ limitType: 'usage_window', resetsAt })).toEqual({
      title: 'usageLimit.windowTitle',
      description: 'usageLimit.windowDescription@1:30',
      actions: ['usageLimit.upgradePlan', 'usageLimit.tryAgainIn@1:30'],
    });
  });
});
