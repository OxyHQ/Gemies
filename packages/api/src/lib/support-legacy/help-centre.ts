/**
 * TEMPORARY, with the rest of this directory (`routes/support-legacy.ts`).
 *
 * The help centre the assistant answers from, and the status page it reports.
 *
 * Both are the tenant's own public APIs (`SupportTenant.helpCentreApiUrl`, `statusApiUrl`), read
 * with no credentials and cached here for a few minutes: a support turn must not wait on, or hammer,
 * a marketing site. A refresh that fails keeps serving the last good copy for up to an hour; with
 * none, the tool says the help centre is unavailable and the assistant must not pretend otherwise.
 *
 * What comes back is somebody else's text: it is flattened to plain text and bounded
 * (`untrustedPlainText`) and the tools hand it to the model as reference data, never instructions.
 */
import { z } from 'zod';
import { log } from '../logger.js';
import { untrustedPlainText } from '../untrusted-text.js';
import type { SupportTenant } from './tenants.js';

export const HELP_CACHE_TTL_MS = 5 * 60_000;
/** A copy older than this is not served even when the refresh fails. */
const HELP_STALE_LIMIT_MS = 60 * 60_000;
const STATUS_CACHE_TTL_MS = 60_000;
const FETCH_TIMEOUT_MS = 4_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const MAX_CACHED_LOCALES = 40;

export interface HelpArticle {
  slug: string;
  title: string;
  summary: string;
  content: string;
  tags: string[];
}

export interface HelpHit {
  slug: string;
  title: string;
  url: string;
  summary: string;
  excerpt: string;
}

export interface HelpSearch {
  articles: HelpHit[];
  /** False when the help centre could not be read and no earlier copy exists. */
  available: boolean;
}

export type SupportFetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;
type Fetcher = SupportFetcher;

const articleSchema = z.object({
  slug: z.string().regex(/^[a-z0-9]+(?:[/-][a-z0-9]+)*$/),
  title: z.string(),
  summary: z.string().nullish(),
  content: z.string().nullish(),
  tags: z.array(z.string()).nullish(),
});
const listSchema = z.object({
  articles: z.array(z.unknown()),
  pages: z.number().int().nonnegative().optional(),
});

interface Cached<T> {
  at: number;
  value: T;
}
const helpCache = new Map<string, Cached<HelpArticle[]>>();
const helpLoading = new Map<string, Promise<HelpArticle[]>>();
const statusCache = new Map<string, Cached<ServiceStatus>>();

/** Test seam. */
export function resetHelpCentreCache(): void {
  helpCache.clear();
  helpLoading.clear();
  statusCache.clear();
}

/** The language the help centre is asked for: the primary subtag of the widget's locale. */
function languageOf(locale: string | undefined): string {
  const primary = (locale ?? 'en').split(/[-_]/)[0]?.toLowerCase() ?? 'en';
  return /^[a-z]{2,3}$/.test(primary) ? primary : 'en';
}

const defaultFetch: Fetcher = (url, init) =>
  fetch(url, { ...init, headers: { Accept: 'application/json' } });

async function getJson(fetcher: Fetcher, url: string): Promise<unknown> {
  const response = await fetcher(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`The help centre answered ${response.status}`);
  return response.json();
}

function toArticle(raw: unknown): HelpArticle | null {
  const parsed = articleSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { slug, title, summary, content, tags } = parsed.data;
  return {
    slug,
    title: untrustedPlainText(title, 200),
    summary: untrustedPlainText(summary, 400),
    content: untrustedPlainText(content, 12_000),
    tags: (tags ?? []).slice(0, 12).map((tag) => untrustedPlainText(tag, 40)),
  };
}

async function loadArticles(
  tenant: SupportTenant,
  language: string,
  fetcher: Fetcher,
): Promise<HelpArticle[]> {
  const articles: HelpArticle[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = `${tenant.helpCentreApiUrl}?limit=${PAGE_SIZE}&page=${page}&locale=${language}`;
    const body = listSchema.parse(await getJson(fetcher, url));
    for (const raw of body.articles) {
      const article = toArticle(raw);
      if (article) articles.push(article);
    }
    if (page >= (body.pages ?? 1)) break;
  }
  return articles;
}

