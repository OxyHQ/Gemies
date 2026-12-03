/**
 * Builds what the web app draws a code change with, into `public/diffs/<version>/`:
 *
 * - `viewer.js` (+ chunks): `diffs-viewer/entry.tsx`, the `@pierre/diffs` React view with React and
 *   the highlighter, as native ES modules. The grammars are separate chunks the viewer fetches for
 *   the languages it meets.
 * - `worker.js`: the library's own self-contained highlighting worker (`worker-portable.js`),
 *   copied as it is.
 *
 * Why not Metro: see `diffs-viewer/entry.tsx`. Generated, never committed (`public/diffs/` is
 * ignored), by the version of the library installed; run before every web build and dev server.
 *
 *     bun run build:diffs
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// The package's own manifest is not an export, so the root is found from the worker it exports.
const worker = fileURLToPath(import.meta.resolve('@pierre/diffs/worker/worker-portable.js'));
const { version } = JSON.parse(
  readFileSync(join(dirname(worker), '..', '..', 'package.json'), 'utf8'),
);
const out = join(APP_ROOT, 'public', 'diffs', version);

rmSync(join(APP_ROOT, 'public', 'diffs'), { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: { viewer: join(APP_ROOT, 'diffs-viewer', 'entry.tsx') },
  outdir: out,
  bundle: true,
  format: 'esm',
  splitting: true,
  platform: 'browser',
  target: 'es2022',
  minify: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});
copyFileSync(worker, join(out, 'worker.js'));
console.log(`diffs ${version} -> ${out}`);
