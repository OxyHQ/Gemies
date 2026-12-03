import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DIFFS_VERSION, DIFFS_VIEWER_URL, DIFFS_WORKER_URL } from '../diffs-assets';

/**
 * What draws a code change on the web is two static files the build publishes under the library's
 * version (`scripts/build-diffs-viewer.mjs`) and the page asks for by that version
 * (`diffs-assets.ts`). The rules under test: the version the page names is the one the app depends
 * on and the one installed, so a library upgrade cannot leave the page asking for files no build
 * publishes; and the build publishes exactly the files the page asks for, the viewer as a module
 * that registers itself where the page looks.
 */

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../..');

describe('the diffs assets', () => {
  it('are the version the app depends on, exactly, and the one installed', () => {
    const manifest = JSON.parse(readFileSync(join(APP_ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies['@pierre/diffs']).toBe(DIFFS_VERSION);
    const installed = fileURLToPath(import.meta.resolve('@pierre/diffs/worker/worker-portable.js'));
    const library = JSON.parse(
      readFileSync(join(dirname(installed), '..', '..', 'package.json'), 'utf8'),
    ) as { version: string };
    expect(library.version).toBe(DIFFS_VERSION);
  });

  it('are served from the page’s own origin, which a worker requires', () => {
    expect(DIFFS_VIEWER_URL).toBe(`/diffs/${DIFFS_VERSION}/viewer.js`);
    expect(DIFFS_WORKER_URL).toBe(`/diffs/${DIFFS_VERSION}/worker.js`);
  });

  it('are published by the build script under the names the page asks for', () => {
    execFileSync(process.execPath, [join(APP_ROOT, 'scripts/build-diffs-viewer.mjs')], {
      stdio: 'pipe',
    });
    const viewer = join(APP_ROOT, 'public', DIFFS_VIEWER_URL);
    const worker = join(APP_ROOT, 'public', DIFFS_WORKER_URL);
    expect(existsSync(viewer)).toBe(true);
    expect(statSync(worker).size).toBeGreaterThan(100_000);
    // The viewer is an ES module that puts itself where `load-diffs-viewer.ts` looks for it.
    const source = readFileSync(viewer, 'utf8');
    expect(source).toContain('__gemiesDiffsViewer');
    // And the app's Metro bundle never sees the library: only the built viewer does.
    expect(source).toContain('pierre-dark');
  }, 60_000);
});
