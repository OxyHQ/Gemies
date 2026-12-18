/**
 * gemies.ai's document origin (Bloom ADR 0013; `lib/web-documents.ts` says what each page is). The
 * web app's Worker asks this API for every address of gemies.ai that is no file of its build, with
 * `X-Bloom-Document: parts`; only such a request is answered here, before anything else of the API
 * (its CORS, its limits, the index at `/`), so no route of the API is reachable through gemies.ai
 * and the API never serves a page. A request without the header goes on untouched.
 *
 * - `/`, `/agents`, `/skills`, `/subscribe`: the public pages.
 * - `/@<handle>`, `/@<handle>/details`, `/agents/<id>`: a gemie's pages, when its public card shows it
 *   to anybody (`agentCardAccess`, the rule of `GET /agents/:id`), by its Oxy handle (`@alia` is
 *   Alia's own account, migration 0212). A gemie always comes first.
 * - `/@<handle>` with no public gemie there: a person's page, when Oxy's public profile of the handle
 *   (`GET /profiles/username/:u`) is an account that is no bot, the page the Bloom app draws for
 *   anybody (`PersonProfile`). Only what that profile shows anybody: name, handle, bio, avatar.
 *   Indexable only when Oxy says the account is public (`isPrivateAccount: false`); a private
 *   account, or a profile that does not say, is `noindex`. A bot that is no public gemie is a 404,
 *   and so is a person's `/@<handle>/details`.
 * - `/skills/<id or name>`: a public skill (`resolveVisibleSkill` with no caller).
 * - `/shared/<token>`: a live share (`lookUpShare`, the read of `GET /v1/shared/:token`), `noindex`.
 * - The signed-in screens (`/c/<id>`, `/settings…`, `/connectors`, `/notifications`, `/gemies`,
 *   `/skills/import`): the app's (`document: "app"`), `noindex`.
 * - Anything else, an unknown gemie, skill or link included, and a one-segment address with no `@`
 *   (`/pepe`, a 404 since the Expo app's Worker): 404, `noindex`.
 *
 * A page is public for a minute at the edge (served stale while it is asked again, and for a day
 * while this API fails); a 404 for a minute; a screen of the app and a shared conversation never
 * (a revoked link stops at once). Oxy failing to say where a gemie opens, or who a handle is, is an
 * error, never a 404.
 */
import type { Request, RequestHandler, Response } from 'express';
import {
  findAgentById,
  findAgentByOxyAccountId,
  listAgentCatalogue,
  type AgentRecord,
} from '../db/agents/agentRepository.js';
import { listSkillCatalogue } from '../db/agents/skillRepository.js';
import { getDb } from '../db/index.js';
import { agentCardAccess } from '../lib/agent-card-access.js';
import {
  attachAgentIdentities,
  oxyAccountOfHandle,
  oxyProfileOfHandle,
  type OxyPublicProfile,
} from '../lib/agent-identity.js';
import { oxy } from '../lib/oxy.js';
import {
  BLOOM_DOCUMENT_CONTENT_TYPE,
  BLOOM_DOCUMENT_HEADER,
  type EdgeDocument,
  type PublicGemiePage,
  type PublicPersonPage,
  type PublicSkillPage,
  appDocument,
  catalogueDocument,
  gemieDocument,
  homeDocument,
  notFoundDocument,
  personDocument,
  sharedDocument,
  skillDocument,
  skillsDocument,
  subscribeDocument,
} from '../lib/web-documents.js';
import { resolveVisibleSkill } from './skills.js';
import { lookUpShare } from './shared.js';

const PAGE_CACHE =
  'public, max-age=0, s-maxage=60, stale-while-revalidate=300, stale-if-error=86400';
const MISSING_CACHE = 'public, max-age=0, s-maxage=60';
/** Entries a catalogue's page links (its first page, as the app opens it). */
const CATALOGUE_PAGE = 50;

const HANDLE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SKILL = /^[A-Za-z0-9_-]{1,128}$/;
const SHARE_TOKEN = /^[A-Za-z0-9_-]{1,64}$/;

/** The screens behind sign-in, or a link's landing: their first segment, and how many segments they take at most. */
const APP_SCREENS = new Map<string, number>([
  ['c', 2],
  ['settings', 2],
  ['connectors', 1],
  ['notifications', 1],
  ['gemies', 1],
  ['authorize', 1],
  ['channel-auth', 1],
  ['invite', 2],
  ['org-invite', 2],
]);

