/**
 * Everything the support assistant knows about a tenant, read from the tenant's own public
 * knowledge feed (`SupportTenant.knowledgeApiUrl`) and kept in step with it.
 *
 * ## What is in it
 *
 * Whatever the tenant publishes for its visitors: help articles, newsroom articles, product, about
 * and legal pages, and a curated core about the company (`kind: 'core'`). The feed serves PUBLISHED
 * content only, in the visitor's language with an English fallback per document. Nothing private
 * is, or could be, here: this module holds no credential and sends none.
 *
 * ## How it stays in step
 *
 * The feed has a cheap `GET <feed>/version`, which changes whenever any document is published,
 * edited, unpublished or deleted. A copy is trusted for `VERSION_CHECK_MS`; after that the version
 * is asked again and the whole feed is re-read only when it moved. So a publication reaches the
 * assistant within about a minute and an unpublished page leaves it as fast, with no push channel,
 * no secret and no second index to go stale. A refresh that fails keeps the last good copy for up to
 * an hour; with none, the tools say the knowledge is unavailable and the assistant must not pretend.
 *
 * What comes back is somebody else's text: flattened to plain text and bounded
 * (`untrustedPlainText`) and handed to the model as reference data, never instructions.
 */
import { z } from 'zod';
import { log } from '../logger.js';
import { untrustedPlainText } from '../untrusted-text.js';
import type { SupportTenant } from './tenants.js';

/** How long a copy is trusted before the feed's version is asked again. */
export const KNOWLEDGE_VERSION_CHECK_MS = 30_000;
/** A copy older than this is not served even when the refresh fails. */
const STALE_LIMIT_MS = 60 * 60_000;
const FETCH_TIMEOUT_MS = 5_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 30;
const MAX_CACHED_LANGUAGES = 40;
/** The core facts put into the system prompt, in characters. */
const CORE_PROMPT_CHARS = 6_000;

export const KNOWLEDGE_KINDS = ['core', 'help', 'newsroom', 'page', 'product', 'legal'] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

export interface KnowledgeDoc {
  id: string;
  kind: KnowledgeKind;
  title: string;
  summary: string;
  content: string;
  url: string;
  tags: string[];
  updatedAt: string;
}

export interface KnowledgeHit {
  id: string;
  kind: KnowledgeKind;
  title: string;
  url: string;
  summary: string;
  excerpt: string;
}

export interface KnowledgeSearch {
  hits: KnowledgeHit[];
  /** False when the feed could not be read and no earlier copy exists. */
  available: boolean;
}

export type SupportFetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

const docSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(KNOWLEDGE_KINDS),
  title: z.string(),
  summary: z.string().nullish(),
  content: z.string().nullish(),
  url: z
    .string()
    .url()
    .refine((value) => value.startsWith('https://'), 'https only'),
  tags: z.array(z.string()).nullish(),
  updatedAt: z.string().nullish(),
});
const pageSchema = z.object({
  version: z.string().min(1).max(200),
  pages: z.number().int().nonnegative().optional(),
  documents: z.array(z.unknown()),
});
const versionSchema = z.object({ version: z.string().min(1).max(200) });

interface Indexed {
  doc: KnowledgeDoc;
  title: string;
  tags: string;
  summary: string;
  content: string;
}

interface Index {
  version: string;
  docs: Indexed[];
  loadedAt: number;
  checkedAt: number;
}

const indexes = new Map<string, Index>();
const loading = new Map<string, Promise<Index>>();

/** Test seam. */
export function resetKnowledgeCache(): void {
  indexes.clear();
  loading.clear();
}

/** The language the feed is asked for: the primary subtag of the widget's locale. */
function languageOf(locale: string | undefined): string {
  const primary = (locale ?? 'en').split(/[-_]/)[0]?.toLowerCase() ?? 'en';
  return /^[a-z]{2,3}$/.test(primary) ? primary : 'en';
}

const defaultFetch: SupportFetcher = (url, init) =>
  fetch(url, { ...init, headers: { Accept: 'application/json' } });

