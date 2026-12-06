import { WEB_ORIGIN } from '../src/shared/platform/web-origin';
import { isAppRoute } from './routes.js';
import { isPrivatePage, renderNotFound, renderPage } from './seo.js';

/**
 * Files `@gemies/sdk` loads from this origin in every app that embeds it: the voice call's
 * worklets (`/sdk/voice-worklets/<revision>.js`). A cross-origin `audioWorklet.addModule` needs
 * CORS to run at all.
 */
const SHARED_PREFIXES = ['/sdk/'];

/**
 * Paths whose file name carries a hash of its content, so a name is never reused for other bytes:
 * the SDK's voice worklets (`<16 hex>.js`, committed and append-only, see
 * `scripts/stamp-voice-worklets.mjs`) and Expo's web export (`/_expo/static/…-<32 hex>.js|css`,
 * `/assets/….<32 hex>.png`). Entry files — `index.html`, `public/` — are not here and keep the
 * asset server's revalidate-every-time default.
 */
const HASHED = [
  /^\/sdk\/voice-worklets\/[0-9a-f]{16}\.js$/,
  /^\/_expo\/static\/.+-[0-9a-f]{32}\.[a-z0-9]+$/,
  /^\/assets\/.+\.[0-9a-f]{32}\.[a-z0-9]+$/,
];
const IMMUTABLE = 'public, max-age=31536000, immutable';

/**
 * Hosts this Worker answers only with a permanent redirect to the app's one origin. `www.gemies.ai`
 * is a custom domain of this Worker (`wrangler.toml`) so that the name people type works, but the
 * app runs on the apex only: that is the origin Oxy's application registry and the API's CORS
 * list admit, and a second origin would be a second session store.
 */
const REDIRECT_HOSTS = new Set(['www.gemies.ai']);

/** Legal paths that live on oxy.so instead of gemies.ai. */
const LEGAL = {
  '/terms': 'https://oxy.so/transparency/legal/terms/',
  '/terms/': 'https://oxy.so/transparency/legal/terms/',
  '/privacy': 'https://oxy.so/transparency/legal/privacy/',
  '/privacy/': 'https://oxy.so/transparency/legal/privacy/',
};

/**
 * Return a 301 for known legal paths (GET / HEAD only). The caller must check the host: this
 * function operates on the URL, not on which host the request arrived on.
 */
export function legalRedirect(url, method) {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const pathname = new URL(url).pathname;
  const destination = LEGAL[pathname];
  if (destination === undefined) return null;
  return new Response(null, { status: 301, headers: { location: destination } });
}

/**
 * The app shell under the request's own URL, with `status` and that page's metadata (`seo.js`). It
 * is the asset server's `/` document, asked for without the request's validators: the bytes sent
 * are not that file's, so neither is its ETag.
 *
 * The asset server is never asked for an app route: it answers a path holding `@` (`/@pepe`) with
 * a 307 to `/%40pepe`.
 */
async function appShell(url, env, status) {
  const shell = await env.ASSETS.fetch(new Request(new URL('/', url)));
  if (!shell.ok) return shell;
  const html = await shell.text();
  const found = status === 200;
  const page = new Response(found ? renderPage(html, url.pathname) : renderNotFound(html), {
    status,
    headers: shell.headers,
  });
  page.headers.delete('content-length');
  page.headers.delete('etag');
  if (!found) {
    page.headers.set('Cache-Control', 'no-store');
    page.headers.set('X-Robots-Tag', 'noindex');
  } else if (isPrivatePage(url.pathname)) {
    page.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return page;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (REDIRECT_HOSTS.has(url.hostname)) {
      return Response.redirect(`${WEB_ORIGIN}${url.pathname}${url.search}`, 301);
    }
    const { pathname } = url;
    const legal = legalRedirect(request.url, request.method);
    if (legal) return legal;
    const isDocumentRequest = request.method === 'GET' || request.method === 'HEAD';
    if (isDocumentRequest && isAppRoute(pathname)) return appShell(url, env, 200);

    // A file, or nothing at all (`not_found_handling = "none"`).
    const response = await env.ASSETS.fetch(request);
    const hashed = HASHED.some((pattern) => pattern.test(pathname));
    if (response.status === 404 && isDocumentRequest) {
      if (!hashed) return appShell(url, env, 404);
      // A file this deploy does not have (an old tab asking for last release's chunk): say so, and
      // let nothing keep it, rather than hand HTML to a script tag.
      return new Response('Not found', {
        status: 404,
        headers: { 'cache-control': 'no-store', 'content-type': 'text/plain' },
      });
    }
    const shared = SHARED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
    if (!shared && !hashed) return response;
    const served = new Response(response.body, response);
    if (shared) served.headers.set('Access-Control-Allow-Origin', '*');
    // A hashed name's bytes never change, so a browser keeps them and never asks again. The asset
    // server's default (`max-age=0, must-revalidate`) made a returning visitor revalidate every
    // one.
    if (hashed && (response.status === 200 || response.status === 304)) {
      served.headers.set('Cache-Control', IMMUTABLE);
    }
    return served;
  },
};