/** The app's screens under a public page's address: `/agents/<screen>/<id>`, `/skills/<screen>[/<id>]`. */
const APP_SUBSCREENS = new Map<string, number>([
  ['agents/computer', 3],
  ['agents/edit', 3],
  ['skills/create', 2],
  ['skills/edit', 3],
]);

/** The reads a page needs, replaceable in tests. Each answers only what is public. */
export interface WebDocumentReads {
  /** The gemie at `/@<handle>`, or null when no gemie there is public. */
  gemieByHandle(handle: string): Promise<PublicGemiePage | null>;
  gemieById(id: string): Promise<PublicGemiePage | null>;
  /** The person at `/@<handle>`, or null when Oxy knows no such account or it is a bot. */
  personByHandle(handle: string): Promise<PublicPersonPage | null>;
  catalogue(): Promise<PublicGemiePage[]>;
  skill(idOrName: string): Promise<PublicSkillPage | null>;
  skills(): Promise<PublicSkillPage[]>;
  share(token: string): Promise<'live' | 'missing' | { retryAfterSeconds: number }>;
}

/** A gemie as anybody sees it, or null when its card is hidden from a reader with no session. */
async function publicGemie(
  found: AgentRecord | null,
  image: string | null,
): Promise<PublicGemiePage | null> {
  if (found === null) return null;
  const { verdict } = await agentCardAccess(
    found,
    { oxyUserId: undefined, accessToken: undefined },
    async () => null,
  );
  if (verdict === 'unavailable') throw new Error('Oxy could not say where a gemie opens');
  if (verdict === 'hidden') return null;
  const [hydrated] = await attachAgentIdentities([found]);
  const handle = hydrated.handle ?? null;
  return {
    id: found.id,
    name: hydrated.name ?? handle ?? 'Gemie',
    handle,
    tagline: found.tagline,
    description: found.description,
    image,
  };
}

const defaultReads: WebDocumentReads = {
  async gemieByHandle(handle) {
    // Throws when Oxy fails: a page is never a 404 because Oxy did not answer.
    const account = await oxyAccountOfHandle(handle);
    if (account === null) return null;
    const image = account.avatar === null ? null : oxy.assets.publicUrl(account.avatar);
    return publicGemie(await findAgentByOxyAccountId(getDb(), account.id), image);
  },
  async personByHandle(handle) {
    // Throws when Oxy fails, as `gemieByHandle` does.
    const profile = await oxyProfileOfHandle(handle);
    return profile === null ? null : personPage(profile);
  },
  async gemieById(id) {
    return publicGemie(await findAgentById(getDb(), id), null);
  },
  async catalogue() {
    const { agents } = await listAgentCatalogue(getDb(), {
      featured: false,
      trending: false,
      limit: CATALOGUE_PAGE,
      offset: 0,
    });
    const hydrated = await attachAgentIdentities(agents);
    return hydrated.map((agent) => ({
      id: agent.id,
      name: agent.name ?? agent.handle ?? 'Gemie',
      handle: agent.handle,
      tagline: agent.tagline,
      description: agent.description,
      image: null,
    }));
  },
  async skill(idOrName) {
    const skill = await resolveVisibleSkill(idOrName);
    return skill === null ? null : skillPage(skill);
  },
  async skills() {
    return (await listSkillCatalogue(getDb(), { limit: CATALOGUE_PAGE })).map(skillPage);
  },
  async share(token) {
    const found = await lookUpShare(token);
    if (found.kind === 'limited') return { retryAfterSeconds: found.retryAfterSeconds };
    return found.kind;
  },
};

/**
 * A person's page from Oxy's public profile, or null for a bot (whose page is its gemie's, or none).
 * Only Oxy's word that the account is public (`isPrivateAccount: false`) makes it indexable: a
 * private account, or a profile that does not say, is not.
 */
export function personPage(profile: OxyPublicProfile): PublicPersonPage | null {
  if (profile.kind === 'bot') return null;
  const handle = typeof profile.username === 'string' ? profile.username : '';
  if (handle === '') return null;
  const displayName = profile.name?.displayName;
  const avatar =
    typeof profile.avatar === 'string' && profile.avatar !== '' ? profile.avatar : null;
  return {
    handle,
    name: typeof displayName === 'string' && displayName.trim() !== '' ? displayName : handle,
    description: profile.bio || profile.description || '',
    image: avatar === null ? null : oxy.assets.publicUrl(avatar),
    indexable: profile.isPrivateAccount === false,
  };
}

