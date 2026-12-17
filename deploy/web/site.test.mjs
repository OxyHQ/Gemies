/**
 * The built Bloom web app's Worker (`packages/native/.bloom/dist/web-worker/index.js`, Bloom ADR 0013) answers what the
 * Expo web app's Worker answered on gemies.ai (main's `packages/app/worker/__tests__`): the site's files as files, the
 * SDK's voice worklets under their hash, the legal pages' 301 to oxy.so, the app's page for its routes, a real 404 for
 * an address no route has, and `noindex` on the beta. Run after `deploy/web/build.sh`:
 *
 *   node --test deploy/web/site.test.mjs
 *
 * The asset binding is the build's directory, read as Cloudflare's asset server would serve it; the Worker adds what
 * bloom.json's `web` says (its `headers`, its `hostRedirects`), checked here on its answers and on a deployment by `verify.sh`.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'packages', 'native', '.bloom', 'dist');
const web = join(dist, 'web');
const workerFile = join(dist, 'web-worker', 'index.js');
assert.ok(existsSync(workerFile), `${workerFile} is missing: run deploy/web/build.sh first`);
const worker = (await import(pathToFileURL(workerFile).href)).default;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.css': 'text/css; charset=utf-8',
};

/** The build's files as the asset server answers them: a file by its path, else a 404 (`not_found_handling = "none"`). */
const ASSETS = {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    const file = join(web, decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(web) || !existsSync(file) || !statSync(file).isFile()) {
      return new Response('Not found', { status: 404 });
    }
    return new Response(readFileSync(file), {
      headers: {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'public, max-age=0, must-revalidate',
      },
    });
  },
};

const ask = (path, { host = 'gemies.ai', method = 'GET', headers = {} } = {}) =>
  worker.fetch(
    new Request(`https://${host}${path}`, { method, headers, redirect: 'manual' }),
    { ASSETS },
    {
      waitUntil() {},
    },
  );

const LEGAL = {
  '/terms': 'https://oxy.so/transparency/legal/terms/',
  '/terms/': 'https://oxy.so/transparency/legal/terms/',
  '/privacy': 'https://oxy.so/transparency/legal/privacy/',
  '/privacy/': 'https://oxy.so/transparency/legal/privacy/',
};

describe('the legal pages (main: legal-redirect.test.ts)', () => {
  for (const [path, location] of Object.entries(LEGAL)) {
    it(`${path} is a 301 to oxy.so`, async () => {
      const response = await ask(path);
      assert.equal(response.status, 301);
      assert.equal(response.headers.get('location'), location);
    });
  }
  it('a HEAD is the same 301', async () => {
    assert.equal((await ask('/terms', { method: 'HEAD' })).status, 301);
  });
});

describe('www (main: the Expo Worker kept www.gemies.ai for its 301)', () => {
  it('is a 301 to the apex with the path and the query', async () => {
    const response = await ask('/@alia/details?x=1', { host: 'www.gemies.ai' });
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('location'), 'https://gemies.ai/@alia/details?x=1');
  });
});

