import type React from 'react';
import { act, create, type ReactTestRendererJSON } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { previewOf } from '../../../../worker/preview.js';

/**
 * What the app draws below the intro is what the Worker writes for readers without it, word for
 * word: a crawler reads the same page whether or not it runs the app.
 */

vi.mock('react-native', () => ({ Platform: { OS: 'web' }, View: 'View' }));
vi.mock('@oxy.so/bloom/theme', () => ({ createTokenStyles: () => () => ({}) }));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text', fontFamilyStyle: () => ({}) }));
vi.mock('@/shared/i18n/use-translation', async () => {
  const { default: en } = await import('@/shared/i18n/locales/en.json');
  return {
    useTranslation: () => ({
      t: (key: string, values: Record<string, string> = {}) =>
        String(
          key
            .split('.')
            .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], en),
        ).replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name]),
    }),
  };
});

import { GemiesHomeSections } from '../gemies-home-sections';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const textOf = (node: ReactTestRendererJSON | string): string =>
  typeof node === 'string' ? node : (node.children ?? []).map(textOf).join('');

const squash = (text: string) => text.replace(/\s+/g, '');

describe('the home below its intro', () => {
  it('says what the HTML without the app says', () => {
    let renderer: ReturnType<typeof create> | undefined;
    act(() => {
      renderer = create((<GemiesHomeSections />) as React.ReactElement);
    });
    const drawn = textOf(renderer?.toJSON() as ReactTestRendererJSON);
    const main = /<main>.*<\/main>/s.exec(previewOf('/'))?.[0] ?? '';
    // The runs of text between its tags.
    const written = Array.from(main.matchAll(/>([^<]*)/g), (run) => run[1]).join('');

    expect(written).toContain('What is Gemies?');
    expect(squash(drawn)).toBe(squash(written));
  });
});
