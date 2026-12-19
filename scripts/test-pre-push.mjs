#!/usr/bin/env bun
/**
 * Fixture tests for scripts/pre-push.mjs. Run: bun scripts/test-pre-push.mjs
 */

import assert from 'node:assert/strict';
import { BIOME, buildChecks, pushedRefs, unmet } from './pre-push.mjs';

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

console.log('pre-push: all fixture tests passed');
