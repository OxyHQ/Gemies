import type React from 'react';
import { act, create, type ReactTestInstance } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { previewOf } from '../../../../worker/preview.js';

/**
 * The footer the app draws links the same ecosystem as the one the Worker writes: Mention and Oxy,
 * each once, as plain anchors a crawler follows.
 */

vi.mock('react-native', () => ({ Platform: { OS: 'web' }, View: 'View' }));
vi.mock('@oxy.so/bloom/theme', () => ({ createTokenStyles: () => () => ({}) }));
vi.mock('@oxy.so/bloom/typography', () => ({ Text: 'Text' }));
vi.mock('@/shared/ui/web-link', () => ({ WebLink: 'WebLink' }));
vi.mock('@/shared/i18n/use-translation', async () => {
  const { default: en } = await import('@/shared/i18n/locales/en.json');
  return {
    useTranslation: () => ({
      t: (key: string) =>
        String(
          key
            .split('.')
            .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], en),
        ),
    }),
  };
});

import { SiteFooter } from '../site-footer';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const linksOf = (root: ReactTestInstance) =>
  root.findAllByType('WebLink' as never).map((link) => link.props as Record<string, unknown>);

describe('the footer the app draws', () => {
  it('links Mention and Oxy once each, with no rel and so no nofollow', () => {
    let renderer: ReturnType<typeof create> | undefined;
    act(() => {
      renderer = create((<SiteFooter />) as React.ReactElement);
    });
    const links = linksOf((renderer as ReturnType<typeof create>).root);
    const urls = links.map((link) => link.url);

    expect(urls.filter((url) => url === 'https://mention.org/')).toHaveLength(1);
    expect(urls.filter((url) => url === 'https://oxy.so/')).toHaveLength(1);
    for (const link of links) expect(link).not.toHaveProperty('rel');
  });

  it('links the same URLs as the HTML without the app', () => {
    let renderer: ReturnType<typeof create> | undefined;
    act(() => {
      renderer = create((<SiteFooter />) as React.ReactElement);
    });
    const drawn = linksOf((renderer as ReturnType<typeof create>).root).map((link) => link.url);
    const footer = /<footer>.*<\/footer>/s.exec(previewOf('/'))?.[0] ?? '';
    const written = Array.from(footer.matchAll(/<a href="([^"]*)"/g), (match) => match[1]);

    expect([...drawn].sort()).toEqual([...written].sort());
  });
});
