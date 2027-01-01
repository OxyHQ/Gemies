/**
 * What a listed page says in its HTML to whoever reads it without running the bundle. It is in a
 * `<noscript>`, so a browser that runs the app never draws it: people see the app, and what a
 * crawler reads after JavaScript is what the app draws. The home's words are the same ones the app's
 * signed-out home draws (`src/shared/content/gemies-home.ts`).
 *
 * The words come from the app's own strings, `README.md` and `docs/`. Say only what the product does
 * today, and when they change, change that page's `<lastmod>` in `public/sitemap.xml`.
 *
 * `/download` has no entry: it has too little to say, so it is not listed to crawlers.
 */
import en from '../src/shared/i18n/locales/en.json';
import { gemiesHomeSections } from '../src/shared/content/gemies-home';
import {
  MENTION_NAME,
  MENTION_URL,
  OXY_HEALTH_PRIVACY_URL,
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
  `<nav><a href="${MENTION_URL}">${MENTION_NAME}</a> <a href="${OXY_PRIVACY_URL}">${gemies.footer.privacy}</a> <a href="${OXY_HEALTH_PRIVACY_URL}">${gemies.footer.healthPrivacy}</a> <a href="${OXY_TERMS_URL}">${gemies.footer.terms}</a> <a href="${SOURCE_CODE_URL}">${gemies.footer.sourceCode}</a></nav>`,
  '</footer>',
].join('');

/** Markup, not text: nothing here comes from a request. */
const PREVIEWS = {
  '/': {
    heading: welcome.gemiesIntro.headline,
    lead: welcome.gemiesIntro.subtitle,
    sections: gemiesHomeSections(translate).map(({ question, blocks }) =>
      sectionOf(question, blocks.map(blockOf)),
    ),
    footer: FOOTER,
  },
  '/agents': {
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

const STYLE = [
  // The browser's own margin, and the room the app's root keeps: neither is wanted without the app.
  'body{margin:0;background:#e6ffde}',
  '#root{min-height:0!important}',
  '#preview{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:16px;line-height:26px;background:#e6ffde;color:#0b1f05}',
  '#preview header{display:flex;flex-direction:column;align-items:center;gap:12px;padding:64px 24px 16px;text-align:center}',
  '#preview header img{border-radius:22%}',
  '#preview h1{margin:8px 0 0;font-size:36px;line-height:40px;font-weight:600}',
  '#preview header p{margin:0;max-width:560px;font-size:18px;line-height:28px;opacity:.75}',
  '#preview main{max-width:640px;margin:0 auto;padding:0 24px 24px}',
  '#preview h2{margin:32px 0 8px;font-size:22px;line-height:28px;font-weight:600}',
  '#preview a{color:inherit}',
  '#preview footer{padding:24px 24px 48px;font-size:14px;line-height:22px;text-align:center}',
  '#preview footer p{margin:0 0 8px}',
  '#preview footer nav{display:flex;flex-wrap:wrap;justify-content:center;gap:16px}',
  '@media (prefers-color-scheme:dark){body,#preview{background:#0b1f05;color:#e6ffde}}',
].join('');

/** The pages with something to read without the app: the ones listed to crawlers. */
export const LISTED_PATHS = Object.keys(PREVIEWS);

/** The block for the page at exactly `pathname`, or nothing. */
export function previewOf(pathname) {
  if (!Object.hasOwn(PREVIEWS, pathname)) return '';
  const { heading, lead, sections, footer } = PREVIEWS[pathname];
  return [
    `<noscript><div id="preview"><style>${STYLE}</style>`,
    `<header><img src="/apple-touch-icon.png" alt="" width="72" height="72" /><h1>${heading}</h1><p>${lead}</p></header>`,
    `<main>${sections.join('')}</main>${footer}</div></noscript>`,
  ].join('');
}
