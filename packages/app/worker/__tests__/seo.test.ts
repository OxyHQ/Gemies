import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AUTH_STATE_STORAGE_KEY } from '@oxy.so/core/session';
import { describe, expect, it } from 'vitest';
import worker from '../index.js';
import { isHandedOver, LISTED_PATHS, SESSION_STORAGE_KEY } from '../preview.js';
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
    const [oxy, organization, website, app] = JSON.parse(json)['@graph'];
    expect(oxy).toEqual({
      '@type': 'Organization',
      '@id': 'https://oxy.so/#organization',
      name: 'Oxy',
      legalName: 'Oxy Platforms, Inc.',
      url: 'https://oxy.so/',
    });
    expect(organization['@id']).toBe('https://gemies.ai/#organization');
    expect(organization.parentOrganization).toEqual({ '@id': oxy['@id'] });
    expect(organization.sameAs).toEqual(['https://github.com/OxyHQ/Gemies']);
    expect(website.publisher).toEqual({ '@id': organization['@id'] });
    expect(app.publisher).toEqual({ '@id': oxy['@id'] });
    expect(app.brand).toEqual({ '@id': organization['@id'] });
    // Nothing is claimed about price or ratings.
    expect(app).not.toHaveProperty('offers');
    expect(app).not.toHaveProperty('aggregateRating');
    expect(html.indexOf('ld+json')).toBeLessThan(html.indexOf('</head>'));
    const logo = organization.logo.url.replace('https://gemies.ai/', '');
    const png = readFileSync(fileURLToPath(new URL(`../../public/${logo}`, import.meta.url)));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([512, 512]);
  });

  it('titles the home with what Gemies is', async () => {
    expect(await page('/')).toContain(
      '<title>Gemies: AI teammates you create and put to work | Oxy</title>',
    );
  });

  it('never reads a path as a replacement pattern', async () => {
    const html = await page("/c/$&$'");
    expect(html.match(/<\/head>/g)).toHaveLength(1);
    expect(html).toContain(`href="https://gemies.ai/c/$&amp;$'"`);
  });
});

/** The words a reader without the app gets: the block's and the root's, without markup, styles or scripts. */
const wordsOf = (html: string) =>
  html
    .slice(html.indexOf('<body'))
    .replace(/<(style|script|noscript)[^>]*>.*?<\/\1>/gs, ' ')
    .replace(/<[^>]*>/g, ' ')
    .match(/[\p{L}\p{N}@][^\s]*/gu) ?? [];