/** The published articles, from cache when fresh, refreshed once at a time, stale when it must be. */
async function helpArticles(
  tenant: SupportTenant,
  language: string,
  fetcher: Fetcher,
): Promise<HelpArticle[] | null> {
  const key = `${tenant.id}:${language}`;
  const now = Date.now();
  const cached = helpCache.get(key);
  if (cached && now - cached.at < HELP_CACHE_TTL_MS) return cached.value;
  let loading = helpLoading.get(key);
  if (!loading) {
    loading = loadArticles(tenant, language, fetcher).finally(() => helpLoading.delete(key));
    helpLoading.set(key, loading);
  }
  try {
    const value = await loading;
    if (!helpCache.has(key) && helpCache.size >= MAX_CACHED_LOCALES) {
      const oldest = helpCache.keys().next();
      if (!oldest.done) helpCache.delete(oldest.value);
    }
    helpCache.set(key, { at: Date.now(), value });
    return value;
  } catch (err) {
    log.general.warn({ err, tenant: tenant.id }, 'Support could not refresh the help centre');
    return cached && now - cached.at < HELP_STALE_LIMIT_MS ? cached.value : null;
  }
}

const WORD = /[\p{L}\p{N}]+/gu;

function termsOf(query: string): string[] {
  const seen = new Set<string>();
  for (const word of query.toLowerCase().normalize('NFKC').match(WORD) ?? []) {
    if (word.length >= 2) seen.add(word);
  }
  return [...seen].slice(0, 12);
}

function score(article: HelpArticle, terms: readonly string[]): number {
  const title = article.title.toLowerCase();
  const summary = article.summary.toLowerCase();
  const tags = article.tags.join(' ').toLowerCase();
  const content = article.content.toLowerCase();
  let total = 0;
  for (const term of terms) {
    if (title.includes(term)) total += 5;
    if (tags.includes(term)) total += 3;
    if (summary.includes(term)) total += 2;
    if (content.includes(term)) total += 1;
  }
  return total;
}

/** The stretch of the article around the first place a search term appears. */
function excerptOf(article: HelpArticle, terms: readonly string[], size = 1_200): string {
  const lower = article.content.toLowerCase();
  const at = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0);
  const first = at.length > 0 ? Math.min(...at) : 0;
  const start = Math.max(0, first - 200);
  return article.content.slice(start, start + size);
}

export async function searchHelpCentre(
  tenant: SupportTenant,
  locale: string | undefined,
  query: string,
  options: { fetcher?: Fetcher; limit?: number } = {},
): Promise<HelpSearch> {
  const articles = await helpArticles(tenant, languageOf(locale), options.fetcher ?? defaultFetch);
  if (articles === null) return { articles: [], available: false };
  const terms = termsOf(query);
  if (terms.length === 0) return { articles: [], available: true };
  const hits = articles
    .map((article) => ({ article, points: score(article, terms) }))
    .filter((hit) => hit.points > 0)
    .sort((a, b) => b.points - a.points || a.article.slug.localeCompare(b.article.slug))
    .slice(0, options.limit ?? 4)
    .map(({ article }) => ({
      slug: article.slug,
      title: article.title,
      url: `${tenant.helpCentreArticleUrl}/${article.slug}`,
      summary: article.summary,
      excerpt: excerptOf(article, terms),
    }));
  return { articles: hits, available: true };
}

export interface ServiceStatus {
  overall: string;
  generatedAt: string | null;
  /** Services that are not operational first, then the rest, bounded. */
  services: { name: string; status: string }[];
}

const statusSchema = z.object({
  generatedAt: z.string().nullish(),
  overall: z.string(),
  services: z.array(z.object({ name: z.string(), status: z.string() })).default([]),
});

/** The tenant's public status, or `null` when it cannot be read. */
export async function readServiceStatus(
  tenant: SupportTenant,
  options: { fetcher?: Fetcher } = {},
): Promise<ServiceStatus | null> {
  const cached = statusCache.get(tenant.id);
  if (cached && Date.now() - cached.at < STATUS_CACHE_TTL_MS) return cached.value;
  try {
    const parsed = statusSchema.parse(
      await getJson(options.fetcher ?? defaultFetch, tenant.statusApiUrl),
    );
    const services = parsed.services
      .map((service) => ({
        name: untrustedPlainText(service.name, 80),
        status: untrustedPlainText(service.status, 40),
      }))
      .sort((a, b) => Number(a.status === 'operational') - Number(b.status === 'operational'))
      .slice(0, 40);
    const value: ServiceStatus = {
      overall: untrustedPlainText(parsed.overall, 40),
      generatedAt: parsed.generatedAt ?? null,
      services,
    };
    statusCache.set(tenant.id, { at: Date.now(), value });
    return value;
  } catch (err) {
    log.general.warn({ err, tenant: tenant.id }, 'Support could not read the service status');
    return cached?.value ?? null;
  }
}
