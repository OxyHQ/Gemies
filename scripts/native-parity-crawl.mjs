#!/usr/bin/env node
// Opens the original app's routes (enumerated from packages/app/app) on one or more deployments, signed out, and
// records what each one serves. It is the "opened in a browser" half of the parity report (scripts/native-parity.mjs).
//
//   node scripts/native-parity-crawl.mjs                     HTTP mode (default): plain fetches of the served HTML and of
//                                                            the web files; writes docs/native-parity-data/crawl-http.json.
//                                                            No browser: this is what runs on a laptop.
//   CI=true node scripts/native-parity-crawl.mjs --browser   browser mode: renders every route in headless Chromium at
//                                                            390 and 1280 px and writes docs/native-parity-data/crawl.json.
//                                                            Refuses to run unless CI is set: the owner's rule is that no
//                                                            automation browser runs on his Mac. The job
//                                                            .github/workflows/native-parity.yml runs it on a runner.
//   targets: name=url pairs (default: original=https://gemies.ai new=http://localhost:4317 beta=https://beta.gemies.ai)
//   --out <file> overrides the output path.
//
// Browser mode needs playwright-core (resolved from node_modules) and a Chromium: $CHROME_BIN, or the one Playwright
// installs on the runner. Both modes are read-only GETs of public pages; neither signs in.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO, originalScreens } from './native-parity/enumerate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const browserMode = flag('--browser');
const outIdx = args.indexOf('--out');
const out =
  outIdx >= 0
    ? args.splice(outIdx, 2)[1]
    : join(REPO, `docs/native-parity-data/${browserMode ? 'crawl' : 'crawl-http'}.json`);
const targets = Object.fromEntries(
  (args.length
    ? args
    : ['original=https://gemies.ai', 'new=http://localhost:4317', 'beta=https://beta.gemies.ai']
  ).map((a) => a.split('=')),
);

if (browserMode && !process.env.CI) {
  console.error(
    'browser mode only runs in CI (GitHub Actions job native-parity.yml): no automation browser on the owner machine',
  );
  process.exit(2);
}

// Sample values for the dynamic segments: public things (a catalogue gemie, a catalogue skill) or deliberately
// unknown ids, so a missing page is a 404 state and not a leak.
const SAMPLE = {
  ':username': '@craftbot',
  ':id': '01a23f13-7d83-7dfe-93bb-b35a89a1b395',
  ':sessionId': 'sample-session',
  ':code': 'SAMPLE',
  ':token': 'x'.repeat(43),
};
const urlFor = (p) => {
  if (p === '*') return '/this-page-does-not-exist';
  if (p === '/skills/:id') return '/skills/meeting-notes';
  let u = p;
  for (const [k, v] of Object.entries(SAMPLE)) u = u.replace(k, v);
  return u;
};
const urls = [...new Set(originalScreens().map((r) => urlFor(r.path)))];
for (const e of ['/@craftbot/details', '/skills/import', '/settings/general', '/settings/memory'])
  if (!urls.includes(e)) urls.push(e);
const files = [
  '/manifest.json',
  '/robots.txt',
  '/sitemap.xml',
  '/sw.js',
  '/favicon.ico',
  '/.well-known/assetlinks.json',
  '/.well-known/apple-app-site-association',
  '/og-image.jpg',
];

const result = {
  generated: new Date().toISOString().slice(0, 10),
  source: browserMode ? 'browser' : 'http',
  targets,
  pages: {},
  files: {},
};

async function fetchFiles(origin) {
  const o = {};
  for (const f of files) {
    try {
      const r = await fetch(origin + f, { redirect: 'manual', signal: AbortSignal.timeout(15000) });
      const type = r.headers.get('content-type') ?? '';
      // The SPA fallback answers every unknown path with its index.html: that is not the file.
      o[f] = { status: r.status, type, real: r.status === 200 && !/text\/html/.test(type) };
    } catch (e) {
      o[f] = { status: 0, type: '', real: false, error: String(e.message).slice(0, 100) };
    }
  }
  return o;
}

const head = (html, re) => re.exec(html)?.[1] ?? null;
const meta = (html, n) =>
  head(
    html,
    new RegExp(`<meta[^>]+(?:name|property)=["']${n}["'][^>]+content=["']([^"']*)["']`, 'i'),
  );

