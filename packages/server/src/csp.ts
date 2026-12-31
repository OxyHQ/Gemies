/**
 * `@gemies/server/csp` — the Content-Security-Policy a page embedding the Gemies SDK needs, for the
 * backend or build script that writes that page's headers:
 *
 * ```ts
 * import { withGemiesSdkCsp } from '@gemies/server/csp';
 * createOxySecurityHeaders({ csp: withGemiesSdkCsp(APP_CSP_EXTENSIONS) });
 * ```
 *
 * The same declaration as `@gemies/sdk/csp`, which derives it from the origins the SDK's URLs start
 * from; the SDK's tests hold the two equal. It is here because `@gemies/sdk` is a React Native
 * package: installing it on a server installs its peers (Expo, React Native, Metro) for these
 * constants. Production origins: an app pointing the SDK at another API (`EXPO_PUBLIC_GEMIES_API_URL`)
 * adds that origin itself.
 */
import { GEMIES_API_URL } from './client.js';

/** The directives the SDK needs, in the shape of `@oxy.so/core`'s `OxyCspExtensions`. */
export interface GemiesSdkCsp {
  readonly connectSrc: readonly string[];
  readonly scriptSrc: readonly string[];
  readonly imgSrc: readonly string[];
  readonly mediaSrc: readonly string[];
}

/** A host's own CSP extensions, by directive (structural: this package never loads Oxy's). */
export type GemiesHostCsp = { readonly [directive: string]: readonly string[] | undefined };

const api = new URL(GEMIES_API_URL).origin;
// The voice call's WebSocket (`/v1/voice/session`) and socket.io, on the API's host.
const apiSocket = api.replace(/^http/, 'ws');
// The Gemies web app: the avatar runtime and the voice call's worklets.
const web = 'https://gemies.ai';

/** What the SDK loads, by directive, and why. */
export const GEMIES_SDK_CSP: GemiesSdkCsp = Object.freeze({
  // The API (chat, dictation, speech, the activity socket's polling) and its WebSocket (the
  // voice call, socket.io); the avatar runtime fetches its WebAssembly and data from the web app.
  connectSrc: Object.freeze([api, apiSocket, web]),
  // The avatar runtime and the voice call's worklets are modules served by the web app; the
  // runtime compiles WebAssembly (`'wasm-unsafe-eval'` allows that and nothing else: no eval).
  scriptSrc: Object.freeze([web, "'wasm-unsafe-eval'"]),
  // Stored attachments come from the API; an attachment's preview before upload is a blob.
  imgSrc: Object.freeze([api, 'blob:']),
  // Read-aloud clips are played from the API.
  mediaSrc: Object.freeze([api]),
});

/**
 * The host's own CSP extensions with the SDK's added: each directive is the union, the host's
 * sources first. `@oxy.so/core` dedupes when it builds the policy.
 */
export function withGemiesSdkCsp<Host extends GemiesHostCsp>(host?: Host): Host & GemiesSdkCsp {
  const directives = Object.keys(GEMIES_SDK_CSP) as (keyof GemiesSdkCsp)[];
  return Object.fromEntries([
    ...Object.entries(host ?? {}),
    ...directives.map((directive) => [
      directive,
      [...(host?.[directive] ?? []), ...GEMIES_SDK_CSP[directive]],
    ]),
  ]) as Host & GemiesSdkCsp;
}
