import { describe, expect, it } from 'vitest';
import worker from '../index.js';
import { assets } from './assets';

const get = (path: string, files?: Record<string, string>) =>
  worker.fetch(new Request(`https://gemies.ai${path}`), assets(files));

describe('a page of the app is a 200', () => {
  it.each([
    '/',
    '/agents',
    '/agents/',
    '/download',
    '/subscribe',
    '/connectors',
    '/notifications',
    '/settings',
    '/settings/usage?success=true',
    '/settings/accounts',
    '/forgot-password',
    '/reset-password?token=abc',
    '/authorize?token=abc&channel=discord',
    '/channel-auth',
    '/c/01a2391d-2a63-7c79-a3ab-2be145b34283',
    '/agents/01a2391d-2a63-7c79-a3ab-2be145b34283',
    '/agents/edit/abc',
    '/agents/computer/abc',
    '/agents/session/abc',
    '/skills/create',
    '/skills/import',
    '/skills/pdf-tools',
    '/skills/edit/abc',
    '/invite/ABC123',
    '/org-invite/abc',
    '/shared/abc123',
    '/@pepe',
    '/%40pepe',
    '/@pepe?threadId=1',
    '/@pepe.bot',
    '/@pepe/details',
    '/@pepe/edit',
    '/_sitemap',
  ])('%s', async (path) => {
    const response = await get(path);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<div id="root">');
  });
});

describe('a path that is nothing is a 404', () => {
  it.each([
    '/zzz-not-a-route-404',
    // `[username]` takes an `@handle`, not any one segment.
    '/register',
    '/library',
    '/developers/documentation',
    '/pepe/details',
    '/@',
    '/@pepe/nope',
    '/settings/nope',
    '/c',
    '/shared',
    '/agents/abc/nope',
    '/missing.js',
    '/.well-known/assetlinks.json',
    '/__tests__/one-header.test',
  ])('%s', async (path) => {
    const response = await get(path);
    expect(response.status).toBe(404);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    // Still the app, which draws its own not-found screen.
    const html = await response.text();
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).not.toContain('rel="canonical"');
  });

  it('says so in plain text for a chunk this deploy does not have', async () => {
    const response = await get(`/_expo/static/js/web/gone-${'0'.repeat(32)}.js`);
    expect(response.status).toBe(404);
    expect(response.headers.get('content-type')).toBe('text/plain');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });
});

const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'public, max-age=0, must-revalidate';

/** An asset server that answers this one response, whatever is asked. */
const answering = (response: Response) => ({ ASSETS: { fetch: async () => response } });
const asset = (status = 200) =>
  new Response(status === 304 ? null : 'bytes', {
    status,
    headers: { 'cache-control': REVALIDATE, etag: '"abc"' },
  });
const serve = (path: string, response: Response) =>
  worker.fetch(new Request(`https://gemies.ai${path}`), answering(response));

describe('a file the export has', () => {
  it('keeps the asset stream, its headers and the binding errors', async () => {
    const response = asset();
    const request = new Request('https://gemies.ai/assets/app.js');
    expect(await worker.fetch(request, answering(response))).toBe(response);
    const failure = new Error('asset binding failure');
    const failing = { ASSETS: { fetch: async () => Promise.reject(failure) } };
    await expect(worker.fetch(request, failing)).rejects.toBe(failure);
  });

  it.each([
    '/_expo/static/js/web/index-b4703dcbb2781575faf678d4b468b831.js',
    '/_expo/static/css/global-05f0886e18b70fd6baa79d66fc497c4e.css',
    '/assets/__node_modules/expo-router/assets/back-icon.35ba0eaec5a4f5ed12ca16fabeae451d.png',
  ])('is cached for a year when its name is hashed: %s', async (path) => {
    const response = await serve(path, asset());
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(response.headers.get('etag')).toBe('"abc"');
    expect(await response.text()).toBe('bytes');
  });

  it('is open to the apps that embed the SDK under /sdk/, a revalidation included', async () => {
    const response = await serve('/sdk/voice-worklets/543d4a8e42937e99.js', asset(304));
    expect(response.status).toBe(304);
    expect(response.headers.get('cache-control')).toBe(IMMUTABLE);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
  });

  it.each(['/index.html', '/sw.js', '/llms.txt', '/agent-avatar-reference.png'])(
    'keeps revalidating when it is an entry file: %s',
    async (path) => {
      const response = await serve(path, asset());
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe(REVALIDATE);
    },
  );
});
