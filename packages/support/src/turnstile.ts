/**
 * The human check a signed-out visitor passes before the first message: Cloudflare Turnstile,
 * loaded only then (never at page load), once per document, and drawn into an element of the chat
 * panel. `interaction-only` shows nothing unless Cloudflare needs the visitor to do something.
 */

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** Turnstile's spelling of the locales it does not take as they are. */
const LANGUAGE: Record<string, string> = { ar: 'ar-eg', pt: 'pt-br', zh: 'zh-cn' };

interface TurnstileApi {
  render(host: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId?: string): void;
}

export interface ChallengeRequest {
  siteKey: string;
  /** Where the widget is drawn: an element inside the chat panel (its Shadow root is fine). */
  host: HTMLElement | null;
  locale: string;
  signal?: AbortSignal;
}

const api = (): TurnstileApi | undefined => (window as { turnstile?: TurnstileApi }).turnstile;

let loading: Promise<TurnstileApi> | undefined;

/** The Turnstile script, added to the page once. A script that fails to load is tried again next time. */
function load(): Promise<TurnstileApi> {
  const loaded = api();
  if (loaded) return Promise.resolve(loaded);
  loading ??= new Promise((resolve, reject) => {
    const fail = (): void => {
      loading = undefined;
      script.remove();
      reject(new Error('script'));
    };
    const script = Object.assign(document.createElement('script'), {
      src: SCRIPT,
      async: true,
      onerror: fail,
      onload: () => {
        const ready = api();
        loading = undefined;
        if (ready) resolve(ready);
        else fail();
      },
    });
    document.head.append(script);
  });
  return loading;
}

/** Resolves with a Turnstile token (single use), or rejects when it cannot be had within 20 s. */
export const solveChallenge = ({ siteKey, host, locale, signal }: ChallengeRequest) =>
  new Promise<string>((resolve, reject) => {
    let widget: string | undefined;
    let done = false;
    const end = (token?: string): void => {
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', fail);
      if (widget !== undefined) api()?.remove(widget);
      if (token) resolve(token);
      else reject(new Error('check'));
    };
    const fail = (): void => end();
    const timer = setTimeout(fail, 20_000);
    signal?.addEventListener('abort', fail);
    if (host === null || signal?.aborted) return fail();

    load()
      .then((turnstile) => {
        if (done) return;
        widget = turnstile.render(host, {
          sitekey: siteKey,
          appearance: 'interaction-only',
          theme: 'auto', // the panel follows the visitor's colour scheme, and so does Turnstile
          language: LANGUAGE[locale] ?? locale,
          'response-field': false,
          callback: end,
          'error-callback': fail,
          'timeout-callback': fail,
          'expired-callback': fail,
        });
      })
      .catch(fail);
  });
