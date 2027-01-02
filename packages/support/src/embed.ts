import { normalizeConfig, type SupportConfig } from './config';
import { createSupportController, type SupportController } from './controller';
import { mountSurface } from './surface';

/** What `window.OxySupport` is. */
export interface OxySupportApi {
  /** Starts the widget; calling it again replaces the running one. */
  init(config: SupportConfig): void;
  open(): void;
  close(): void;
  /** Opens a fresh conversation with `draft` in the composer (it is not sent). */
  startConversation(draft?: string): void;
  /** Removes the widget from the page. */
  destroy(): void;
}

/**
 * The widget for a page that has no React: one host element in `<body>`, a Shadow root inside it,
 * the same launcher and panel as the React components. `doc` is the page's document.
 */
export function createOxySupport(doc: Document = document): OxySupportApi {
  interface Running {
    controller: SupportController;
    host?: HTMLElement;
    unmount?: () => void;
    onReady?: () => void;
  }
  let running: Running | undefined;

  const teardown = (): void => {
    if (running === undefined) return;
    if (running.onReady) doc.removeEventListener('DOMContentLoaded', running.onReady);
    running.unmount?.();
    running.host?.remove();
    running.controller.destroy();
    running = undefined;
  };

  return {
    init(config) {
      teardown();
      const entry: Running = { controller: createSupportController(normalizeConfig(config)) };
      running = entry;
      const start = (): void => {
        entry.onReady = undefined;
        const host = doc.createElement('div');
        host.setAttribute('data-oxy-support', 'embed');
        doc.body.append(host);
        entry.host = host;
        entry.unmount = mountSurface(host, entry.controller, ['launcher', 'panel']);
      };
      // An async script can run before the body exists.
      if (doc.body) start();
      else {
        entry.onReady = start;
        doc.addEventListener('DOMContentLoaded', start, { once: true });
      }
    },
    open: () => running?.controller.open(),
    close: () => running?.controller.close(),
    startConversation: (draft) => running?.controller.startConversation(draft),
    destroy: teardown,
  };
}

const text = (value: string | undefined): string | undefined =>
  value === undefined || value.trim() === '' ? undefined : value.trim();

/**
 * The configuration a `<script>` tag carries in its `data-*` attributes:
 * `data-tenant` (required), `data-locale`, `data-api-base`, `data-support-email`, `data-name`,
 * `data-subtitle`, `data-accent-color`, `data-logo-url`, `data-position`, `data-ai-notice-version`
 * and `data-client-context`. With no `data-locale` the page's `<html lang>` and then the browser's
 * language decide; with no `data-client-context` it is the page's path. `null` without a tenant.
 */
export function configFromScript(script: HTMLElement, win: Window = window): SupportConfig | null {
  const data = script.dataset;
  const tenantId = text(data.tenant);
  if (tenantId === undefined) return null;
  const doc = script.ownerDocument;
  const position = text(data.position);
  const branding = {
    name: text(data.name),
    subtitle: text(data.subtitle),
    accentColor: text(data.accentColor),
    logoUrl: text(data.logoUrl),
    supportEmail: text(data.supportEmail),
    ...(position === 'bottom-left' || position === 'bottom-right' ? { position } : {}),
  } satisfies NonNullable<SupportConfig['branding']>;
  return {
    tenantId,
    apiBaseUrl: text(data.apiBase),
    locale: text(data.locale) ?? text(doc.documentElement.lang) ?? win.navigator.language,
    clientContext: text(data.clientContext) ?? win.location.pathname,
    aiNoticeVersion: text(data.aiNoticeVersion),
    branding,
  };
}

/** The `<script>` that loaded the embed: the running one, else the page's tagged `embed.js`. */
export function findEmbedScript(doc: Document = document): HTMLScriptElement | null {
  const current = doc.currentScript;
  if (current instanceof HTMLScriptElement && current.dataset.tenant !== undefined) return current;
  const tagged = doc.querySelectorAll<HTMLScriptElement>('script[data-tenant]');
  return tagged.length > 0 ? (tagged[tagged.length - 1] ?? null) : null;
}

/** Starts `api` from the page's own script tag, when it names a tenant. */
export function autoInit(
  api: OxySupportApi,
  doc: Document = document,
  win: Window = window,
): boolean {
  const script = findEmbedScript(doc);
  if (script === null) return false;
  const config = configFromScript(script, win);
  if (config === null) {
    console.warn(
      '[OxySupport] data-tenant is missing on the embed script; the widget was not started.',
    );
    return false;
  }
  try {
    api.init(config);
    return true;
  } catch (error) {
    console.warn(`[OxySupport] ${(error as Error).message}`);
    return false;
  }
}
