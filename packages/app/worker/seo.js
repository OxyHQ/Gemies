/**
 * What a crawler or a link preview reads about a page of `gemies.ai`, written into the app shell on
 * the way out. This is the one place it is said.
 *
 * The web export is a single page (`web.output: "single"`), so Expo serves its own default
 * `index.html` and never renders an `app/+html.tsx`; the `<Head>` a screen sets only lands once the
 * bundle runs, which a link preview never waits for. Screens set their `<title>` only.
 *
 * The install tags (manifest link, `theme-color`, `apple-touch-icon`, the Apple and mobile web app
 * tags) and the service worker registration are not here: `oxy-web-pwa` writes them into the
 * exported `index.html` at build time (`package.json` `build`).
 */
import { agents, dialogs, gemies, subscribe } from '../src/shared/i18n/locales/en.json';
import { WEB_ORIGIN } from '../src/shared/platform/web-origin';
import { previewOf } from './preview.js';

/**
 * The public pages with a title and description of their own. Those that also have something to
 * read before the app (`preview.js`) are the ones `public/sitemap.xml` and `public/llms.txt` list
 * (`__tests__/seo.test.ts`).
 */
export const INDEXED_PAGES = {
  '/': { title: gemies.name, description: gemies.metaDescription },
  '/agents': { title: 'Discover Gemies', description: agents.subtitle },
  '/download': {
    title: subscribe.download.pageTitle,
    description: subscribe.download.metaDescription,
  },
};

/**
 * Pages that are one person's, or reached only through a link they were given: never indexed. A
 * shared conversation (`/shared/<token>`) is somebody's conversation handed to the people they
 * chose. Said in the response, because the page itself is the app shell.
 */
const PRIVATE_PAGE =
  /^\/(?:(?:_sitemap|authorize|c|channel-auth|forgot-password|invite|notifications|org-invite|reset-password|settings|shared)(?:\/|$)|agents\/|skills\/(?:create|import|edit)(?:\/|$)|@[^/]+\/edit$)/;

const SHARE_IMAGE = `${WEB_ORIGIN}/og-image.jpg`;

const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://oxy.so/#organization',
      name: 'Oxy',
      url: 'https://oxy.so/',
    },
    {
      '@type': 'WebSite',
      '@id': `${WEB_ORIGIN}/#website`,
      name: gemies.name,
      url: `${WEB_ORIGIN}/`,
      description: gemies.metaDescription,
      publisher: { '@id': 'https://oxy.so/#organization' },
    },
  ],
};

const escapeHtml = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** One spelling per page: no router group, no trailing slash, a literal `@`. */
function canonicalPath(pathname) {
  const path = pathname
    .replace(/\/\([^/)]*\)(?=\/|$)/g, '')
    .replace(/^\/%40/i, '/@')
    .replace(/(?<=.)\/+$/, '');
  return path || '/';
}

export function isPrivatePage(pathname) {
  return PRIVATE_PAGE.test(canonicalPath(pathname));
}

function headTags(path) {
  const { title, description } = INDEXED_PAGES[path] ?? {
    title: gemies.name,
    description: gemies.metaDescription,
  };
  const url = escapeHtml(`${WEB_ORIGIN}${path}`);
  const text = { title: escapeHtml(title), description: escapeHtml(description) };
  return [
    `<meta name="description" content="${text.description}" />`,
    `<link rel="canonical" href="${url}" />`,
    '<link rel="icon" href="/favicon.ico" sizes="any" />',
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="Gemies" />',
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:title" content="${text.title}" />`,
    `<meta property="og:description" content="${text.description}" />`,
    `<meta property="og:image" content="${SHARE_IMAGE}" />`,
    '<meta property="og:image:width" content="1200" />',
    '<meta property="og:image:height" content="630" />',
    '<meta property="og:image:alt" content="Two people arrange a pink clover, a green frog and a silver paperclip." />',
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${text.title}" />`,
    `<meta name="twitter:description" content="${text.description}" />`,
    `<meta name="twitter:image" content="${SHARE_IMAGE}" />`,
    `<script type="application/ld+json">${JSON.stringify(STRUCTURED_DATA).replaceAll('<', '\\u003c')}</script>`,
    '<style id="seo-prerender-hide">#preview{display:none!important}</style>',
    '<noscript><style>#preview{display:flex!important}</style></noscript>',
  ].join('');
}

const setTitle = (html, title) =>
  html.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(title)}</title>`);

// Replacer functions throughout: a path may hold `$&`, which a replacement string would expand.
const appendToHead = (html, tags) => html.replace('</head>', () => `${tags}</head>`);

/** The shell of a page the app has, with that page's metadata. */
export function renderPage(shell, pathname) {
  const path = canonicalPath(pathname);
  const title = INDEXED_PAGES[path]?.title;
  const html = appendToHead(title ? setTitle(shell, title) : shell, headTags(path));
  return html.replace('<div id="root">', () => `<div id="root">${previewOf(pathname)}`);
}

/** The shell for a path that is nothing: the app still draws what it draws for it. */
export function renderNotFound(shell) {
  return appendToHead(
    setTitle(shell, dialogs.notFound.pageTitle),
    '<meta name="robots" content="noindex" /><link rel="icon" href="/favicon.ico" sizes="any" />',
  );
}
