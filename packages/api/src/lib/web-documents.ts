/**
 * gemies.ai's pages as the Bloom web app's edge Worker asks for them (Bloom ADR 0013). The Worker
 * `bloom build web` writes asks this API, the app's document origin (`packages/native/bloom.json`
 * `web.documents` on the `bloom` branch), for every address that is no file of the build, with
 * `X-Bloom-Document: parts`, and merges the answer into the build's own page: the head here (title,
 * description, canonical, Open Graph, Twitter, robots, JSON-LD) and the status. What a reader sees
 * is always the app; `body` is the origin's first frame, which the Worker shows only to a reader
 * that runs no script (a crawler).
 *
 * The words are the Expo web app's (`packages/app/worker/seo.js` and its `en.json`), which
 * production served until the Bloom app took gemies.ai; a gemie, a skill and the catalogues now get
 * a head of their own. Pure: these functions take what the reads found and return the document; the
 * route (`routes/webDocuments.ts`) reads and sends.
 */

export const GEMIES_WEB = 'https://gemies.ai';
export const BLOOM_DOCUMENT_HEADER = 'X-Bloom-Document';
export const BLOOM_DOCUMENT_CONTENT_TYPE = 'application/vnd.bloom.document+json; charset=utf-8';

/** What the Worker merges: the origin's page (`page`, its status the page's) or a screen of the app (`app`). */
export interface EdgeDocument {
  document: 'page' | 'app';
  head: string;
  body: string;
  lang: string;
}

/** A gemie as its public card shows it to anybody (`agentCardAccess`'s `visible`). */
export interface PublicGemiePage {
  id: string;
  name: string;
  /** Its Oxy handle; null for a gemie with none, whose page is `/agents/<id>`. */
  handle: string | null;
  tagline: string;
  description: string;
  /** Its account's avatar, when it has a picture; else the site's card. */
  image: string | null;
}

/**
 * A person's Oxy account as its public profile shows it to anybody (`GET /profiles/username/:u`),
 * the page the Bloom app draws at `/@<handle>` when no gemie is there.
 */
export interface PublicPersonPage {
  /** Its Oxy username, as Oxy spells it. */
  handle: string;
  /** `name.displayName`, or the handle when the profile has none. */
  name: string;
  /** The profile's bio, or its longer description; empty when it has neither. */
  description: string;
  /** Its avatar, when it has a picture; else the site's card. */
  image: string | null;
  /** Whether a search engine may index the page: only when Oxy says the account is public. */
  indexable: boolean;
}

/** A public skill of the catalogue. */
export interface PublicSkillPage {
  id: string;
  name: string;
  displayName: string;
  description: string;
}

const NAME = 'Gemies';
const HOME_TITLE = 'Gemies: AI teammates you create and put to work | Oxy';
const DESCRIPTION =
  'Create your Gemies. Let them work together. Gemies are AI teammates you shape, and Alia is one of them.';
const SHARE_IMAGE = `${GEMIES_WEB}/og-image.jpg`;
const SHARE_IMAGE_ALT = 'Two people arrange a pink clover, a green frog and a silver paperclip.';
const OXY_ID = 'https://oxy.so/#organization';
const GEMIES_ID = `${GEMIES_WEB}/#organization`;
const WEBSITE_ID = `${GEMIES_WEB}/#website`;
const SOURCE_CODE_URL = 'https://github.com/OxyHQ/Gemies';

export const html = (value: unknown): string =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