describe('a listed page before the app', () => {
  it.each(LISTED_PATHS)('%s has one h1 and at least 150 words', async (path) => {
    const html = await page(path);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(wordsOf(html).length).toBeGreaterThanOrEqual(150);
    // Every string it is built from exists.
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('..<');
    expect(html).not.toContain('{{');
    expect(html).toContain(`location.pathname!=="${path}"`);
  });

  it('has a headline of its own on each', async () => {
    expect(await page('/')).toContain('<h1>Create your Gemies</h1>');
    expect(await page('/agents')).toContain('<h1>Discover Gemies</h1>');
  });

  it('answers what Gemies is on the home, at length', async () => {
    const html = await page('/');
    const questions = [...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((match) => match[1]);
    expect(questions).toContain('What is Gemies?');
    for (const question of questions) expect(question).toMatch(/\?$/);
    expect(wordsOf(html).join(' ').length).toBeGreaterThanOrEqual(3000);
  });

  it('ends in a footer that names who makes Gemies', async () => {
    const footer = /<footer>.*<\/footer>/s.exec(await page('/'))?.[0] ?? '';
    expect(footer).toContain('Gemies is made by <a href="https://oxy.so/">Oxy</a>.');
    for (const url of [
      'https://oxy.so/transparency/legal/privacy/',
      'https://oxy.so/transparency/legal/terms/',
      'https://github.com/OxyHQ/Gemies',
    ]) {
      expect(footer).toContain(`href="${url}"`);
    }
  });

  it('is on no other page', async () => {
    for (const path of ['/download', '/agents/abc', '/c/abc', '/zzz', '/toString']) {
      expect(await page(path), path).not.toContain('id="preview"');
    }
  });
});

const HIDDEN = '<style id="seo-prerender-hide">#preview{display:none!important}</style>';

describe('the block the app takes over', () => {
  it('is painted before the app: beside the root React empties, and never hidden', async () => {
    const html = await page('/');
    expect(isHandedOver('/')).toBe(true);
    expect(html).not.toContain('seo-prerender-hide');
    expect(html).not.toContain('display:none');
    expect(html).toMatch(/<div id="preview" class="handed-over">.*<div id="root">/s);
    expect(html).toContain('#preview.handed-over~#root{visibility:hidden');
  });

  it('is not painted for a browser with a session, stored where @oxy.so/core stores it', async () => {
    expect(SESSION_STORAGE_KEY).toBe(AUTH_STATE_STORAGE_KEY);
    expect(await page('/')).toContain(`localStorage.getItem("${SESSION_STORAGE_KEY}")`);
  });

  it('leaves a page the app draws differently to readers without the bundle', async () => {
    const html = await page('/agents');
    expect(isHandedOver('/agents')).toBe(false);
    expect(html.indexOf(HIDDEN)).toBeGreaterThan(html.indexOf('<head>'));
    expect(html.indexOf(HIDDEN)).toBeLessThan(html.indexOf('</head>'));
    expect(html).toContain('<noscript><style>#preview{display:block!important}</style></noscript>');
    expect(html).toMatch(/<div id="root"><div id="preview">/);
  });
});

const publicFile = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../public/${name}`, import.meta.url)), 'utf8');

const listedUrls = LISTED_PATHS.map((path) => `https://gemies.ai${path}`);

describe('what crawlers are told exists', () => {
  it('is only pages the app has and lets them index', () => {
    for (const path of LISTED_PATHS) {
      expect(Object.hasOwn(INDEXED_PAGES, path), path).toBe(true);
      expect(isAppRoute(path), path).toBe(true);
      expect(isPrivatePage(path), path).toBe(false);
    }
  });

  it('lists exactly those in the sitemap', () => {
    const urls = [...publicFile('sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    expect(urls).toEqual(listedUrls);
  });

  it('says in the sitemap when each last changed', () => {
    const dates = [...publicFile('sitemap.xml').matchAll(/<lastmod>(.*?)<\/lastmod>/g)].map(
      (m) => m[1],
    );
    expect(dates).toHaveLength(LISTED_PATHS.length);
    for (const date of dates) {
      expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Date.parse(date)).toBeLessThanOrEqual(Date.now());
    }
  });

  it('lists exactly those as the pages of llms.txt', () => {
    const text = publicFile('llms.txt');
    expect(text).toMatch(/^# Gemies\n\n> /);
    const section = text.split('## Pages')[1].split('\n## ')[0];
    expect([...section.matchAll(/\]\((.*?)\)/g)].map((m) => m[1])).toEqual(listedUrls);
  });

  it('keeps training crawlers out, but not Google-Extended or any search or answer crawler', () => {
    const groups = publicFile('robots.txt')
      .replace(/^#.*\n/gm, '')
      .split(/\n\n+/);
    const blocked = groups
      .filter((group) => /^Disallow: \/$/m.test(group))
      .flatMap((group) => [...group.matchAll(/^User-agent: (.*)$/gm)].map((m) => m[1]));
    expect(blocked).toEqual([
      'GPTBot',
      'ClaudeBot',
      'CCBot',
      'Applebot-Extended',
      'Bytespider',
      'meta-externalagent',
    ]);
    expect(groups).toContain('User-agent: *\nAllow: /');
    expect(groups).toContain('User-agent: Google-Extended\nAllow: /');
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
