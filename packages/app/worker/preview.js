/**
 * What a listed page says in its HTML before the app is there, for whoever reads it without running
 * the bundle.
 *
 * The home's is what the app's signed-out home then draws (`src/shared/content/gemies-home.ts`), so
 * it stays in view until the app has painted the same words and takes it away
 * (`use-prerender-handover.ts`). It sits beside the root element, which React empties when it
 * mounts. `/agents` says something its screen does not, so its block goes inside the root and is
 * never shown to a browser that runs the bundle (`seo.js`).
 *
 * The words come from the app's own strings, `README.md` and `docs/`. Say only what the product does
 * today, and when they change, change that page's `<lastmod>` in `public/sitemap.xml`.
 *
 * `/download` has no entry: it has too little to say, so it is not listed to crawlers.
 */
import en from '../src/shared/i18n/locales/en.json';
import { gemiesHomeSections } from '../src/shared/content/gemies-home';
import {
  OXY_PRIVACY_URL,
  OXY_TERMS_URL,
  OXY_URL,
  SOURCE_CODE_URL,
} from '../src/shared/platform/oxy-links';

const { agents, gemies, welcome } = en;
const { capabilityFamily: capability, categoryName } = agents;

const categories = new Intl.ListFormat('en').format(Object.values(categoryName));

// Some of the app's descriptions end their sentence and some do not.
const sentence = (text) => (text.endsWith('.') ? text : `${text}.`);

const list = (items) =>
  `<ul>${items.map(({ label, description }) => `<li><strong>${label}</strong>: ${description}</li>`).join('')}</ul>`;

const capabilities = (...families) =>
  list(families.map(({ label, description }) => ({ label, description: sentence(description) })));

/** The catalogue string at `key`, in English: what `t` gives the app for a reader of it. */
const translate = (key, values = {}) =>
  key
    .split('.')
    .reduce((node, part) => node[part], en)
    .replace(/\{\{(\w+)\}\}/g, (_, name) => values[name]);

const inline = (segment) =>
  typeof segment === 'string' ? segment : `<a href="${segment.href}">${segment.text}</a>`;

const blockOf = (block) =>
  block.kind === 'list' ? list(block.items) : `<p>${block.segments.map(inline).join('')}</p>`;

const sectionOf = (title, blocks) => `<section><h2>${title}</h2>${blocks.join('')}</section>`;

const FOOTER = [
  '<footer>',
  `<p>${gemies.footer.madeBy} <a href="${OXY_URL}">Oxy</a>.</p>`,
  `<nav><a href="${OXY_PRIVACY_URL}">${gemies.footer.privacy}</a> <a href="${OXY_TERMS_URL}">${gemies.footer.terms}</a> <a href="${SOURCE_CODE_URL}">${gemies.footer.sourceCode}</a></nav>`,
  '</footer>',
].join('');

/** Markup, not text: nothing here comes from a request. */
const PREVIEWS = {
  '/': {
    image: '<img src="/welcome/gemies-poster.webp" alt="" class="art" width="240" height="240" />',
    heading: welcome.gemiesIntro.headline,
    lead: welcome.gemiesIntro.subtitle,
    sections: gemiesHomeSections(translate).map(({ question, blocks }) =>
      sectionOf(question, blocks.map(blockOf)),
    ),
    footer: FOOTER,
  },
  '/agents': {
    image: '<img src="/apple-touch-icon.png" alt="" class="icon" width="72" height="72" />',
    heading: 'Discover Gemies',
    lead: `${agents.subtitle}.`,
    sections: [
      sectionOf('The catalogue', [
        `<p>The catalogue lists published Gemies by category: ${categories}. Search Gemies, open one to read what it does, and start a conversation with it.</p>`,
      ]),
      sectionOf('Official Gemies', [
        '<p><strong>Alia</strong> is Oxy’s assistant and the default Gemie in every Oxy app, with an app of its own at <a href="https://alia.onl">alia.onl</a>. <strong>Codea</strong> is the expert programmer, with a command line tool and a VS Code extension.</p>',
      ]),
      sectionOf('Create your own', [
        `<p>${agents.createFirstHint} ${agents.createSubtitle}, and Alia builds it with you. A Gemie reaches nothing you have not switched on.</p>`,
      ]),
      sectionOf('What a Gemie can be given', [
        capabilities(
          capability.web,
          capability.artifacts,
          capability.automation,
          capability.calls,
          capability.delegation,
          capability.computer,
        ),
        '<p><a href="/">What Gemies are and how they work together</a></p>',
      ]),
    ],
    footer: FOOTER,
  },
};

