/**
 * gemies.ai's pages as the Bloom web app's Worker asks for them (Bloom ADR 0013): the public pages
 * and a public gemie or skill are real pages (title, description, canonical, Open Graph, JSON-LD),
 * an unknown one is a 404, the signed-in screens are the app's and `noindex`, a request without
 * `X-Bloom-Document: parts` goes on to the API untouched, and no API route answers through this
 * door. Over fake reads on a real express server; the reads reuse the public endpoints' own rules.
 */

import express from 'express';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PublicGemiePage, PublicSkillPage } from '../../lib/web-documents.js';
import type { OxyPublicProfile } from '../../lib/agent-identity.js';
import { createWebDocumentRoutes, personPage, type WebDocumentReads } from '../webDocuments.js';

const pepe: PublicGemiePage = {
  id: '01a1cf00-0000-7000-8000-000000000001',
  name: 'Pepe <the frog>',
  handle: 'pepe',
  tagline: 'Plans your week. </script><script>alert(1)</script>',
  description: 'A long description of what Pepe does.',
  image: 'https://cloud.oxy.so/avatar-1',
};

const alia: PublicGemiePage = {
  id: 'alia-row',
  name: 'Alia',
  handle: 'alia',
  tagline: '',
  description: 'Oxy’s assistant.',
  image: null,
};

const local: PublicGemiePage = { ...pepe, id: 'local-1', name: 'Local', handle: null, image: null };

const pdf: PublicSkillPage = {
  id: 'skill-1',
  name: 'pdf',
  displayName: 'PDF',
  description: 'Read and write PDF files.',
};

/** Oxy's public profiles by handle, as `GET /profiles/username/:u` answers them. */
const profiles: Record<string, OxyPublicProfile> = {
  // Oxy says the account is public: an indexable page.
  nate: {
    id: 'acct-nate',
    username: 'nate',
    name: { displayName: 'Nate <b>I</b>' },
    bio: 'Builds </script><script>alert(1)</script> things.',
    avatar: 'file_nate',
    kind: 'personal',
    isPrivateAccount: false,
  } as unknown as OxyPublicProfile,
  // A private account: a page, never indexed.
  locked: {
    id: 'acct-locked',
    username: 'locked',
    name: {},
    kind: 'personal',
    isPrivateAccount: true,
  } as unknown as OxyPublicProfile,
  // An Oxy that does not say: not indexed either.
  quiet: {
    id: 'acct-quiet',
    username: 'quiet',
    name: { displayName: 'Quiet' },
    description: 'The longer text.',
  } as unknown as OxyPublicProfile,
  // A bot whose gemie is not public (or that has none).
  hiddenbot: {
    id: 'acct-bot',
    username: 'hiddenbot',
    name: { displayName: 'Hidden' },
    kind: 'bot',
    isPrivateAccount: false,
  } as unknown as OxyPublicProfile,
};

const LIVE_TOKEN = 'a'.repeat(43);
const LIMITED_TOKEN = 'b'.repeat(43);

const reads: WebDocumentReads = {
  async gemieByHandle(handle) {
    if (handle.toLowerCase() === 'pepe') return pepe;
    if (handle === 'alia') return alia;
    if (handle === 'broken') throw new Error('oxy down');
    return null;
  },
  async personByHandle(handle) {
    if (handle === 'oxydown') throw new Error('oxy down');
    const profile = profiles[handle.toLowerCase()];
    return profile === undefined ? null : personPage(profile);
  },
  async gemieById(id) {
    return id === local.id ? local : null;
  },
  async catalogue() {
    return [pepe, local];
  },
  async skill(idOrName) {
    return idOrName === 'pdf' || idOrName === pdf.id ? pdf : null;
  },
  async skills() {
    return [pdf];
  },
  async share(token) {
    if (token === LIVE_TOKEN) return 'live';
    if (token === LIMITED_TOKEN) return { retryAfterSeconds: 42 };
    return 'missing';
  },
};

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(createWebDocumentRoutes(reads));
  app.use((_req, res) => {
    res.status(418).json({ api: true });
  });
  app.use(
    (_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: 'failed' });
    },
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  base = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const parts = (path: string) =>
  fetch(`${base}${path}`, { headers: { 'X-Bloom-Document': 'parts' } });

async function doc(path: string) {
  const res = await parts(path);
  return {
    res,
    body: (await res.json()) as { document: string; head: string; body: string; lang: string },
  };
}