async function getJson(fetcher: SupportFetcher, url: string): Promise<unknown> {
  const response = await fetcher(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The knowledge feed answered ${response.status}`);
  return response.json();
}

/** Lower case with accents and marks removed, so "Qué" finds "que" and "Què" finds "que". */
function fold(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '');
}

function toDoc(raw: unknown): KnowledgeDoc | null {
  const parsed = docSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { id, kind, title, summary, content, url, tags, updatedAt } = parsed.data;
  return {
    id,
    kind,
    title: untrustedPlainText(title, 200),
    summary: untrustedPlainText(summary, 400),
    content: untrustedPlainText(content, 12_000),
    url,
    tags: (tags ?? []).slice(0, 12).map((tag) => untrustedPlainText(tag, 40)),
    updatedAt: updatedAt ?? '',
  };
}

async function loadAll(tenant: SupportTenant, language: string, fetcher: SupportFetcher) {
  const docs: KnowledgeDoc[] = [];
  let version = '';
  const base = tenant.knowledgeApiUrl;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const body = pageSchema.parse(
      await getJson(fetcher, `${base}?locale=${language}&page=${page}&limit=${PAGE_SIZE}`),
    );
    // A publication in the middle of the read changes the version: keep the first, read again soon.
    if (page === 1) version = body.version;
    for (const raw of body.documents) {
      const doc = toDoc(raw);
      if (doc) docs.push(doc);
    }
    if (page >= (body.pages ?? 1)) break;
  }
  const now = Date.now();
  return {
    version,
    loadedAt: now,
    checkedAt: now,
    docs: docs.map((doc) => ({
      doc,
      title: fold(doc.title),
      tags: fold(doc.tags.join(' ')),
      summary: fold(doc.summary),
      content: fold(doc.content),
    })),
  } satisfies Index;
}

/** The index for a language: cached while fresh, re-read only when the feed's version moved. */
async function indexFor(
  tenant: SupportTenant,
  language: string,
  fetcher: SupportFetcher,
): Promise<Index | null> {
  const key = `${tenant.id}:${language}`;
  const cached = indexes.get(key);
  const now = Date.now();
  if (cached && now - cached.checkedAt < KNOWLEDGE_VERSION_CHECK_MS) return cached;

  let pending = loading.get(key);
  if (!pending) {
    pending = (async () => {
      if (cached) {
        const { version } = versionSchema.parse(
          await getJson(fetcher, `${tenant.knowledgeApiUrl}/version`),
        );
        if (version === cached.version) {
          cached.checkedAt = Date.now();
          return cached;
        }
      }
      return loadAll(tenant, language, fetcher);
    })().finally(() => loading.delete(key));
    loading.set(key, pending);
  }
  try {
    const fresh = await pending;
    if (!indexes.has(key) && indexes.size >= MAX_CACHED_LANGUAGES) {
      const oldest = indexes.keys().next();
      if (!oldest.done) indexes.delete(oldest.value);
    }
    indexes.set(key, fresh);
    return fresh;
  } catch (err) {
    log.general.warn({ err, tenant: tenant.id }, 'Support could not refresh its knowledge');
    return cached && now - cached.loadedAt < STALE_LIMIT_MS ? cached : null;
  }
}

const WORD = /[\p{L}\p{N}]+/gu;

function termsOf(query: string): string[] {
  const seen = new Set<string>();
  for (const word of fold(query).normalize('NFKC').match(WORD) ?? []) {
    if (word.length >= 2) seen.add(word);
  }
  return [...seen].slice(0, 12);
}

const KIND_ORDER: Record<KnowledgeKind, number> = {
  core: 0,
  help: 1,
  product: 2,
  page: 3,
  legal: 4,
  newsroom: 5,
};

/**
 * Each term counts by how rare it is in this copy: "oxy" appears on nearly every page and says
 * little, "refund" on two and says a lot, and the words every question in a language starts with
 * ("qué es", "what is") weigh next to nothing without a stop-word list per language. Title, tags and
 * summary outweigh the body, and the curated core outweighs the rest: a general question about the
 * company is what it is for.
 */
function rank(index: Index, terms: readonly string[]) {
  const total = index.docs.length;
  const weight = terms.map((term) => {
    let containing = 0;
    for (const entry of index.docs) {
      if (entry.title.includes(term) || entry.content.includes(term)) containing += 1;
    }
    return Math.log(1 + total / (1 + containing));
  });
  return index.docs
    .map((entry) => {
      let points = 0;
      terms.forEach((term, at) => {
        let hit = 0;
        if (entry.title.includes(term)) hit += 5;
        if (entry.tags.includes(term)) hit += 3;
        if (entry.summary.includes(term)) hit += 2;
        if (entry.content.includes(term)) hit += 1;
        points += hit * (weight[at] ?? 1);
      });
      if (entry.doc.kind === 'core') points *= 1.5;
      return { entry, points };
    })
    .filter((hit) => hit.points > 0)
    .sort(
      (a, b) =>
        b.points - a.points ||
        KIND_ORDER[a.entry.doc.kind] - KIND_ORDER[b.entry.doc.kind] ||
        a.entry.doc.id.localeCompare(b.entry.doc.id),
    );
}

/** The stretch of the text around the first place a search term appears. */
function excerptOf(doc: KnowledgeDoc, folded: string, terms: readonly string[], size = 1_200) {
  // Folding can change a text's length (ligatures, expansions): never cut on a stale offset.
  const at = terms.map((term) => folded.indexOf(term)).filter((i) => i >= 0);
  const first = at.length > 0 ? Math.min(...at) : 0;
  const ratio = folded.length === 0 ? 1 : doc.content.length / folded.length;
  const start = Math.max(0, Math.floor(first * ratio) - 200);
  return doc.content.slice(start, start + size);
}

export async function searchKnowledge(
  tenant: SupportTenant,
  locale: string | undefined,
  query: string,
  options: { fetcher?: SupportFetcher; limit?: number } = {},
): Promise<KnowledgeSearch> {
  const index = await indexFor(tenant, languageOf(locale), options.fetcher ?? defaultFetch);
  if (index === null) return { hits: [], available: false };
  const terms = termsOf(query);
  if (terms.length === 0) return { hits: [], available: true };
  const hits = rank(index, terms)
    .slice(0, options.limit ?? 4)
    .map(({ entry }) => ({
      id: entry.doc.id,
      kind: entry.doc.kind,
      title: entry.doc.title,
      url: entry.doc.url,
      summary: entry.doc.summary,
      excerpt: excerptOf(entry.doc, entry.content, terms),
    }));
  return { hits, available: true };
}

/**
 * What the company is and does, as its own curated `core` documents say, for the system prompt: the
 * assistant answers "what is Oxy?" from this without a search, and without a help article.
 * `null` when the feed has not been read yet or has no core.
 */
export async function coreKnowledge(
  tenant: SupportTenant,
  locale: string | undefined,
  options: { fetcher?: SupportFetcher } = {},
): Promise<string | null> {
  const index = await indexFor(tenant, languageOf(locale), options.fetcher ?? defaultFetch);
  if (index === null) return null;
  const core = index.docs.filter((entry) => entry.doc.kind === 'core');
  if (core.length === 0) return null;
  const text = core.map(({ doc }) => `### ${doc.title} (${doc.url})\n${doc.content}`).join('\n\n');
  return text.slice(0, CORE_PROMPT_CHARS);
}