/** The paths whose block the app takes over: it draws the same words. */
const HANDED_OVER = new Set(['/']);

export const isHandedOver = (pathname) => HANDED_OVER.has(pathname);

// The shape of the app's signed-out home (`welcome-intro.tsx`, `gemies-home-sections.tsx`,
// `site-footer.tsx`), so that the app taking over moves as little as it can. From `lg` up the app
// has its sidebar, so room is left for it.
const STYLE = [
  // The browser's own margin: the app's styles that drop it are not in yet.
  'body{margin:0;background:#e6ffde}',
  '#preview{box-sizing:border-box;min-height:100vh;font-family:var(--bloom-font-sans,Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);font-size:16px;line-height:26px;background:#e6ffde;color:#0b1f05}',
  '#preview header{min-height:calc(100vh - 140px);box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px 28px;text-align:center}',
  '#preview .icon{border-radius:22%}',
  '#preview .art{width:180px;height:180px;object-fit:contain}',
  '#preview h1{margin:4px 0 0;font-size:36px;line-height:40px;font-weight:300}',
  '#preview header p{margin:0;max-width:560px;font-size:18px;line-height:28px;opacity:.75}',
  // Where the app puts its button.
  '#preview header::after{content:"";height:48px}',
  '#preview main{box-sizing:border-box;max-width:640px;margin:0 auto;padding:0 24px 24px}',
  '#preview section{padding-top:32px}',
  '#preview section>*{margin:0 0 16px}',
  '#preview h2{font-size:22px;line-height:28px;font-weight:600}',
  '#preview ul{padding:0;list-style:none}',
  '#preview li{margin:0 0 4px}',
  '#preview a{color:inherit}',
  '#preview footer{padding:0 24px 16px;font-size:13px;line-height:20px;text-align:center}',
  '#preview footer p{margin:0 0 4px}',
  '#preview footer nav{display:flex;flex-wrap:wrap;justify-content:center;column-gap:16px}',
  '@media (min-width:768px){#preview .art{width:240px;height:240px}#preview h1{font-size:48px;line-height:48px}#preview header p{font-size:20px}}',
  // The app's sidebar on one side and the inset of the card it draws the page in on the other.
  '@media (min-width:1024px){#preview.handed-over{padding:0 12px 0 260px}#preview.handed-over header{margin-top:12px}}',
  '@media (prefers-color-scheme:dark){body,#preview{background:#1f391c;color:#d6f8c6}}',
  // The app boots out of sight, and at its real size, behind the block it is about to take over.
  '#preview.handed-over~#root{visibility:hidden;position:fixed;inset:0}',
].join('');

/** The pages with something to read without the app: the ones listed to crawlers. */
export const LISTED_PATHS = Object.keys(PREVIEWS);

/** Where the web build keeps a session (`@oxy.so/core`'s `AUTH_STATE_STORAGE_KEY`). */
export const SESSION_STORAGE_KEY = 'oxy.auth.v1';

/**
 * The block takes itself out anywhere but its own page: the service worker keeps the last shell it
 * saw to answer any route offline. The home's also goes, before it is painted, for a browser with a
 * session: what follows for that person is their conversations, not this.
 */
const removalScript = (pathname) => {
  const elsewhere = `location.pathname!==${JSON.stringify(pathname)}`;
  const gone = isHandedOver(pathname)
    ? `${elsewhere}||localStorage.getItem(${JSON.stringify(SESSION_STORAGE_KEY)})`
    : elsewhere;
  return `<script>try{if(${gone})document.getElementById('preview').remove()}catch{}</script>`;
};

/** The block for the page at exactly `pathname`, or nothing. */
export function previewOf(pathname) {
  if (!Object.hasOwn(PREVIEWS, pathname)) return '';
  const { image, heading, lead, sections, footer } = PREVIEWS[pathname];
  const handedOver = isHandedOver(pathname) ? ' class="handed-over"' : '';
  return [
    `<div id="preview"${handedOver}><style>${STYLE}</style>`,
    `<header>${image}<h1>${heading}</h1><p>${lead}</p></header>`,
    `<main>${sections.join('')}</main>${footer}</div>`,
    removalScript(pathname),
  ].join('');
}
