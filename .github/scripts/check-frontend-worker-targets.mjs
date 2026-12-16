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
 * name or route in it may mention Alia's. Static: it reads the files `deploy-web-beta.yml` and
 * `deploy-web.yml` deploy from, in the CI job that installs nothing.
 *
 * The beta and production are two Workers, and each workflow deploys only its own: a push to `bloom`
 * (`deploy-web-beta.yml`) reaches `beta.gemies.ai` and never `gemies.ai` or `www`, and production
 * (`deploy-web.yml`) releases only from `main` and only behind the switch `vars.BLOOM_WEB_DEPLOY`.
 */

import { readdirSync, readFileSync } from 'node:fs';

const EXPECTED = [
  // The beta of the 100% Bloom web app (`packages/native`), deployed by every push to `bloom`
  // (`deploy-web-beta.yml`). Its one host is the beta's: never the apex or `www`.
  {
    file: 'deploy/web/wrangler.toml',
    name: 'gemies-web',
    routes: ['beta.gemies.ai'],
  },
  // The same app on the apex, released from `main` by `deploy-web.yml` behind `vars.BLOOM_WEB_DEPLOY`.
  // `www.gemies.ai` stays `gemies-app`'s (main's Expo Worker redirects it to the apex): Bloom's Worker
  // has no host redirect.
  {
    file: 'deploy/web/wrangler.production.toml',
    name: 'gemies-web-production',
    routes: ['gemies.ai'],
  },
];

/**
 * Which workflow may deploy which config: each names its own with `--config`, never the other's, and
 * no other workflow names either. `gate` is what the production release must hold before it uploads.
 */
const WORKFLOWS = {
  '.github/workflows/deploy-web-beta.yml': {
    config: 'deploy/web/wrangler.toml',
    branch: 'bloom',
  },
  '.github/workflows/deploy-web.yml': {
    config: 'deploy/web/wrangler.production.toml',
    branch: 'main',
    gate: "vars.BLOOM_WEB_DEPLOY == 'true'",
  },
};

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

for (const { file, name, routes } of EXPECTED) {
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
  if (JSON.stringify([...patterns].sort()) !== JSON.stringify([...routes].sort())) {
    failures.push(
      `${file}: the routes are ${JSON.stringify(patterns)}, expected ${JSON.stringify(routes)}.`,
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

const configs = EXPECTED.map((entry) => entry.file);
for (const workflow of readdirSync('.github/workflows')) {
  const file = `.github/workflows/${workflow}`;
  const text = readFileSync(file, 'utf8');
  const named = configs.filter((config) => text.includes(config));
  const own = WORKFLOWS[file];
  if (!own) {
    for (const config of named)
      failures.push(`${file}: names ${config}, which only its own workflow deploys.`);
    continue;
  }
  const deploys = [...text.matchAll(/wrangler deploy[\s\S]*?--config\s+"?([^"\s]+)"?/g)].map(
    (m) => m[1],
  );
  if (deploys.length !== 1 || !deploys[0].endsWith(`/${own.config}`)) {
    failures.push(
      `${file}: deploys ${JSON.stringify(deploys)}, expected exactly one \`--config\` ending in ${own.config}.`,
    );
  }
  for (const config of named) {
    if (config !== own.config)
      failures.push(`${file}: names ${config}, another workflow's Worker.`);
  }
  const branches = [...text.matchAll(/^\s*branches:\s*\[([^\]]*)\]/gm)].flatMap((m) =>
    m[1].split(',').map((branch) => branch.trim()),
  );
  if (branches.some((branch) => branch !== own.branch)) {
    failures.push(`${file}: runs on ${JSON.stringify(branches)}, expected only ${own.branch}.`);
  }
  if (!text.includes(`refs/heads/${own.branch}`)) {
    failures.push(`${file}: does not hold its jobs to refs/heads/${own.branch}.`);
  }
  if (own.gate && !text.includes(own.gate)) {
    failures.push(
      `${file}: the switch \`${own.gate}\` is missing; merging it would release by itself.`,
    );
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
