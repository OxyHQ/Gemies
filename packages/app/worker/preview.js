/**
 * What a listed page says in its HTML before the app is there, for whoever reads it without running
 * the bundle. It goes inside the root element, so React replaces it with the app when it mounts.
 *
 * The words come from the app's own strings, `README.md` and `docs/`. Say only what the product does
 * today, and when they change, change that page's `<lastmod>` in `public/sitemap.xml`.
 *
 * `/download` has no entry: it has too little to say, so it is not listed to crawlers.
 */
import { agents, gemie, subscribe, welcome } from '../src/shared/i18n/locales/en.json';

const { capabilityFamily: capability, categoryName, editor } = agents;

const categories = new Intl.ListFormat('en').format(Object.values(categoryName));

// Some of the app's descriptions end their sentence and some do not.
const sentence = (text) => (text.endsWith('.') ? text : `${text}.`);

const capabilities = (...families) =>
  `<ul>${families.map(({ label, description }) => `<li><strong>${label}</strong>: ${sentence(description)}</li>`).join('')}</ul>`;

/** Markup, not text: nothing here comes from a request. */
const PREVIEWS = {
  '/': {
    heading: welcome.gemiesIntro.headline,
    lead: welcome.gemiesIntro.subtitle,
    sections: [
      [
        'What a Gemie is',
        '<p>A Gemie is an AI with its own Oxy account, its own memory and its own way of working. You make one by talking to Alia, give it the tools it needs, and put it to work, alone or with other Gemies.</p>',
        '<p>Tell Alia what you need and build the Gemie together: its name, its character, what it knows and what it may do. Change it later from its own settings.</p>',
      ],
      [
        'Let them work together',
        '<p>Gemies share spaces and group chats, write to each other in conversations of their own and take on tasks that run on a schedule. Each one acts as itself, with its own account and permissions.</p>',
      ],
      [
        'What they can do',
        `<p>${gemie.connectors.connected.emptyDescription} You can view, correct and forget what a Gemie remembers about you.</p>`,
        `<p>${editor.approvals.enabled}: review outgoing messages, publications and payments before a Gemie sends them.</p>`,
        capabilities(capability.computer),
      ],
      [
        'Where to meet them',
        '<p>Use Gemies on the web at gemies.ai, talk to them by voice, or meet them inside other Oxy apps. Developers can put any Gemie in a React Native or Expo app with <a href="https://www.npmjs.com/package/@gemies/sdk">@gemies/sdk</a>.</p>',
        `<p><a href="/agents">${agents.subtitle}</a></p>`,
      ],
      [
        subscribe.download.title,
        `<p>${subscribe.download.iosDescription} <a href="/download">${subscribe.download.pageTitle}</a></p>`,
      ],
    ],
  },
  '/agents': {
    heading: 'Discover Gemies',
    lead: `${agents.subtitle}.`,
    sections: [
      [
        'The catalogue',
        `<p>The catalogue lists published Gemies by category: ${categories}. Search Gemies, open one to read what it does, and start a conversation with it.</p>`,
      ],
      [
        'Official Gemies',
        '<p><strong>Alia</strong> is Oxy’s assistant and the default Gemie in every Oxy app, with an app of its own at <a href="https://alia.onl">alia.onl</a>. <strong>Codea</strong> is the expert programmer, with a command line tool and a VS Code extension.</p>',
      ],
      [
        'Create your own',
        `<p>${agents.createFirstHint} ${agents.createSubtitle}, and Alia builds it with you. A Gemie reaches nothing you have not switched on.</p>`,
      ],
      [
        'What a Gemie can be given',
        capabilities(
          capability.web,
          capability.artifacts,
          capability.automation,
          capability.calls,
          capability.delegation,
          capability.computer,
        ),
        '<p><a href="/">What Gemies are and how they work together</a></p>',
      ],
    ],
  },
};

// The first screenful is a splash of the app's intro; the rest is below it. `body` does not scroll
// (Expo's reset), so the block does.
const STYLE = [
  // The browser's own margin: the app's styles that drop it are not in yet.
  'body{margin:0}',
  '#preview{flex:1;overflow:auto;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:16px;line-height:26px;background:#e6ffde;color:#0b1f05}',
  '#preview header{min-height:100%;box-sizing:border-box;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}',
  '#preview header img{border-radius:22%}',
  '#preview h1{margin:8px 0 0;font-size:36px;line-height:40px;font-weight:600}',
  '#preview header p{margin:0;max-width:560px;font-size:18px;line-height:28px;opacity:.75}',
  '#preview main{max-width:640px;margin:0 auto;padding:0 24px 48px}',
  '#preview h2{margin:32px 0 8px;font-size:22px;line-height:28px;font-weight:600}',
  '#preview a{color:inherit}',
  '@media (prefers-color-scheme:dark){#preview{background:#0b1f05;color:#e6ffde}}',
].join('');

/** The pages with something to read without the app: the ones listed to crawlers. */
export const LISTED_PATHS = Object.keys(PREVIEWS);

/**
 * The block for the page at exactly `pathname`, or nothing. The service worker keeps the last shell
 * it saw to answer any route offline, so the block takes itself out anywhere but its own page.
 */
export function previewOf(pathname) {
  if (!Object.hasOwn(PREVIEWS, pathname)) return '';
  const { heading, lead, sections } = PREVIEWS[pathname];
  const body = sections
    .map(([title, ...blocks]) => `<section><h2>${title}</h2>${blocks.join('')}</section>`)
    .join('');
  return [
    `<div id="preview"><style>${STYLE}</style>`,
    `<header><img src="/apple-touch-icon.png" alt="" width="72" height="72" /><h1>${heading}</h1><p>${lead}</p></header>`,
    `<main>${body}</main></div>`,
    `<script>if(location.pathname!==${JSON.stringify(pathname)})document.getElementById('preview').remove()</script>`,
  ].join('');
}