export function excerpt(text: string | null | undefined, max = 200): string {
  const flat = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** JSON-LD as a script body: `<` escaped so no text of a gemie can close the element. */
const jsonLd = (value: unknown) =>
  `<script type="application/ld+json" data-bloom-head="server">${JSON.stringify(value).replace(/</g, '\\u003c')}</script>`;

interface HeadFields {
  title: string;
  description: string;
  /** Absent on a page that is nothing (a 404). */
  canonical?: string;
  type: 'website' | 'profile' | 'article';
  /** A picture of the page's own; the site's card when absent. */
  image?: string | null;
  robots?: string;
  structured?: unknown;
}

function headHtml(f: HeadFields): string {
  const tag = (attribute: string, name: string, content: string) =>
    `<meta ${attribute}="${name}" content="${html(content)}" data-bloom-head="server">`;
  const image = f.image ?? SHARE_IMAGE;
  const siteCard = f.image == null;
  return [
    `<title data-bloom-head="server">${html(f.title)}</title>`,
    tag('name', 'description', f.description),
    f.robots ? tag('name', 'robots', f.robots) : '',
    f.canonical
      ? `<link rel="canonical" href="${html(f.canonical)}" data-bloom-head="server">`
      : '',
    tag('property', 'og:site_name', NAME),
    tag('property', 'og:type', f.type),
    tag('property', 'og:title', f.title),
    tag('property', 'og:description', f.description),
    f.canonical ? tag('property', 'og:url', f.canonical) : '',
    tag('property', 'og:image', image),
    siteCard ? tag('property', 'og:image:width', '1200') : '',
    siteCard ? tag('property', 'og:image:height', '630') : '',
    siteCard ? tag('property', 'og:image:alt', SHARE_IMAGE_ALT) : '',
    tag('name', 'twitter:card', siteCard ? 'summary_large_image' : 'summary'),
    tag('name', 'twitter:title', f.title),
    tag('name', 'twitter:description', f.description),
    tag('name', 'twitter:image', image),
    f.structured ? jsonLd(f.structured) : '',
  ].join('');
}

const frame = (content: string) => `<main data-gemies-page>${content}</main>`;

function page(fields: HeadFields, content: string): EdgeDocument {
  return { document: 'page', lang: 'en', head: headHtml(fields), body: frame(content) };
}

/** The address of a gemie's page: its handle's, or its id's when it has none. */
export function gemieUrl(gemie: Pick<PublicGemiePage, 'id' | 'handle'>): string {
  return gemie.handle
    ? `${GEMIES_WEB}/@${encodeURIComponent(gemie.handle)}`
    : `${GEMIES_WEB}/agents/${encodeURIComponent(gemie.id)}`;
}

const gemieDescription = (gemie: PublicGemiePage) =>
  excerpt(gemie.tagline) || excerpt(gemie.description) || `${gemie.name} on Gemies.`;

/**
 * A gemie's pages: its chat (`/@handle`), its details (`/@handle/details`) and the page of one with
 * no handle (`/agents/<id>`). Only what its public card shows: name, handle, tagline, description.
 * `/agents/<id>` stays `noindex`, as the Expo app's Worker had it.
 */
export function gemieDocument(gemie: PublicGemiePage, view: 'chat' | 'details'): EdgeDocument {
  const base = gemieUrl(gemie);
  const url = view === 'details' && gemie.handle ? `${base}/details` : base;
  const handle = gemie.handle ? ` (@${gemie.handle})` : '';
  const title =
    view === 'details'
      ? `About ${gemie.name}${handle} | Gemies`
      : `${gemie.name}${handle} | Gemies`;
  const description = gemieDescription(gemie);
  const content = `<h1>${html(gemie.name)}</h1>
${gemie.handle ? `<p>@${html(gemie.handle)}</p>` : ''}
${gemie.tagline ? `<p>${html(gemie.tagline)}</p>` : ''}
${gemie.description ? `<p>${html(gemie.description)}</p>` : ''}
<p><a href="${html(base)}">Chat with ${html(gemie.name)} on Gemies</a> · <a href="${GEMIES_WEB}/agents">Discover Gemies</a></p>`;
  return page(
    {
      title,
      description,
      canonical: url,
      type: 'profile',
      image: gemie.image,
      robots: gemie.handle ? undefined : 'noindex',
      structured: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        url,
        name: title,
        description,
        isPartOf: { '@id': WEBSITE_ID },
        about: {
          '@type': 'SoftwareApplication',
          name: gemie.name,
          alternateName: gemie.handle ? `@${gemie.handle}` : undefined,
          description: gemie.description || gemie.tagline || undefined,
          image: gemie.image || undefined,
          url: base,
          applicationCategory: 'BusinessApplication',
          operatingSystem: 'Web, Android',
          publisher: { '@id': GEMIES_ID },
        },
      },
    },
    content,
  );
}

