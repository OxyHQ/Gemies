/**
 * The web apps deploy to Gemies' own Workers and hostnames, never to Alia's, and no hostname
 * belongs to two Workers.
 *
 * This repository was created from OxyHQ/Alia with its whole history (ADR 0034). Alia still
 * deploys its web app (`alia-app` on `alia.onl`) from THAT repository. `wrangler deploy` replaces
 * whatever Worker has the configured name and claims whatever custom domain is configured, so a
 * `wrangler.toml` here that named Alia's would overwrite Alia's production web app with this one,
 * with no error from Cloudflare.
 *
 * So the config must name exactly the Worker and the custom domains listed below, and no Worker
 * name or route in it may mention Alia's. Static: it reads the files
 * `deploy-frontends.yml` deploys from, in the CI job that installs nothing.
 */

import { readFileSync } from 'node:fs';

const EXPECTED = [
  {
    file: 'packages/app/wrangler.toml',
    name: 'gemies-app',
    routes: ['gemies.ai', 'www.gemies.ai'],
  },
  // The 100% Bloom web app (`packages/native`, `deploy-web.yml`). `hosts` are the only names its single
  // route may be: `beta.gemies.ai` now, and `gemies.ai` when it replaces `gemies-app`. The apex is only
  // valid once `packages/app/wrangler.toml` no longer claims it (the uniqueness rule below), so moving
  // the app off the beta is the one route line of its own wrangler.toml, in the change that retires
  // `gemies-app`.
  {
    file: 'deploy/web/wrangler.toml',
    name: 'gemies-web',
    hosts: ['beta.gemies.ai', 'gemies.ai'],
  },
];

/** Alia's production Workers and hostnames, deployed from OxyHQ/Alia. */
const FORBIDDEN = /alia-app|alia\.onl/;

/** The TOML lines that carry meaning: comments and blank lines dropped. */
function significantLines(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line !== '');
}

const failures = [];

const claimed = new Map();

for (const { file, name, routes, hosts } of EXPECTED) {
  const lines = significantLines(readFileSync(file, 'utf8'));
  const names = lines
    .map((line) => /^name\s*=\s*"([^"]*)"$/.exec(line)?.[1])
    .filter((value) => value !== undefined);
  if (names.length !== 1 || names[0] !== name) {
    failures.push(`${file}: the Worker name is ${JSON.stringify(names)}, expected ["${name}"].`);
  }
  const patterns = lines
    .map((line) => /^pattern\s*=\s*"([^"]*)"$/.exec(line)?.[1])
    .filter((value) => value !== undefined);
  if (routes) {
    if (JSON.stringify([...patterns].sort()) !== JSON.stringify([...routes].sort())) {
      failures.push(
        `${file}: the routes are ${JSON.stringify(patterns)}, expected ${JSON.stringify(routes)}.`,
      );
    }
  } else if (patterns.length !== 1 || !hosts.includes(patterns[0])) {
    failures.push(
      `${file}: the routes are ${JSON.stringify(patterns)}, expected exactly one of ${JSON.stringify(hosts)}.`,
    );
  }
  const customDomains = lines.filter((line) => /^custom_domain\s*=\s*true$/.test(line)).length;
  if (customDomains !== patterns.length) {
    failures.push(
      `${file}: ${customDomains} of ${patterns.length} routes are custom domains; every route must be.`,
    );
  }
  if (lines.some((line) => /^workers_dev\s*=\s*false$/.test(line)) === false) {
    failures.push(
      `${file}: \`workers_dev = false\` is missing; the Worker would answer on workers.dev too.`,
    );
  }
  for (const pattern of patterns) {
    const owner = claimed.get(pattern);
    if (owner !== undefined) {
      failures.push(
        `${file}: \`${pattern}\` is also a route of ${owner}; a hostname belongs to one Worker.`,
      );
    }
    claimed.set(pattern, file);
  }
  for (const line of lines) {
    if (FORBIDDEN.test(line)) {
      failures.push(`${file}: \`${line}\` names one of Alia's Workers or hostnames.`);
    }
  }
}

if (failures.length > 0) {
  console.error('check-frontend-worker-targets: the web app would deploy somewhere else:\n');
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error('\nOxyHQ/Alia deploys alia-app (alia.onl); never name it here.');
  process.exit(1);
}

console.log(
  `check-frontend-worker-targets: ${EXPECTED.map((entry) => `${entry.name}`).join(', ')} → ${[...claimed.keys()].join(', ')}.`,
);
