import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import worker from '../index.js';
import { isAppRoute } from '../routes.js';
import { INDEXED_PAGES, isPrivatePage } from '../seo.js';
import { assets } from './assets';

const page = async (path: string) =>
  (await worker.fetch(new Request(`https://gemies.ai${path}`), assets())).text();

const descriptionOf = (html: string) =>
  [...html.matchAll(/<meta name="description" content="([^"]*)"/g)].map((match) => match[1]);

describe("a page's head, written by the Worker", () => {
  it('names its own canonical URL, without the query, and the share card', async () => {
    const html = await page('/c/abc?threadId=1');
    expect(html).toContain('<link rel="canonical" href="https://gemies.ai/c/abc" />');
    expect(html).toContain('<meta property="og:url" content="https://gemies.ai/c/abc" />');
    expect(html).toContain('<meta property="og:image" content="https://gemies.ai/og-image.jpg" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html.indexOf('og:image')).toBeLessThan(html.indexOf('</head>'));
    expect(descriptionOf(html)).toHaveLength(1);
  });

  it('spells a page one way', async () => {
    expect(await page('/%40pepe/details/')).toContain('href="https://gemies.ai/@pepe/details"');
    expect(await page('/(app)/agents')).toContain('href="https://gemies.ai/agents"');
  });

  it('gives every indexed page its own title and one description of its own', async () => {
    const descriptions = new Set<string>();
    for (const [path, { title }] of Object.entries(INDEXED_PAGES)) {
      const html = await page(path);
      expect(html, path).toContain(`<title>${title}</title>`);
      expect(descriptionOf(html), path).toHaveLength(1);
      descriptions.add(descriptionOf(html)[0]);
    }
    expect(descriptions.size).toBe(Object.keys(INDEXED_PAGES).length);
  });

  it('says who and what the site is', async () => {
    const html = await page('/');
    const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)?.[1] ?? '';
    const types = JSON.parse(json)['@graph'].map((node: { '@type': string }) => node['@type']);
    expect(types).toEqual(['Organization', 'WebSite']);
    expect(html.indexOf('ld+json')).toBeLessThan(html.indexOf('</head>'));
  });

  it('never reads a path as a replacement pattern', async () => {
    const html = await page("/c/$&$'");
    expect(html.match(/<\/head>/g)).toHaveLength(1);
    expect(html).toContain(`href="https://gemies.ai/c/$&amp;$'"`);
  });
});

describe('the home before the app', () => {
  it('has the headline and the value proposition inside the root element', async () => {
    const html = await page('/');
    expect(html).toMatch(/<div id="root"><div id="home-preview">/);
    expect(html).toContain('<h1>Create your Gemies</h1>');
    expect(html).toContain('Let them work together. Gemies are AI teammates you shape');
  });

  it('is on no other page', async () => {
    for (const path of ['/agents', '/download', '/c/abc', '/zzz']) {
      expect(await page(path), path).not.toContain('home-preview');
    }
  });
});

const publicFile = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../public/${name}`, import.meta.url)), 'utf8');

const indexedUrls = Object.keys(INDEXED_PAGES).map((path) => `https://gemies.ai${path}`);

describe('what crawlers are told exists', () => {
  it('is only pages the app has and lets them index', () => {
    for (const path of Object.keys(INDEXED_PAGES)) {
      expect(isAppRoute(path), path).toBe(true);
      expect(isPrivatePage(path), path).toBe(false);
    }
  });

  it('lists exactly those in the sitemap', () => {
    const urls = [...publicFile('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(urls).toEqual(indexedUrls);
  });

  it('lists exactly those as the pages of llms.txt', () => {
    const text = publicFile('llms.txt');
    expect(text).toMatch(/^# Gemies\n\n> /);
    const section = text.split('## Pages')[1].split('\n## ')[0];
    expect([...section.matchAll(/\]\((.*?)\)/g)].map((m) => m[1])).toEqual(indexedUrls);
  });

  it('points robots at that sitemap alone', () => {
    expect(publicFile('robots.txt').match(/^Sitemap: .*$/gm)).toEqual([
      'Sitemap: https://gemies.ai/sitemap.xml',
    ]);
  });
});

describe('a private page is never indexed', () => {
  it.each(['/settings', '/c/abc', '/shared/abc', '/invite/abc', '/agents/abc', '/@pepe/edit'])(
    '%s',
    async (path) => {
      const response = await worker.fetch(new Request(`https://gemies.ai${path}`), assets());
      expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    },
  );

  it.each(['/', '/agents', '/download', '/@pepe', '/@pepe/details', '/skills/pdf-tools'])(
    'but %s may be',
    async (path) => {
      const response = await worker.fetch(new Request(`https://gemies.ai${path}`), assets());
      expect(response.headers.get('X-Robots-Tag')).toBeNull();
    },
  );
});