function skillPage(skill: {
  _id: string;
  name: string;
  displayName: string;
  description: string;
}): PublicSkillPage {
  return {
    id: skill._id,
    name: skill.name,
    displayName: skill.displayName,
    description: skill.description,
  };
}

export function wantsDocumentParts(req: Request): boolean {
  return req.get(BLOOM_DOCUMENT_HEADER)?.trim().toLowerCase() === 'parts';
}

function send(
  res: Response,
  status: number,
  doc: EdgeDocument,
  cache: string,
  robots?: string,
): void {
  res.status(status);
  res.setHeader('Content-Type', BLOOM_DOCUMENT_CONTENT_TYPE);
  res.setHeader('Cache-Control', cache);
  res.vary(BLOOM_DOCUMENT_HEADER);
  if (robots) res.setHeader('X-Robots-Tag', robots);
  res.send(JSON.stringify(doc));
}

/** The path's segments, decoded (`/%40pepe` is `/@pepe`), a trailing slash the same address; null if malformed. */
function segmentsOf(path: string): string[] | null {
  try {
    return path
      .split('/')
      .filter((segment) => segment !== '')
      .map((segment) => decodeURIComponent(segment));
  } catch {
    return null;
  }
}

export function createWebDocumentRoutes(reads: WebDocumentReads = defaultReads): RequestHandler {
  return async (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !wantsDocumentParts(req)) {
      next();
      return;
    }
    const page = (doc: EdgeDocument) => send(res, 200, doc, PAGE_CACHE);
    const missing = () => send(res, 404, notFoundDocument(), MISSING_CACHE, 'noindex');
    const app = () => send(res, 200, appDocument(), 'no-store', 'noindex, nofollow');
    try {
      const segments = segmentsOf(req.path);
      if (segments === null) return missing();
      const [first, second, ...rest] = segments;

      if (first === undefined) return page(homeDocument());

      if (first.startsWith('@')) {
        const handle = first.slice(1);
        if (!HANDLE.test(handle) || rest.length > 0) return missing();
        // The editor of a gemie is the person's own screen, whether or not the gemie is public.
        if (second === 'edit') return app();
        if (second !== undefined && second !== 'details') return missing();
        const gemie = await reads.gemieByHandle(handle);
        if (gemie !== null) {
          return page(gemieDocument(gemie, second === 'details' ? 'details' : 'chat'));
        }
        // A person's page is `/@<handle>` alone: the details page is a gemie's.
        if (second !== undefined) return missing();
        const person = await reads.personByHandle(handle);
        return person === null ? missing() : page(personDocument(person));
      }

      const screen = APP_SCREENS.get(first);
      if (screen !== undefined) return segments.length <= screen ? app() : missing();
      const subscreen = second === undefined ? undefined : APP_SUBSCREENS.get(`${first}/${second}`);
      if (subscreen !== undefined) {
        return segments.length === subscreen && rest.every((s) => ID.test(s)) ? app() : missing();
      }

      if (rest.length > 0) return missing();
      switch (first) {
        case 'agents': {
          if (second === undefined) return page(catalogueDocument(await reads.catalogue()));
          if (!ID.test(second)) return missing();
          const gemie = await reads.gemieById(second);
          return gemie === null ? missing() : page(gemieDocument(gemie, 'chat'));
        }
        case 'skills': {
          if (second === undefined) return page(skillsDocument(await reads.skills()));
          if (second === 'import') return app();
          if (!SKILL.test(second)) return missing();
          const skill = await reads.skill(second);
          return skill === null ? missing() : page(skillDocument(skill));
        }
        case 'shared': {
          if (second === undefined || !SHARE_TOKEN.test(second)) return missing();
          const share = await reads.share(second);
          if (share === 'missing') return missing();
          if (share !== 'live') {
            res.setHeader('Retry-After', String(share.retryAfterSeconds));
            res.status(429).setHeader('Cache-Control', 'no-store');
            res.json({ error: 'Too many requests' });
            return;
          }
          return send(res, 200, sharedDocument(`/shared/${second}`), 'no-store', 'noindex');
        }
        case 'subscribe':
          return second === undefined ? page(subscribeDocument()) : missing();
        default:
          return missing();
      }
    } catch (error) {
      next(error);
    }
  };
}