describe("the site's files (main: status.test.ts)", () => {
  const files = {
    '/robots.txt': 'text/plain',
    '/sitemap.xml': 'application/xml',
    '/llms.txt': 'text/plain',
    '/manifest.json': 'application/json',
    '/manifest.webmanifest': 'application/manifest+json',
    '/og-image.jpg': 'image/jpeg',
    '/apple-touch-icon.png': 'image/png',
    '/favicon.ico': 'image/x-icon',
  };
  for (const [path, type] of Object.entries(files)) {
    it(`${path} is the file, never the app's page`, async () => {
      const response = await ask(path);
      assert.equal(response.status, 200);
      assert.ok(response.headers.get('content-type').startsWith(type));
    });
  }

  it('a file the build does not have is a 404 to a script or an image, never the app', async () => {
    for (const dest of ['image', 'script']) {
      const response = await ask('/icon-9.png', { headers: { 'sec-fetch-dest': dest } });
      assert.equal(response.status, 404, dest);
      assert.ok(!(response.headers.get('content-type') ?? '').startsWith('text/html'), dest);
    }
  });

  it("manifest.json's icons are files of the build", async () => {
    const manifest = JSON.parse(readFileSync(join(web, 'manifest.json'), 'utf8'));
    assert.ok(manifest.icons.length > 0);
    for (const { src } of manifest.icons) {
      const response = await ask(src);
      assert.equal(response.status, 200, src);
      assert.ok(response.headers.get('content-type').startsWith('image/'), src);
    }
  });

  it('robots.txt names the sitemap, and the sitemap only pages the app answers', async () => {
    assert.match(
      readFileSync(join(web, 'robots.txt'), 'utf8'),
      /^Sitemap: https:\/\/gemies\.ai\/sitemap\.xml$/m,
    );
    const listed = [
      ...readFileSync(join(web, 'sitemap.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g),
    ].map((m) => m[1]);
    assert.ok(listed.length > 0);
    for (const address of listed) {
      const url = new URL(address);
      assert.equal(url.origin, 'https://gemies.ai');
      assert.equal((await ask(url.pathname)).status, 200, address);
    }
  });

  it("llms.txt's pages on gemies.ai are pages the app answers", async () => {
    const pages = [
      ...readFileSync(join(web, 'llms.txt'), 'utf8').matchAll(/\((https:\/\/gemies\.ai[^)]*)\)/g),
    ];
    assert.ok(pages.length > 0);
    for (const [, address] of pages)
      assert.equal((await ask(new URL(address).pathname)).status, 200, address);
  });
});

describe("the SDK's voice worklets (main: voice-worklets-served.test.ts)", () => {
  const served = join(web, 'sdk', 'voice-worklets');
  const hashOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

  it("serves the SDK's current worklets under the revision the SDK names", async () => {
    const source = readFileSync(join(root, 'packages', 'sdk', 'worklets', 'voice-processors.js'));
    const named = /VOICE_WORKLETS_REVISION = '([0-9a-f]{16})'/.exec(
      readFileSync(join(root, 'packages', 'sdk', 'src', 'lib', 'voice-worklets.ts'), 'utf8'),
    )?.[1];
    assert.equal(named, hashOf(source));
    const response = await ask(`/sdk/voice-worklets/${named}.js`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith('text/javascript'));
  });

  it('names every served revision by its own content hash', () => {
    const files = readdirSync(served);
    assert.ok(files.length > 0);
    for (const file of files) {
      assert.match(file, /^[0-9a-f]{16}\.js$/);
      assert.equal(hashOf(readFileSync(join(served, file))), file.replace(/\.js$/, ''));
    }
  });

  it("gives them open CORS and a year, `immutable` (bloom.json's `web.headers`)", async () => {
    for (const file of readdirSync(served)) {
      const response = await ask(`/sdk/voice-worklets/${file}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('access-control-allow-origin'), '*');
      assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    }
  });
});

describe("the app's pages (main: status.test.ts, seo.test.ts)", () => {
  for (const path of [
    '/',
    '/agents',
    '/@alia',
    '/@alia/details',
    '/c/abc',
    '/settings',
    '/shared/token',
    '/skills',
  ]) {
    it(`${path} is the app's page, 200`, async () => {
      const response = await ask(path);
      assert.equal(response.status, 200);
      assert.ok(response.headers.get('content-type').startsWith('text/html'));
      assert.equal(response.headers.get('x-robots-tag'), null);
      assert.match(await response.text(), /<title>Gemies<\/title>/);
    });
  }

  for (const path of ['/nope/nothing', '/agents/a/b', '/c/a/b/c']) {
    it(`${path} is a real 404 with noindex, its body still the app`, async () => {
      const response = await ask(path);
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('x-robots-tag'), 'noindex');
      assert.match(await response.text(), /entry\.js/);
    });
  }

  it("a chunk of another release is a 404 that is not the app's page", async () => {
    const response = await ask('/chunk-notthere.js');
    assert.equal(response.status, 404);
    assert.ok(response.headers.get('content-type').startsWith('text/plain'));
  });

  it('a hashed chunk is kept a year', async () => {
    const chunk = readdirSync(web).find((file) => /^chunk-[a-z0-9]+\.js$/.test(file));
    assert.ok(chunk);
    assert.equal(
      (await ask(`/${chunk}`)).headers.get('cache-control'),
      'public, max-age=31536000, immutable',
    );
  });

  it('the beta is noindex on every answer', async () => {
    for (const path of ['/', '/robots.txt', '/agents']) {
      assert.equal(
        (await ask(path, { host: 'beta.gemies.ai' })).headers.get('x-robots-tag'),
        'noindex, nofollow',
      );
    }
  });
});