/**
 * A person's page, `/@handle`: only what Oxy's public profile shows (name, handle, bio, avatar).
 * `noindex` unless Oxy says the account is public (`indexable`); the Expo app's Worker indexed every
 * `/@handle`, and Oxy's privacy wins over that.
 */
export function personDocument(person: PublicPersonPage): EdgeDocument {
  const url = `${GEMIES_WEB}/@${encodeURIComponent(person.handle)}`;
  const title = `${person.name} (@${person.handle}) | Gemies`;
  const description =
    excerpt(person.description) || `${person.name} (@${person.handle}) on Gemies.`;
  const content = `<h1>${html(person.name)}</h1>
<p>@${html(person.handle)}</p>
${person.description ? `<p>${html(person.description)}</p>` : ''}
<p><a href="${GEMIES_WEB}/agents">Discover Gemies</a></p>`;
  return page(
    {
      title,
      description,
      canonical: url,
      type: 'profile',
      image: person.image,
      robots: person.indexable ? undefined : 'noindex',
      structured: {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        url,
        name: title,
        description,
        isPartOf: { '@id': WEBSITE_ID },
        mainEntity: {
          '@type': 'Person',
          name: person.name,
          alternateName: `@${person.handle}`,
          description: person.description || undefined,
          image: person.image || undefined,
          url,
        },
      },
    },
    content,
  );
}

/** The catalogue of published gemies, `/agents` (its first page, linked). */
export function catalogueDocument(gemies: PublicGemiePage[]): EdgeDocument {
  const url = `${GEMIES_WEB}/agents`;
  const description = 'Discover Gemies that can plan and complete real work';
  const list = gemies
    .map(
      (g) =>
        `<li><a href="${html(gemieUrl(g))}">${html(g.name)}</a>${g.tagline ? `: ${html(g.tagline)}` : ''}</li>`,
    )
    .join('');
  return page(
    {
      title: 'Discover Gemies',
      description,
      canonical: url,
      type: 'website',
      structured: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url,
        name: 'Discover Gemies',
        description,
        isPartOf: { '@id': WEBSITE_ID },
      },
    },
    `<h1>Discover Gemies</h1><p>${html(description)}.</p>${list ? `<ul>${list}</ul>` : ''}`,
  );
}

const skillUrl = (skill: PublicSkillPage) =>
  `${GEMIES_WEB}/skills/${encodeURIComponent(skill.name)}`;

/** The skill catalogue, `/skills` (its first page, linked). */
export function skillsDocument(skills: PublicSkillPage[]): EdgeDocument {
  const url = `${GEMIES_WEB}/skills`;
  const description =
    'Instructions and files Alia loads on demand. Install one, and Alia uses it when your request matches what it is for.';
  const list = skills
    .map(
      (s) =>
        `<li><a href="${html(skillUrl(s))}">${html(s.displayName)}</a>: ${html(excerpt(s.description))}</li>`,
    )
    .join('');
  return page(
    {
      title: 'Skills | Gemies',
      description,
      canonical: url,
      type: 'website',
      structured: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        url,
        name: 'Skills',
        description,
        isPartOf: { '@id': WEBSITE_ID },
      },
    },
    `<h1>Skills</h1><p>${html(description)}</p>${list ? `<ul>${list}</ul>` : ''}`,
  );
}

/** A public skill, `/skills/<name>` (its canonical is its name's address, whichever way it was asked). */
export function skillDocument(skill: PublicSkillPage): EdgeDocument {
  const url = skillUrl(skill);
  const title = `${skill.displayName} | Gemies skill`;
  const description = excerpt(skill.description) || `${skill.displayName}, a skill on Gemies.`;
  return page(
    {
      title,
      description,
      canonical: url,
      type: 'article',
      structured: {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        url,
        name: title,
        description,
        isPartOf: { '@id': WEBSITE_ID },
      },
    },
    `<h1>${html(skill.displayName)}</h1><p>${html(skill.description)}</p><p><a href="${GEMIES_WEB}/skills">More skills</a></p>`,
  );
}

