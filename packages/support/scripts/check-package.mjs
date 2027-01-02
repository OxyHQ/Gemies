#!/usr/bin/env node
/**
 * The shipped shape of `@oxyhq/support`, read from `dist/` after `bun run build`.
 *
 * Typecheck, tests and build can all pass while the tarball is wrong: an export that points at a
 * file the build no longer writes, a panel that leaked into the entry chunk, a `<script>` build
 * that still `require`s React. This reads what would be published and fails on:
 *
 *  - an `exports` target (or `main`/`types`) that does not exist;
 *  - a static import chain from `index`, `react` or `embed` that reaches the chat panel: the panel
 *    must stay behind its one `import()`, so the entry stays tiny until the first open;
 *  - `embed.global.js` that is not standalone (an `import`, `require(` or a React / React Native /
 *    `@gemies/sdk` reference), or does not define `window.OxySupport`;
 *  - anything of the voice call, its audio engine or React Native in any shipped file;
 *  - `embed.global.js` over its gzip budget (a budget of this package; it is not raised to fit).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

/** gzip bytes. Measured at 21.9 KB when the embed was written; this leaves room for fixes, not features. */
const EMBED_GZIP_BUDGET = 26 * 1024;
const FORBIDDEN = ['react-native', 'livekit', 'react-native-audio-api', '@gemies/sdk', '@oxy.so/'];
const problems = [];

const targets = (value) =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(targets)
      : [];
for (const file of [manifest.main, manifest.module, manifest.types, ...targets(manifest.exports)]) {
  if (typeof file !== 'string' || file.endsWith('package.json')) continue;
  if (!existsSync(path.join(ROOT, file)))
    problems.push(`${file} is named by package.json and missing. Run the build.`);
}

if (!existsSync(DIST)) {
  console.error('check-package FAILED:\n  dist/ does not exist. Run `bun run build` first.');
  process.exit(1);
}

const read = (file) => readFileSync(path.join(DIST, file), 'utf8');
const files = readdirSync(DIST).filter((f) => f.endsWith('.js'));

for (const file of files) {
  const source = read(file);
  for (const word of FORBIDDEN) {
    if (source.includes(word))
      problems.push(
        `dist/${file} mentions ${word}; the support widget is web-only and standalone.`,
      );
  }
}

const staticImports = (file) =>
  [
    ...read(file).matchAll(
      /(?:^|\n)\s*(?:import|export)\b[^;'"]*?from\s*['"]\.\/([^'"]+)['"]|(?:^|\n)\s*import\s*['"]\.\/([^'"]+)['"]/g,
    ),
  ].map((m) => m[1] ?? m[2]);
const reach = (entry) => {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file) || !existsSync(path.join(DIST, file))) return;
    seen.add(file);
    for (const next of staticImports(file)) visit(next);
  };
  visit(entry);
  return seen;
};

const panel = files.find((f) => /^panel-.+\.js$/.test(f));
if (panel === undefined) problems.push('the chat panel has no chunk of its own (dist/panel-*.js).');
for (const entry of ['index.js', 'react.js', 'embed.js']) {
  const graph = reach(entry);
  if (panel !== undefined && graph.has(panel))
    problems.push(`${entry} reaches the chat panel statically; it must load on first open.`);
  if (![...graph].some((f) => /import\(\s*['"]\.\/panel-/.test(read(f)))) {
    problems.push(`${entry} does not lazy-load the chat panel through import().`);
  }
}

const embed = read('embed.global.js');
if (/(^|[^\w.])(?:import\s*[{("'*]|export\s*[{*]|require\s*\()/.test(embed)) {
  problems.push('embed.global.js is not standalone: it imports or requires something.');
}
if (!embed.includes('OxySupport'))
  problems.push('embed.global.js never defines window.OxySupport.');
if (!/attachShadow/.test(embed)) problems.push('embed.global.js does not render in a Shadow root.');
const gzip = gzipSync(embed).length;
if (gzip > EMBED_GZIP_BUDGET)
  problems.push(
    `embed.global.js is ${gzip} bytes gzipped, over its budget of ${EMBED_GZIP_BUDGET}.`,
  );

const loaded = await import(path.join(DIST, 'index.js'));
for (const name of [
  'SupportProvider',
  'SupportLauncher',
  'SupportWidget',
  'useSupport',
  'normalizeConfig',
  'SUPPORT_LOCALES',
]) {
  if (loaded[name] === undefined) problems.push(`dist/index.js does not export ${name}.`);
}
const embedModule = await import(path.join(DIST, 'embed.js'));
for (const name of ['createOxySupport', 'autoInit', 'configFromScript']) {
  if (embedModule[name] === undefined) problems.push(`dist/embed.js does not export ${name}.`);
}

if (problems.length > 0) {
  console.error('check-package FAILED:\n');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(
  `check-package: OK — every export resolves, the panel is lazy, embed.global.js is standalone (${(gzip / 1024).toFixed(1)} KB gzip of ${EMBED_GZIP_BUDGET / 1024}).`,
);
