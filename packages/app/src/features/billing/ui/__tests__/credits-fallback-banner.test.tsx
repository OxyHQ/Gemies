import React from 'react';
import { act, create } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

const pushed = vi.hoisted(() => [] as string[]);
vi.mock('expo-router', () => ({
  useRouter: () => ({ push: (href: string) => pushed.push(href) }),
}));
vi.mock('@/shared/i18n/use-translation', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@oxy.so/bloom/button', () => ({
  Button: (props: object) => React.createElement('Button', props),
}));
vi.mock('@oxy.so/bloom/typography', () => ({
  Text: (props: object) => React.createElement('Text', props),
}));
vi.mock('@oxy.so/bloom/theme', () => ({ createTokenStyles: () => () => ({ bar: {}, label: {} }) }));
vi.mock('react-native', () => ({ View: 'View' }));

import { CreditsFallbackBanner } from '@/features/billing/ui/credits-fallback-banner';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('CreditsFallbackBanner', () => {
  it('says what changed and offers credits without blocking anything', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(React.createElement(CreditsFallbackBanner));
    });
    expect(tree.root.findByType('Text' as unknown as React.ElementType).props.children).toBe(
      'creditsFallback.notice',
    );
    const cta = tree.root.findByType('Button' as unknown as React.ElementType);
    expect(cta.props.children).toBe('creditsFallback.addCredits');

    act(() => cta.props.onPress());
    expect(pushed).toEqual(['/(app)/settings/usage']);
  });
});