describe('gemies.ai document origin', () => {
  it('answers only a request asking for parts: anything else goes on to the API', async () => {
    expect((await fetch(`${base}/@pepe`)).status).toBe(418);
    expect((await fetch(`${base}/`)).status).toBe(418);
    expect(
      (await fetch(`${base}/@pepe`, { method: 'POST', headers: { 'X-Bloom-Document': 'parts' } }))
        .status,
    ).toBe(418);
  });

  it('the home is a page with its title, canonical and structured data, cached at the edge', async () => {
    const { res, body } = await doc('/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/vnd.bloom.document+json');
    expect(res.headers.get('cache-control')).toContain('s-maxage=60');
    expect(res.headers.get('vary')).toContain('X-Bloom-Document');
    expect(body.document).toBe('page');
    expect(body.lang).toBe('en');
    expect(body.head).toContain(
      '<title data-bloom-head="server">Gemies: AI teammates you create and put to work | Oxy</title>',
    );
    expect(body.head).toContain(
      '<link rel="canonical" href="https://gemies.ai/" data-bloom-head="server">',
    );
    expect(body.head).toContain('property="og:image" content="https://gemies.ai/og-image.jpg"');
    expect(body.head).toContain('"@type":"WebSite"');
    expect(body.head).not.toContain('noindex');
  });

  it('a public gemie is its own page: name, handle, avatar, canonical, everything escaped', async () => {
    const { res, body } = await doc('/@Pepe');
    expect(res.status).toBe(200);
    expect(body.head).toContain(
      '<title data-bloom-head="server">Pepe &lt;the frog&gt; (@pepe) | Gemies</title>',
    );
    expect(body.head).toContain(
      '<link rel="canonical" href="https://gemies.ai/@pepe" data-bloom-head="server">',
    );
    expect(body.head).toContain('property="og:image" content="https://cloud.oxy.so/avatar-1"');
    expect(body.head).toContain('name="twitter:card" content="summary"');
    expect(body.head).not.toContain('</script><script>alert(1)');
    expect(body.head).toContain('\\u003c/script>');
    expect(body.body).toContain('Plans your week. &lt;/script&gt;');
    expect(body.head).not.toContain('noindex');
  });

  it('a person Oxy says is public is an indexable page of their own: name, handle, avatar, escaped', async () => {
    const { res, body } = await doc('/@Nate');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=60');
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect(body.document).toBe('page');
    expect(body.head).toContain(
      '<title data-bloom-head="server">Nate &lt;b&gt;I&lt;/b&gt; (@nate) | Gemies</title>',
    );
    expect(body.head).toContain(
      '<link rel="canonical" href="https://gemies.ai/@nate" data-bloom-head="server">',
    );
    expect(body.head).toMatch(/property="og:image" content="[^"]*file_nate/);
    expect(body.head).toContain('"@type":"ProfilePage"');
    expect(body.head).not.toContain('</script><script>alert(1)');
    expect(body.body).toContain('Builds &lt;/script&gt;');
    expect(body.head).not.toContain('noindex');
  });

  it('a private person, or one Oxy does not say is public, is a page that is never indexed', async () => {
    const locked = await doc('/@locked');
    expect(locked.res.status).toBe(200);
    expect(locked.body.head).toContain(
      '<title data-bloom-head="server">locked (@locked) | Gemies</title>',
    );
    expect(locked.body.head).toContain('href="https://gemies.ai/@locked"');
    expect(locked.body.head).toContain('name="robots" content="noindex"');
    expect(locked.body.head).toContain(
      'property="og:image" content="https://gemies.ai/og-image.jpg"',
    );
    const quiet = await doc('/@quiet');
    expect(quiet.res.status).toBe(200);
    expect(quiet.body.head).toContain('name="description" content="The longer text."');
    expect(quiet.body.head).toContain('name="robots" content="noindex"');
  });

  it('a bot that is no public gemie, an unknown handle and a person’s details are 404s', async () => {
    for (const path of ['/@hiddenbot', '/@nobody', '/@nate/details']) {
      const res = await parts(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('x-robots-tag'), path).toBe('noindex');
    }
  });

  it('Oxy failing to say who a handle is, is an error the Worker retries, never a 404', async () => {
    expect((await parts('/@oxydown')).status).toBe(500);
  });

  it('a percent-encoded @ and a trailing slash are the same address', async () => {
    const { res, body } = await doc('/%40pepe/');
    expect(res.status).toBe(200);
    expect(body.head).toContain('href="https://gemies.ai/@pepe"');
  });

  it('a gemie’s details page has its own canonical', async () => {
    const { body } = await doc('/@pepe/details');
    expect(body.head).toContain('About Pepe &lt;the frog&gt; (@pepe) | Gemies');
    expect(body.head).toContain('href="https://gemies.ai/@pepe/details"');
  });

  it('Alia, at the address the app gives her, with the site card for a picture', async () => {
    const { res, body } = await doc('/@alia');
    expect(res.status).toBe(200);
    expect(body.head).toContain('<title data-bloom-head="server">Alia (@alia) | Gemies</title>');
    expect(body.head).toContain('property="og:image" content="https://gemies.ai/og-image.jpg"');
    expect(body.head).toContain('name="description" content="Oxy’s assistant."');
  });

  it('an unknown or hidden gemie, a one-segment path with no @ and an unknown path are 404 noindex', async () => {
    for (const path of [
      '/@nobody',
      '/pepe',
      '/foo/bar',
      '/@pepe/details/x',
      '/agents/nope',
      '/constructor',
      '/__proto__/x',
      '/@bad%ZZ',
    ]) {
      const res = await parts(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('x-robots-tag'), path).toBe('noindex');
      const body = (await res.json()) as { document: string; head: string };
      expect(body.document).toBe('page');
      expect(body.head).toContain('content="noindex"');
      expect(body.head).toContain('404 - Page Not Found | Gemies');
    }
  });

  it('Oxy failing is an error the Worker retries, never a 404', async () => {
    expect((await parts('/@broken')).status).toBe(500);
  });

  it('the catalogue lists the gemies, and one with no handle is noindex at /agents/<id>', async () => {
    const catalogue = await doc('/agents');
    expect(catalogue.body.head).toContain(
      '<title data-bloom-head="server">Discover Gemies</title>',
    );
    expect(catalogue.body.body).toContain('href="https://gemies.ai/@pepe"');
    expect(catalogue.body.body).toContain('href="https://gemies.ai/agents/local-1"');
    const one = await doc('/agents/local-1');
    expect(one.res.status).toBe(200);
    expect(one.body.head).toContain('content="noindex"');
    expect(one.body.head).toContain('href="https://gemies.ai/agents/local-1"');
  });

  it('the skills catalogue and a public skill are pages; an unknown skill is a 404; the import form is the app', async () => {
    const list = await doc('/skills');
    expect(list.body.head).toContain('Skills | Gemies');
    expect(list.body.body).toContain('href="https://gemies.ai/skills/pdf"');
    const one = await doc(`/skills/${pdf.id}`);
    expect(one.res.status).toBe(200);
    expect(one.body.head).toContain('PDF | Gemies skill');
    expect(one.body.head).toContain('href="https://gemies.ai/skills/pdf"');
    expect((await parts('/skills/secret')).status).toBe(404);
    const form = await doc('/skills/import');
    expect(form.body.document).toBe('app');
  });

  it('a live shared link is a noindex page that is never kept; a dead one is a 404; a hammered one a 429', async () => {
    const live = await doc(`/shared/${LIVE_TOKEN}`);
    expect(live.res.status).toBe(200);
    expect(live.res.headers.get('cache-control')).toBe('no-store');
    expect(live.res.headers.get('x-robots-tag')).toBe('noindex');
    expect(live.body.head).toContain('Shared conversation | Gemies');
    expect((await parts('/shared/revoked')).status).toBe(404);
    const limited = await parts(`/shared/${LIMITED_TOKEN}`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('42');
  });

  it('the plans are a page', async () => {
    const { res, body } = await doc('/subscribe');
    expect(res.status).toBe(200);
    expect(body.head).toContain('href="https://gemies.ai/subscribe"');
  });

  it('the signed-in screens are the app’s, noindex and never kept', async () => {
    for (const path of [
      '/c/abc',
      '/settings',
      '/settings/memory',
      '/connectors',
      '/notifications',
      '/gemies',
      '/authorize',
      '/channel-auth',
      '/invite/abc123',
      '/org-invite/tok_1',
      '/agents/computer/a1',
      '/agents/edit/a1',
      '/skills/create',
      '/skills/edit/s1',
      '/@pepe/edit',
    ]) {
      const { res, body } = await doc(path);
      expect(res.status, path).toBe(200);
      expect(body.document, path).toBe('app');
      expect(body.head).toContain('noindex');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    for (const path of [
      '/c/abc/def',
      '/invite/a/b',
      '/agents/computer',
      '/skills/create/x',
      '/authorize/x',
    ]) {
      expect((await parts(path)).status, path).toBe(404);
    }
  });

  it('no route of the API answers through this door', async () => {
    for (const path of ['/health', '/agents/me/x', '/v1/models', '/conversations']) {
      const res = await parts(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('content-type')).toContain('application/vnd.bloom.document+json');
    }
  });
});