/**
 * A live shared conversation, `/shared/<token>`: the shared page's own words and nothing of the
 * conversation (not even its title), `noindex` because a link is shared with people, not search
 * engines.
 */
export function sharedDocument(path: string): EdgeDocument {
  const description = 'A read-only copy, shared by the person who had this conversation.';
  return page(
    {
      title: 'Shared conversation | Gemies',
      description,
      canonical: `${GEMIES_WEB}${path}`,
      type: 'article',
      robots: 'noindex',
    },
    `<h1>Shared conversation</h1><p>${description}</p><p><a href="${GEMIES_WEB}/">Open Gemies</a></p>`,
  );
}

/** The plans, `/subscribe`. */
export function subscribeDocument(): EdgeDocument {
  const url = `${GEMIES_WEB}/subscribe`;
  return page(
    {
      title: 'Choose your plan | Gemies',
      description: DESCRIPTION,
      canonical: url,
      type: 'website',
    },
    `<h1>Choose your plan</h1><p>${html(DESCRIPTION)}</p>`,
  );
}

/** The entity every Oxy product describes itself with, and Gemies' own organization, site and app. */
const HOME_STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': OXY_ID,
      name: 'Oxy',
      legalName: 'Oxy Platforms, Inc.',
      url: 'https://oxy.so',
    },
    {
      '@type': ['Organization', 'Brand'],
      '@id': GEMIES_ID,
      name: NAME,
      alternateName: 'Gemies by Oxy',
      url: `${GEMIES_WEB}/`,
      logo: { '@type': 'ImageObject', url: `${GEMIES_WEB}/icon-512.png`, width: 512, height: 512 },
      description: 'Gemies are AI teammates you shape, and Alia is one of them.',
      parentOrganization: { '@id': OXY_ID },
      sameAs: [SOURCE_CODE_URL],
    },
    {
      '@type': 'WebSite',
      '@id': WEBSITE_ID,
      name: NAME,
      url: `${GEMIES_WEB}/`,
      inLanguage: 'en',
      publisher: { '@id': GEMIES_ID },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${GEMIES_WEB}/#app`,
      name: NAME,
      url: `${GEMIES_WEB}/`,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web',
      publisher: { '@id': OXY_ID },
      brand: { '@id': GEMIES_ID },
    },
  ],
};

/** The home page, `/`: what Gemies is. */
export function homeDocument(): EdgeDocument {
  return page(
    {
      title: HOME_TITLE,
      description: DESCRIPTION,
      canonical: `${GEMIES_WEB}/`,
      type: 'website',
      structured: HOME_STRUCTURED_DATA,
    },
    `<h1>Create your Gemies</h1>
<p>Let them work together. Gemies are AI teammates you shape, and Alia is one of them.</p>
<p><a href="${GEMIES_WEB}/agents">Discover Gemies</a> · <a href="${GEMIES_WEB}/skills">Skills</a> · <a href="${GEMIES_WEB}/subscribe">Plans</a></p>
<p>Made by <a href="https://oxy.so">Oxy</a>. <a href="${SOURCE_CODE_URL}">Source code</a></p>`,
  );
}

/** An address that is nothing (an unknown gemie, skill or link, a path no screen has): 404, `noindex`. */
export function notFoundDocument(): EdgeDocument {
  const description = 'The link may be broken, or the page may have moved.';
  return page(
    {
      title: '404 - Page Not Found | Gemies',
      description,
      type: 'website',
      robots: 'noindex',
    },
    `<h1>This page doesn't exist</h1><p>${description}</p><p><a href="${GEMIES_WEB}/">Go to Gemies</a></p>`,
  );
}

/** A screen of the app behind sign-in (a conversation, settings): `noindex`, its status the app's routes'. */
export function appDocument(): EdgeDocument {
  return {
    document: 'app',
    lang: 'en',
    head: '<meta name="robots" content="noindex, nofollow" data-bloom-head="server">',
    body: '',
  };
}
