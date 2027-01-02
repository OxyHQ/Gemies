import { resolveLocale, SUPPORT_LOCALES, type SupportLocale } from './i18n';

export { SUPPORT_LOCALES };
export type { SupportLocale };

export const DEFAULT_API_BASE_URL = 'https://api.gemies.ai';
export const DEFAULT_AI_NOTICE_VERSION = '2027-01-v2';
export const DEFAULT_ACCENT_COLOR = '#2563eb';

export type SupportPosition = 'bottom-right' | 'bottom-left';

export interface SupportBranding {
  /**
   * Shown in the panel header. Overrides the name of the gemie the server answers with, which is
   * the default; while that is unknown, the localized word for "Support".
   */
  name?: string;
  /** The line under the name. Defaults to a localized "AI assistant · a person is one click away". */
  subtitle?: string;
  /** A hex colour (`#rgb`, `#rrggbb`, `#rrggbbaa`). Anything else is ignored. Overrides the server's. */
  accentColor?: string;
  /** An `https:` image for the header. Overrides the server's avatar. */
  logoUrl?: string;
  position?: SupportPosition;
  /** Where a person can be reached when the handoff cannot be sent. */
  supportEmail?: string;
}

export interface SupportHandoffInfo {
  conversationId?: string;
  reason?: string;
}

export interface SupportConfig {
  /** Which product's support this is, e.g. `"oxy"`. Sent with every request. */
  tenantId: string;
  /** Defaults to `https://api.gemies.ai`. */
  apiBaseUrl?: string;
  branding?: SupportBranding;
  /** Any BCP 47 tag; the widget falls back to `"en"` for a language it does not have. */
  locale?: SupportLocale | (string & {});
  /** What the visitor is looking at, e.g. `location.pathname`, for the assistant's context. */
  clientContext?: string;
  /**
   * The signed-in person's Oxy session token, read before every request. `null` (or no function)
   * runs the widget in signed-out support mode.
   */
  getAuthToken?: () => string | null | Promise<string | null>;
  /** A signed-out visitor chose to sign in for an account action. */
  onRequestSignIn?: () => void;
  /** A person was asked for and the request was accepted. */
  onHandoff?: (info: SupportHandoffInfo) => void;
  /** The wording of the AI disclosure the visitor saw. Defaults to `"2027-01-v2"`. */
  aiNoticeVersion?: string;
}

export interface NormalizedBranding {
  name?: string;
  subtitle?: string;
  /** What the host set; without it the server's colour, then `DEFAULT_ACCENT_COLOR`, applies. */
  accentColor?: string;
  logoUrl?: string;
  position: SupportPosition;
  supportEmail?: string;
}

export interface NormalizedSupportConfig {
  tenantId: string;
  apiBaseUrl: string;
  branding: NormalizedBranding;
  locale: SupportLocale;
  clientContext?: string;
  getAuthToken?: SupportConfig['getAuthToken'];
  onRequestSignIn?: SupportConfig['onRequestSignIn'];
  onHandoff?: SupportConfig['onHandoff'];
  aiNoticeVersion: string;
}

export class SupportConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SupportConfigError';
  }
}

const TENANT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const NOTICE_VERSION = /^[\w.-]{1,40}$/;

/** A hex colour the host or the server sent, or `undefined`. */
export const hexColor = (value: unknown): string | undefined =>
  typeof value === 'string' && HEX_COLOR.test(value.trim()) ? value.trim() : undefined;

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && EMAIL.test(value);
}

const text = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed.slice(0, max);
};

/** `value` as an `https:` URL (or `http:` on a loopback host), or `undefined`. */
export function safeUrl(value: string): string | undefined {
  const url = parseUrl(value);
  return url !== undefined && isSecureOrLoopback(url) ? url.href : undefined;
}

function parseUrl(value: string): URL | undefined {
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

/** An `https:` URL, or `http:` for a loopback host (local development). */
function isSecureOrLoopback(url: URL): boolean {
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
}

function normalizeApiBaseUrl(value: string | undefined): string {
  if (value === undefined || value.trim() === '') return DEFAULT_API_BASE_URL;
  const url = parseUrl(value.trim());
  if (url === undefined || !isSecureOrLoopback(url)) {
    throw new SupportConfigError(
      `apiBaseUrl must be an https URL (or http on localhost), got ${JSON.stringify(value)}`,
    );
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/**
 * The configuration as the widget uses it: validated, defaulted, and with nothing in it a host
 * page could use to inject markup or styles. A `tenantId` or `apiBaseUrl` that cannot be used
 * throws (a widget that talks to the wrong place is worse than none); a cosmetic field that is
 * malformed is dropped and the default stands.
 */
export function normalizeConfig(config: SupportConfig): NormalizedSupportConfig {
  const tenantId = typeof config?.tenantId === 'string' ? config.tenantId.trim() : '';
  if (!TENANT_ID.test(tenantId)) {
    throw new SupportConfigError('tenantId is required (letters, digits, "-" or "_", up to 64)');
  }

  const branding = config.branding ?? {};
  const accent = hexColor(text(branding.accentColor, 9));
  const logo = text(branding.logoUrl, 2048);
  const logoUrl = logo !== undefined ? safeUrl(logo) : undefined;
  const email = text(branding.supportEmail, 254);
  const name = text(branding.name, 60);
  const subtitle = text(branding.subtitle, 120);
  const notice = text(config.aiNoticeVersion, 40);

  return {
    tenantId,
    apiBaseUrl: normalizeApiBaseUrl(config.apiBaseUrl),
    branding: {
      ...(name ? { name } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...(accent !== undefined ? { accentColor: accent } : {}),
      ...(logoUrl ? { logoUrl } : {}),
      position: branding.position === 'bottom-left' ? 'bottom-left' : 'bottom-right',
      ...(email !== undefined && isValidEmail(email) ? { supportEmail: email } : {}),
    },
    locale: resolveLocale(config.locale),
    ...(text(config.clientContext, 500) ? { clientContext: text(config.clientContext, 500) } : {}),
    ...(typeof config.getAuthToken === 'function' ? { getAuthToken: config.getAuthToken } : {}),
    ...(typeof config.onRequestSignIn === 'function'
      ? { onRequestSignIn: config.onRequestSignIn }
      : {}),
    ...(typeof config.onHandoff === 'function' ? { onHandoff: config.onHandoff } : {}),
    aiNoticeVersion:
      notice !== undefined && NOTICE_VERSION.test(notice) ? notice : DEFAULT_AI_NOTICE_VERSION,
  };
}

/** `#fff` or `#000`, whichever reads on `background` (WCAG relative luminance). */
export function readableOn(background: string): '#ffffff' | '#000000' {
  let hex = background.slice(1);
  if (hex.length <= 4) hex = [...hex].map((c) => c + c).join('');
  const channel = (offset: number): number => {
    const v = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance > 0.179 ? '#000000' : '#ffffff';
}