if (!browserMode) {
  // HTTP mode: what the server sends. A single-page app sends the same shell for every route, so this proves the
  // route is served and what the document head says; it does NOT prove that the route renders.
  for (const [tname, origin] of Object.entries(targets)) {
    result.pages[tname] = {};
    for (const u of urls) {
      try {
        const r = await fetch(origin + u, {
          redirect: 'manual',
          signal: AbortSignal.timeout(20000),
        });
        const html = await r.text();
        result.pages[tname][u] = {
          status: r.status,
          location: r.headers.get('location'),
          bytes: html.length,
          title: head(html, /<title[^>]*>([^<]*)<\/title>/i),
          description: meta(html, 'description'),
          ogTitle: meta(html, 'og:title'),
          ogImage: meta(html, 'og:image'),
          canonical: head(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)["']/i),
          manifest: /<link[^>]+rel=["']manifest["']/i.test(html),
          themeColor: meta(html, 'theme-color'),
          lang: head(html, /<html[^>]+lang=["']([^"']*)["']/i),
        };
      } catch (e) {
        result.pages[tname][u] = { status: 0, error: String(e.message).slice(0, 120) };
      }
    }
    result.files[tname] = await fetchFiles(origin);
    process.stderr.write(`fetched ${tname} (${urls.length} urls)\n`);
  }
  writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
  process.stderr.write(`wrote ${out}\n`);
  process.exit(0);
}

// ---- browser mode (CI only)
const { chromium } = createRequire(join(here, 'x.js'))('playwright-core');
result.viewports = { mobile: [390, 844], desktop: [1280, 800] };

const classify = (r) => {
  if (r.error || r.status >= 500) return 'error';
  if (/The app could not start/i.test(r.text)) return 'error';
  if (r.textLength < 8 && r.nodes < 6) return 'blank';
  if (
    /(Abrir en gemies\.ai|Open in gemies\.ai|aún no está en la app nativa|isn.t in the native app yet)/i.test(
      r.text,
    )
  )
    return 'stub';
  if (/(page (doesn.t|does not) exist|not found|404)/i.test(r.text) && r.textLength < 400)
    return 'not-found-state';
  return 'rendered';
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || undefined,
  args: ['--no-sandbox'],
});
for (const [tname, origin] of Object.entries(targets)) {
  result.pages[tname] = {};
  for (const [vname, [w, h]] of Object.entries(result.viewports)) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'en-US' });
    for (const u of urls) {
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));
      const rec = { url: u, status: 0, finalPath: u };
      try {
        const resp = await page.goto(origin + u, { waitUntil: 'load', timeout: 25000 });
        rec.status = resp ? resp.status() : 0;
        await page.waitForTimeout(2500);
        const final = new URL(page.url());
        rec.finalPath = final.pathname + final.search;
        Object.assign(
          rec,
          await page.evaluate(() => {
            const t = (document.body.innerText || '').replace(/\s+/g, ' ').trim();
            const m = (n) =>
              document
                .querySelector(`meta[name="${n}"],meta[property="${n}"]`)
                ?.getAttribute('content') ?? null;
            return {
              text: t.slice(0, 220),
              textLength: t.length,
              nodes: document.body.querySelectorAll('*').length,
              title: document.title,
              description: m('description'),
              ogTitle: m('og:title'),
              ogImage: m('og:image'),
              canonical:
                document.querySelector('link[rel=canonical]')?.getAttribute('href') ?? null,
              themeColor: m('theme-color'),
              manifest: !!document.querySelector('link[rel=manifest]'),
              lang: document.documentElement.lang,
            };
          }),
        );
      } catch (e) {
        Object.assign(rec, {
          error: String(e.message).slice(0, 160),
          text: '',
          textLength: 0,
          nodes: 0,
        });
      }
      rec.consoleErrors = errors.length;
      rec.verdict = classify(rec);
      result.pages[tname][u] ??= {};
      result.pages[tname][u][vname] = rec;
      await page.close();
    }
    await ctx.close();
  }
  result.files[tname] = await fetchFiles(origin);
  process.stderr.write(`crawled ${tname} (${urls.length} urls x 2 viewports)\n`);
}
await browser.close();
writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
process.stderr.write(`wrote ${out}\n`);
