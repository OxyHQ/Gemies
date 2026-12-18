#!/usr/bin/env bun
/**
 * Fixture tests for scripts/pre-push.mjs. Run: bun scripts/test-pre-push.mjs
 */

import assert from 'node:assert/strict';
import { buildChecks, pushedRefs, reachesAndroid } from './pre-push.mjs';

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

// The Bloom app is checked against origin only where it exists, and only when the push touches it.
const BLOOM_APP = ['scripts/check-bloom-against-origin.sh', 'packages/native/bloom.json'];
assert.deepEqual(names({}, BLOOM_APP), [
  'Biome (changed files)',
  'Bloom app against its Bloom pin and origin',
]);
assert.deepEqual(names({}, BLOOM_APP.slice(0, 1)), ['Biome (changed files)']);
const bloomApp = buildChecks({}, (f) => BLOOM_APP.includes(f)).find((c) =>
  c.name.startsWith('Bloom app'),
);
assert.ok(bloomApp.when(['packages/native/app/index.bloom']));
assert.ok(bloomApp.when(['packages/sdk/bloom/Sources/Chat.bloom']));
assert.ok(!bloomApp.when(['packages/api/src/index.ts']));
// Its Kotlin is compiled too (`--android`) when the push changes what the Android app is built from.
assert.deepEqual(bloomApp.command(['packages/native/app/index.bloom'])[1], [
  'scripts/check-bloom-against-origin.sh',
  '--hook',
  '--android',
]);
assert.deepEqual(bloomApp.command(['packages/native/lib/x/X.web.bloom'])[1], [
  'scripts/check-bloom-against-origin.sh',
  '--hook',
]);
// Its line says whether the Android Kotlin was compiled, so an `ok` never hides which.
assert.equal(
  bloomApp.title(['packages/native/app/index.bloom']),
  'Bloom app and its Android Kotlin against its Bloom pin and origin',
);
assert.match(
  bloomApp.title(['packages/native/lib/x/X.web.bloom']),
  /\(web only: no Android source changed\)/,
);
// It never reads as a missing tool: `bloom` exits 2 on a compile error whose text can say "not found".
assert.equal(bloomApp.missingTool, undefined);
// The parity matrix is checked where its script exists, when the push reaches the app, the SDK's Bloom package or the matrix.
const PARITY = ['scripts/native-parity/check.sh'];
assert.deepEqual(names({}, PARITY), ['Biome (changed files)', 'Native parity matrix']);
const parity = buildChecks({}, (f) => PARITY.includes(f)).find(
  (c) => c.name === 'Native parity matrix',
);
assert.ok(parity.when(['packages/native/components/drawer/Drawer.bloom']));
assert.ok(parity.when(['packages/sdk/bloom/components/gemie-chat/ChatBody.bloom']));
assert.ok(parity.when(['docs/native-parity-data/items-chat.json']));
assert.ok(!parity.when(['packages/api/src/index.ts']));
assert.deepEqual(parity.command([])[1], ['scripts/native-parity/check.sh']);
assert.ok(reachesAndroid('packages/native/bloom.json'));
assert.ok(reachesAndroid('packages/sdk/bloom/Sources/Chat.bloom'));
assert.ok(!reachesAndroid('packages/native/lib/x/X.test.bloom'));
assert.ok(!reachesAndroid('packages/api/src/index.ts'));

const biome = buildChecks({})[0];
assert.ok(biome.when(['a.ts']));
assert.ok(!biome.when(['README.md']));
const [, args] = biome.command(['a.ts', 'b.md', 'c.json', 'd.png']);
assert.deepEqual(args.slice(-2), ['a.ts', 'c.json']);
// Only Biome (bunx --no-install, no node_modules) may read as a tool not installed here.
assert.ok(biome.missingTool.test('could not determine executable to run'));

console.log('pre-push: all fixture tests passed');
