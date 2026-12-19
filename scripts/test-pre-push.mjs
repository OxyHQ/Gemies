#!/usr/bin/env bun
/**
 * Fixture tests for scripts/pre-push.mjs. Run: bun scripts/test-pre-push.mjs
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BIOME, baseFor, buildChecks, pushedRefs, unmet } from './pre-push.mjs';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

assert.deepEqual(pushedRefs(`refs/heads/x ${SHA} refs/heads/x ${OTHER}\n`), [
  { localSha: SHA, remoteSha: OTHER },
]);
assert.deepEqual(pushedRefs(`refs/heads/new ${SHA} refs/heads/new ${ZERO}\n`), [
  { localSha: SHA, remoteSha: ZERO },
]);
// `git push origin HEAD` hands the hook `HEAD`, not `refs/heads/<name>`.
assert.deepEqual(pushedRefs(`HEAD ${SHA} refs/heads/x ${OTHER}\n`), [
  { localSha: SHA, remoteSha: OTHER },
]);
// A delete, a tag and an empty push are never checked.
assert.deepEqual(pushedRefs(`(delete) ${ZERO} refs/heads/gone ${OTHER}\n`), []);
assert.deepEqual(pushedRefs(`refs/heads/x ${ZERO} refs/heads/x ${OTHER}\n`), []);
assert.deepEqual(pushedRefs(`refs/tags/v1 ${SHA} refs/tags/v1 ${ZERO}\n`), []);
assert.deepEqual(pushedRefs(''), []);

const names = (scripts, files) => buildChecks(scripts, (f) => files.includes(f)).map((c) => c.name);
assert.deepEqual(names({}, []), ['Biome (changed files)']);
assert.deepEqual(names({ 'verify:fast': 'x' }, []), ['Biome (changed files)', 'verify:fast']);
assert.deepEqual(names({}, ['scripts/check-secret-scan.mjs']), [
  'Biome (changed files)',
  'Secret scan',
]);

const biome = buildChecks({})[0];
assert.ok(biome.when(['a.ts']));
assert.ok(!biome.when(['README.md']));
const [cmd, args] = biome.command(['a.ts', 'b.md', 'c.json', 'd.png']);
assert.deepEqual(args.slice(-2), ['a.ts', 'c.json']);
// The repo's own Biome, never `bunx biome` (an unrelated npm package where node_modules has none).
assert.equal(cmd, 'node_modules/.bin/biome');
assert.equal(BIOME, 'node_modules/.bin/biome');
// Without node_modules the Biome check fails with the command that fixes it; it never skips.
assert.match(
  unmet(biome, () => false),
  /bun install --frozen-lockfile/,
);
assert.equal(
  unmet(biome, () => true),
  null,
);
assert.equal(
  unmet({ name: 'x' }, () => false),
  null,
);

// The base a push is compared with, in a throwaway repo whose `origin/*` refs are set by hand
// (no remote, no network): main, and bloom cut from it, each with commits the other lacks.
const repo = mkdtempSync(join(tmpdir(), 'pre-push-base-'));
const sh = (...args) => {
  const r = spawnSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    {
      cwd: repo,
      encoding: 'utf8',
    },
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
const commit = (file) => {
  writeFileSync(join(repo, file), file);
  sh('add', file);
  sh('commit', '-qm', file);
  return sh('rev-parse', 'HEAD');
};
const diff = (base, head) => sh('diff', '--name-only', base, head).split('\n').filter(Boolean);
const noPr = () => null;
try {
  sh('init', '-q', '-b', 'main');
  sh('remote', 'add', 'origin', join(repo, 'nowhere'));
  commit('main-a.ts');
  sh('checkout', '-q', '-b', 'bloom');
  commit('bloom-a.bloom');
  const bloomTip = commit('bloom-b.bloom');
  sh('update-ref', 'refs/remotes/origin/bloom', bloomTip);
  sh('checkout', '-q', 'main');
  const mainTip = commit('main-b.ts');
  sh('update-ref', 'refs/remotes/origin/main', mainTip);
  sh('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');

  // A new branch cut from bloom (no upstream, no pull request) is compared with bloom, never main:
  // only its own file, none of bloom's.
  sh('checkout', '-q', '--no-track', '-b', 'off-bloom', 'origin/bloom');
  const offBloom = commit('mine.bloom');
  const fromBloom = baseFor({ localSha: offBloom, remoteSha: ZERO }, { cwd: repo, prBase: noPr });
  assert.equal(fromBloom, bloomTip);
  assert.deepEqual(diff(fromBloom, offBloom), ['mine.bloom']);

  // A new branch cut from main is compared with main.
  sh('checkout', '-q', '--no-track', '-b', 'off-main', 'origin/main');
  const offMain = commit('mine.ts');
  const fromMain = baseFor({ localSha: offMain, remoteSha: ZERO }, { cwd: repo, prBase: noPr });
  assert.equal(fromMain, mainTip);
  assert.deepEqual(diff(fromMain, offMain), ['mine.ts']);

  // A branch that tracks an upstream (here a stacked branch, no long-lived line) is compared with
  // it, though main is the nearest line.
  sh('checkout', '-q', '--no-track', '-b', 'feature', 'origin/main');
  const featureTip = commit('feature.ts');
  sh('update-ref', 'refs/remotes/origin/feature', featureTip);
  sh('checkout', '-q', '--track', '-b', 'stacked', 'origin/feature');
  const stacked = commit('stacked.ts');
  assert.equal(
    baseFor({ localSha: stacked, remoteSha: ZERO }, { cwd: repo, prBase: noPr }),
    featureTip,
  );

  // Without an upstream, the open pull request's base decides.
  sh('branch', '--unset-upstream');
  const asked = [];
  const prBase = (branch) => {
    asked.push(branch);
    return 'origin/feature';
  };
  assert.equal(baseFor({ localSha: stacked, remoteSha: ZERO }, { cwd: repo, prBase }), featureTip);
  assert.deepEqual(asked, ['stacked']);
  // With neither, the nearest line: main.
  assert.equal(
    baseFor({ localSha: stacked, remoteSha: ZERO }, { cwd: repo, prBase: noPr }),
    mainTip,
  );

  // A branch the remote already has is compared with its remote sha: only the new commits.
  assert.equal(
    baseFor({ localSha: stacked, remoteSha: featureTip }, { cwd: repo, prBase: noPr }),
    featureTip,
  );
} finally {
  rmSync(repo, { recursive: true, force: true });
}

console.log('pre-push: all fixture tests passed');
