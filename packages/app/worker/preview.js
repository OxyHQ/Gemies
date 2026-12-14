/**
 * What a listed page says in its HTML before the app is there, for whoever reads it without running
 * the bundle. It goes inside the root element, so React replaces it with the app when it mounts.
 *
 * The words come from the app's own strings, `README.md` and `docs/`. Say only what the product does
 * today, and when they change, change that page's `<lastmod>` in `public/sitemap.xml`.
 *
 * `/download` has no entry: it has too little to say, so it is not listed to crawlers.
 */
import { agents, gemies, welcome } from '../src/shared/i18n/locales/en.json';
import {
  OXY_PRIVACY_URL,
  OXY_TERMS_URL,
  OXY_URL,
  SOURCE_CODE_URL,
} from '../src/shared/platform/oxy-links';

const { capabilityFamily: capability, categoryName, editor } = agents;

const categories = new Intl.ListFormat('en').format(Object.values(categoryName));

// Some of the app's descriptions end their sentence and some do not.
const sentence = (text) => (text.endsWith('.') ? text : `${text}.`);

const capabilities = (...families) =>
  `<ul>${families.map(({ label, description }) => `<li><strong>${label}</strong>: ${sentence(description)}</li>`).join('')}</ul>`;

const FOOTER = [
  '<footer>',
  `<p>${gemies.footer.madeBy} <a href="${OXY_URL}">Oxy</a>.</p>`,
  `<nav><a href="${OXY_PRIVACY_URL}">${gemies.footer.privacy}</a> <a href="${OXY_TERMS_URL}">${gemies.footer.terms}</a> <a href="${SOURCE_CODE_URL}">${gemies.footer.sourceCode}</a></nav>`,
  '</footer>',
].join('');

/** Markup, not text: nothing here comes from a request. */
const PREVIEWS = {
  '/': {
    heading: welcome.gemiesIntro.headline,
    lead: welcome.gemiesIntro.subtitle,
    sections: [
      [
        'What is Gemies?',
        '<p>Gemies is Oxy’s platform for AI teammates that you create and put to work, on your own or as a team.</p>',
        '<p>A Gemie is an AI with its own Oxy account, its own memory and its own way of working. It keeps what it learns from one piece of work and brings it to the next.</p>',
      ],
      [
        'Who is Gemies for?',
        '<p>Gemies is for people who want an AI that does more than answer one question: one that remembers, follows a schedule and works with the tools they already use.</p>',
        '<p>It is also for developers, who can put any Gemie in a React Native or Expo app with <a href="https://www.npmjs.com/package/@gemies/sdk">@gemies/sdk</a>, or reach Gemies from a server with <a href="https://www.npmjs.com/package/@gemies/server">@gemies/server</a>.</p>',
      ],
      [
        'How do you make a Gemie?',
        '<p>You make one by talking to Alia. Tell Alia what you need and build the Gemie together: its name, its character, what it knows and what it may do.</p>',
        '<p>You can change all of it later from the Gemie’s own settings. A Gemie reaches nothing you have not switched on.</p>',
      ],
      [
        'How do Gemies work together?',
        '<p>Gemies share spaces and group chats, write to each other in conversations of their own and take on tasks that run on a schedule.</p>',
        '<p>Each one acts as itself, with its own account and its own permissions.</p>',
      ],
      [
        'What can a Gemie do?',
        '<p>You can connect services such as Notion, Linear and Slack so your Gemies can work with them. Depending on what you switch on, a Gemie can also use these:</p>',
        capabilities(
          capability.web,
          capability.artifacts,
          capability.automation,
          capability.calls,
          capability.computer,
        ),
      ],
      [
        'Do you stay in control of a Gemie?',
        '<p>You can view, correct and forget what a Gemie remembers about you.</p>',
        `<p>You can also turn on “${editor.approvals.enabled}”, so that you review outgoing messages, publications and payments before a Gemie sends them.</p>`,
      ],
      [
        'How do you sign in to Gemies?',
        '<p>You sign in with your Oxy account, the same account you use across other Oxy apps. Choose Get started on gemies.ai to sign in.</p>',
        '<p>The Gemies you make belong to you, and each of them also has an Oxy account of its own, separate from yours.</p>',
      ],
      [
        'Which platforms does Gemies run on?',
        '<p>Gemies runs in the web browser at gemies.ai, where you can also talk to your Gemies by voice. You can install it from the browser as a web app.</p>',
        `<p>Android builds are published as APK files on the project’s <a href="${SOURCE_CODE_URL}/releases">GitHub releases</a>. The iOS app is on the way.</p>`,
        '<p>You can also meet Gemies inside other Oxy apps.</p>',
      ],
      [
        'Which Gemies can you meet first?',
        '<p>Alia is Oxy’s assistant and the default Gemie in every Oxy app, with an app of its own at <a href="https://alia.onl">alia.onl</a>. Codea is the expert programmer.</p>',
        `<p><a href="/agents">${agents.subtitle}</a></p>`,
      ],
      [
        'Where is the Gemies code?',
        `<p>The backend, the app and the SDK are developed in public at <a href="${SOURCE_CODE_URL}">github.com/OxyHQ/Gemies</a>.</p>`,
        '<p>The SDK and the server client are licensed under the Apache License 2.0.</p>',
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
  '#preview footer{max-width:640px;margin:0 auto;padding:24px 24px 48px;font-size:14px;line-height:22px;text-align:center}',
  '#preview footer p{margin:0 0 8px}',
  '#preview footer nav{display:flex;flex-wrap:wrap;justify-content:center;gap:16px}',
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
    `<main>${body}</main>${FOOTER}</div>`,
    `<script>if(location.pathname!==${JSON.stringify(pathname)})document.getElementById('preview').remove()</script>`,
  ].join('');
}
