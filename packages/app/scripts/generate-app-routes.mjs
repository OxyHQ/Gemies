/**
 * Writes `worker/app-routes.generated.js`: the matchers of every route in `app/`, built by Expo
 * Router's own routes manifest (`@expo/router-server`, what a server export writes), so the Worker
 * can answer 404 for a path no screen claims. The web export is a single page and has no manifest
 * of its own.
 *
 * Run by the web build scripts and, as vitest's global setup, before the tests. The output is not
 * committed.
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT = join(APP_ROOT, 'worker', 'app-routes.generated.js');

function appRoutes() {
  const { createRoutesManifest } = require('@expo/router-server/build/routes-manifest');
  const requireContext =
    require('expo-router/build/testing-library/require-context-ponyfill').default;
  const { EXPO_ROUTER_CTX_IGNORE } = require('expo-router/_ctx-shared');
  const { expo } = require('../app.json');
  const { resolver } = require('../metro.config.js');

  const directory = join(APP_ROOT, 'app');
  // The files Metro would bundle as routes: not its block list (`__tests__`, `*.test.tsx`).
  const blocked = [resolver.blockList].flat();
  const files = requireContext(directory, true, EXPO_ROUTER_CTX_IGNORE)
    .keys()
    .filter((key) => !blocked.some((pattern) => pattern.test(join(directory, key))));
  const manifest = createRoutesManifest(files, { ...expo.extra?.router });

  // Not `notFoundRoutes`: `+not-found` matches everything, which is what must answer 404.
  return [...manifest.htmlRoutes, ...manifest.redirects, ...manifest.rewrites].map(
    ({ namedRegex, routeKeys }) => ({ namedRegex, routeKeys }),
  );
}

/** Also vitest's `globalSetup` hook. */
export function setup() {
  writeFileSync(
    OUTPUT,
    `// Generated from app/ by scripts/generate-app-routes.mjs. Do not edit.\nexport default ${JSON.stringify(appRoutes(), null, 2)};\n`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) setup();
